// Shared viz-data writer. Emits the narrow results slice as BOTH:
//   docs/data/results.json — for any http-served use
//   docs/data/results.js   — `window.RESULTS = [...]`, loadable via <script> so
//                            the page works opened directly as a file:// URL
//                            (fetch() is CORS-blocked on file://).
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { openDb } from "./db.js";

export async function writeVizData(): Promise<number> {
  const client = openDb();
  try {
    const result = await client.execute(`
      SELECT r.id, r.sweep_id, r.problem_id, r.provider, r.model,
             r.thinking_level, r.status,
             r.input_tokens, r.output_tokens, r.reasoning_tokens,
             r.cost_usd, r.total_ms,
             r.parse_ok, r.parsed_confidence, r.parsed_left_rule, r.parsed_right_rule,
             r.judge_score, r.finish_reason,
             p.ground_truth_rule
      FROM results r JOIN problems p ON r.problem_id = p.id
      ORDER BY r.id ASC
    `);
    const json = JSON.stringify(result.rows);
    const dir = resolve("docs/data");
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolve(dir, "results.json"), json);
    writeFileSync(resolve(dir, "results.js"), `window.RESULTS = ${json};\n`);
    return result.rows.length;
  } finally {
    client.close();
  }
}
