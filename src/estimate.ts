// Projected cost of the configured sweep. Makes ZERO API calls.
//
// Data-calibrated: for each (provider, thinking-level) it uses the OBSERVED mean
// input/output/reasoning tokens from already-completed rows in the DB, and only
// falls back to static assumptions for cells we have no data for yet. This keeps
// the projection honest (e.g. Anthropic's adaptive thinking spends ~0 tokens, so
// its real cost is a fraction of a naive "burns the whole budget" guess).

import "./env.js";
import { openDb } from "./db.js";
import { computeCost, JUDGE_MODEL } from "./models.js";
import { SWEEP, expandTrials } from "./sweep.js";

// Static fallback (used ONLY for cells with no observed data).
const FALLBACK = {
  input: 1350, // image (~1100) + prompt (~250)
  output: 220,
  reasoningByLevel: {
    none: 80,
    low: 1500,
    medium: 3500,
    high: 7000,
    xhigh: 14000,
    max: 24000,
  } as Record<string, number>,
  judgeIn: 350,
  judgeOut: 140,
};

function fmt(n: number): string {
  return n.toFixed(4);
}
function pad(s: string, n: number): string {
  return s.length >= n ? s : s + " ".repeat(n - s.length);
}

const client = openDb();
try {
  const problemIds = (await client.execute("SELECT id FROM problems ORDER BY id")).rows.map((r) =>
    String(r.id),
  );
  if (problemIds.length === 0) {
    console.error("No problems in DB. Run `npm run fetch:foundalis` first.");
    process.exit(1);
  }
  const trials = expandTrials(problemIds);

  // Observed per-(provider, level) token averages from completed rows.
  const obsRows = (
    await client.execute(`
      SELECT provider, thinking_level AS lvl, count(*) AS n,
             avg(input_tokens) AS ai, avg(output_tokens) AS ao, avg(reasoning_tokens) AS ar
      FROM results WHERE status='complete'
      GROUP BY provider, thinking_level
    `)
  ).rows;
  const obs = new Map<string, { n: number; ai: number; ao: number; ar: number }>();
  for (const r of obsRows) {
    obs.set(`${r.provider}|${r.lvl}`, {
      n: Number(r.n),
      ai: Number(r.ai ?? 0),
      ao: Number(r.ao ?? 0),
      ar: Number(r.ar ?? 0),
    });
  }

  const ladders = SWEEP.models.map((m) => `${m.key}:${m.thinkingModes.length}`).join("  ");
  console.log(
    `Sweep: ${problemIds.length} problems × per-model thinking ladders [${ladders}] × ${SWEEP.reps} rep`,
  );
  console.log(`Generation calls: ${trials.length}   + judge calls: ${trials.length}`);
  console.log(`Calibration source: ${obsRows.reduce((a, r) => a + Number(r.n), 0)} completed calls in DB\n`);

  const byModel = new Map<string, { calls: number; cost: number; calibrated: number }>();
  let genCost = 0;
  let calibrated = 0;
  for (const t of trials) {
    const o = obs.get(`${t.spec.provider}|${t.thinkingLevel}`);
    let input: number, output: number, reasoning: number;
    if (o && o.n > 0) {
      input = o.ai;
      output = o.ao;
      reasoning = o.ar;
      calibrated += 1;
    } else {
      input = FALLBACK.input;
      output = FALLBACK.output;
      reasoning = FALLBACK.reasoningByLevel[t.thinkingLevel] ?? FALLBACK.output;
    }
    const cost = computeCost(t.spec, input, output, reasoning);
    genCost += cost;
    const k = `${t.spec.key} (${t.spec.model})`;
    const cur = byModel.get(k) ?? { calls: 0, cost: 0, calibrated: 0 };
    cur.calls += 1;
    cur.cost += cost;
    if (o && o.n > 0) cur.calibrated += 1;
    byModel.set(k, cur);
  }

  console.log(pad("MODEL", 40) + pad("CALLS", 7) + pad("CALIB", 7) + "EST $");
  for (const [k, v] of byModel) {
    console.log(pad(k, 40) + pad(String(v.calls), 7) + pad(`${v.calibrated}/${v.calls}`, 7) + fmt(v.cost));
  }

  const judgeCost = trials.length * computeCost(JUDGE_MODEL, FALLBACK.judgeIn, FALLBACK.judgeOut, 0);
  console.log("");
  console.log(`Generation total: $${fmt(genCost)}`);
  console.log(`Judge total (${JUDGE_MODEL.model}): $${fmt(judgeCost)}`);
  console.log(`PROJECTED TOTAL:  $${fmt(genCost + judgeCost)}`);
  console.log(
    `\n${calibrated}/${trials.length} cells calibrated from observed runs; the rest use static fallback. No API calls made.`,
  );
} finally {
  client.close();
}
