import "./env.js";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { migrate, openDb } from "./db.js";
import { buildPrompt, PROMPT_VERSION, STRATEGY } from "./prompt.js";
import { recordTrial, type TrialContext } from "./record.js";
import { SWEEP, expandTrials, type ProblemRow, type Trial } from "./sweep.js";
import type { MultimodalRequestParams } from "./providers/types.js";

const MAX_IN_FLIGHT_PER_HOST = Math.max(1, Number(process.env.MAX_IN_FLIGHT_PER_HOST ?? "1"));

const KEY_ENV: Record<string, string> = {
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  google: "GEMINI_API_KEY",
};

function ts(): string {
  return new Date().toISOString().slice(11, 23);
}

const client = openDb();
try {
  await migrate(client);

  const limit = process.env.LIMIT_PROBLEMS ? Math.max(1, Number(process.env.LIMIT_PROBLEMS)) : Infinity;
  const problemRows = ((
    await client.execute(
      "SELECT id, image_path, image_mime, ground_truth_rule FROM problems ORDER BY id",
    )
  ).rows as unknown as ProblemRow[]).slice(0, limit === Infinity ? undefined : limit);
  if (problemRows.length === 0) {
    console.error("No problems in DB. Run `npm run fetch:foundalis` first.");
    process.exit(1);
  }
  const problemById = new Map(problemRows.map((p) => [p.id, p]));
  const imageB64 = new Map<string, string>(); // cache: problemId -> base64

  let trials = expandTrials(problemRows.map((p) => p.id));

  // Idempotency: skip cells already completed.
  const done = new Set(
    (await client.execute("SELECT dedup_key FROM results WHERE status = 'complete'")).rows.map((r) =>
      String(r.dedup_key),
    ),
  );
  const before = trials.length;
  trials = trials.filter((t) => !done.has(t.dedupKey));

  // Skip providers whose API key is missing (lets partial runs work).
  const skippedProviders = new Set<string>();
  trials = trials.filter((t) => {
    const env = KEY_ENV[t.spec.provider];
    if (env && !process.env[env]) {
      skippedProviders.add(`${t.spec.provider} (missing ${env})`);
      return false;
    }
    return true;
  });

  const sweepId = `sweep-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 4)}`;
  const runnerId = `runner-${randomUUID().slice(0, 8)}`;

  console.log(`[${ts()}] sweep=${sweepId} runner=${runnerId} node=${process.version}`);
  console.log(`[${ts()}] trials: ${before} total, ${before - trials.length - 0} already done, ${trials.length} to run`);
  if (skippedProviders.size) console.log(`[${ts()}] SKIPPING: ${[...skippedProviders].join(", ")}`);
  if (trials.length === 0) {
    console.log(`[${ts()}] nothing to run.`);
    process.exit(0);
  }

  const prompt = buildPrompt();

  function loadImage(problemId: string): { mimeType: string; dataBase64: string } {
    const p = problemById.get(problemId)!;
    let b64 = imageB64.get(problemId);
    if (!b64) {
      b64 = readFileSync(resolve(p.image_path)).toString("base64");
      imageB64.set(problemId, b64);
    }
    return { mimeType: p.image_mime, dataBase64: b64 };
  }

  // Group by host (provider) and run a small worker pool per host.
  const byHost = new Map<string, Trial[]>();
  for (const t of trials) {
    if (!byHost.has(t.spec.provider)) byHost.set(t.spec.provider, []);
    byHost.get(t.spec.provider)!.push(t);
  }

  let ok = 0;
  let failed = 0;
  let totalCost = 0;

  async function runOne(t: Trial) {
    const label = `${t.spec.key}/${t.thinkingLevel}/${t.problemId}`;
    const params: MultimodalRequestParams = {
      model: t.spec.model,
      systemText: prompt.systemText,
      userText: prompt.userText,
      images: [loadImage(t.problemId)],
      visibleMaxTokens: SWEEP.visibleMaxTokens,
      temperature: SWEEP.temperature,
      thinking: t.thinkingLevel,
    };
    const ctx: TrialContext = {
      sweepId,
      runnerId,
      problemId: t.problemId,
      spec: t.spec,
      thinkingLevel: t.thinkingLevel,
      presentation: SWEEP.presentation,
      strategy: STRATEGY,
      promptVersion: PROMPT_VERSION,
      temperature: SWEEP.temperature,
      repIndex: t.repIndex,
      dedupKey: t.dedupKey,
      params,
    };
    try {
      const r = await recordTrial(client, ctx);
      if (r.status === "complete") {
        ok += 1;
        totalCost += r.costUsd ?? 0;
        console.log(
          `[${ts()}] ✓ ${label}  in=${r.inputTokens ?? "?"} out=${r.outputTokens ?? "?"} think=${r.reasoningTokens ?? "?"} $${(r.costUsd ?? 0).toFixed(4)} ${r.totalMs}ms`,
        );
      } else {
        failed += 1;
        console.log(`[${ts()}] ✗ ${label}  HTTP=${r.httpStatus ?? "?"} err=${r.errorMessage ?? ""}`);
      }
    } catch (e) {
      // A bad cell must never kill the sweep.
      failed += 1;
      console.log(`[${ts()}] ✗ ${label}  THREW: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  await Promise.all(
    [...byHost.entries()].map(async ([host, hostTrials]) => {
      let cursor = 0;
      const workers = Array.from(
        { length: Math.min(MAX_IN_FLIGHT_PER_HOST, hostTrials.length) },
        async () => {
          while (cursor < hostTrials.length) {
            const t = hostTrials[cursor++]!;
            await runOne(t);
          }
        },
      );
      await Promise.all(workers);
    }),
  );

  console.log(
    `[${ts()}] done: ${ok} ok, ${failed} failed, total est cost $${totalCost.toFixed(4)}  sweep=${sweepId}`,
  );
} finally {
  client.close();
}
