// Scoring pass — runs OVER stored response bodies, never re-calls generation.
//   1. Parse each result's visible_text into {left_rule, right_rule, confidence}.
//   2. LLM-judge the parsed rule against the Foundalis ground truth (cheap text
//      model). Only rows with judge_score IS NULL are judged (idempotent / cheap);
//      pass --rejudge to re-judge everything.
//
// The parse step is free; only the judge step makes (cheap) API calls.

import "./env.js";
import { httpRequest } from "./http.js";
import { openDb } from "./db.js";
import { JUDGE_MODEL } from "./models.js";
import type { MultimodalRequestParams } from "./providers/types.js";

const REJUDGE = process.argv.includes("--rejudge");

function extractJson(text: string | null): any | null {
  if (!text) return null;
  try {
    return JSON.parse(text.trim());
  } catch {}
  const m = text.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      return JSON.parse(m[0]);
    } catch {}
  }
  return null;
}

async function judge(groundTruth: string, leftRule: string, rightRule: string): Promise<{ score: number; rationale: string } | null> {
  const userText = [
    "You are grading a model's attempt to solve a Bongard problem.",
    "",
    `GROUND TRUTH:\n${groundTruth}`,
    "",
    `MODEL'S ANSWER:\n- left_rule: ${leftRule}\n- right_rule: ${rightRule}`,
    "",
    "Does the model's answer capture the same distinguishing concept as the ground truth?",
    "Score 1 = correct concept with sides aligned; 0.5 = correct concept but sides swapped or only partially right; 0 = wrong.",
    'Respond ONLY with JSON: {"score": 0 | 0.5 | 1, "rationale": "<one sentence>"}',
  ].join("\n");

  const params: MultimodalRequestParams = {
    model: JUDGE_MODEL.model,
    userText,
    images: [],
    visibleMaxTokens: 300,
    temperature: 0,
    // "low" is accepted by every gpt-5.x generation; "none"/"minimal" vary by model.
    thinking: "low",
  };
  const req = JUDGE_MODEL.adapter.buildRequest(params);
  const res = await httpRequest(req.url, { method: req.method, headers: req.headers, body: req.body });
  if (!res.ok) {
    console.error(`judge HTTP ${res.status}: ${res.body.slice(0, 200)}`);
    return null;
  }
  const parsed = JUDGE_MODEL.adapter.parseResponse(res.body);
  const obj = extractJson(parsed.text);
  if (!obj || typeof obj.score !== "number") return null;
  const score = obj.score === 1 || obj.score === 0.5 || obj.score === 0 ? obj.score : null;
  if (score === null) return null;
  return { score, rationale: String(obj.rationale ?? "") };
}

const client = openDb();
try {
  const rows = (
    await client.execute(`
      SELECT r.id, r.visible_text, r.judge_score, p.ground_truth_rule
      FROM results r JOIN problems p ON r.problem_id = p.id
      WHERE r.status = 'complete'
      ORDER BY r.id
    `)
  ).rows;

  let parsed = 0;
  let judged = 0;
  for (const row of rows) {
    const id = Number(row.id);
    const obj = extractJson(row.visible_text as string | null);
    const parseOk = !!obj && (typeof obj.left_rule === "string" || typeof obj.right_rule === "string");
    const leftRule = obj?.left_rule != null ? String(obj.left_rule) : null;
    const rightRule = obj?.right_rule != null ? String(obj.right_rule) : null;
    const confidence = typeof obj?.confidence === "number" ? obj.confidence : null;

    await client.execute({
      sql: `UPDATE results SET parse_ok=?, parsed_left_rule=?, parsed_right_rule=?, parsed_confidence=? WHERE id=?`,
      args: [parseOk ? 1 : 0, leftRule, rightRule, confidence, id],
    });
    parsed += 1;

    const needsJudge = REJUDGE || row.judge_score === null;
    if (parseOk && needsJudge && row.ground_truth_rule) {
      const j = await judge(String(row.ground_truth_rule), leftRule ?? "", rightRule ?? "");
      if (j) {
        await client.execute({
          sql: `UPDATE results SET judge_model=?, judge_score=?, judge_rationale=?, judged_at=? WHERE id=?`,
          args: [JUDGE_MODEL.model, j.score, j.rationale, new Date().toISOString(), id],
        });
        judged += 1;
        console.log(`scored #${id}: parse_ok=${parseOk} judge=${j.score} — ${j.rationale.slice(0, 80)}`);
      } else {
        console.log(`scored #${id}: parse_ok=${parseOk} judge=FAILED`);
      }
    } else {
      console.log(`scored #${id}: parse_ok=${parseOk} (judge skipped)`);
    }
  }
  console.log(`\nparsed ${parsed} rows, judged ${judged} rows.`);
} finally {
  client.close();
}
