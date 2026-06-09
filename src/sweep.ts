import { createHash } from "node:crypto";
import { FLAGSHIPS, type ModelSpec } from "./models.js";
import { PROMPT_VERSION, STRATEGY } from "./prompt.js";
import type { ThinkingLevel } from "./providers/types.js";

// Every problem in the DB × each flagship's FULL native thinking ladder ×
// 1 presentation × 1 strategy × 1 rep. (Thinking modes are per-model — see
// models.ts `thinkingModes` — so the matrix is ragged across providers.)
export const SWEEP = {
  presentation: "composite-image",
  strategy: STRATEGY,
  promptVersion: PROMPT_VERSION,
  temperature: 0,
  visibleMaxTokens: 1200, // generous for a short JSON rule answer
  reps: 1,
  models: FLAGSHIPS as ModelSpec[],
};

export type ProblemRow = {
  id: string;
  image_path: string;
  image_mime: string;
  ground_truth_rule: string | null;
};

export type Trial = {
  problemId: string;
  spec: ModelSpec;
  thinkingLevel: ThinkingLevel;
  repIndex: number;
  dedupKey: string;
};

export function makeDedupKey(
  problemId: string,
  provider: string,
  model: string,
  level: ThinkingLevel,
  presentation: string,
  strategy: string,
  promptVersion: string,
  rep: number,
): string {
  const s = [problemId, provider, model, level, presentation, strategy, promptVersion, rep].join("|");
  return createHash("sha256").update(s).digest("hex");
}

export function expandTrials(problemIds: string[]): Trial[] {
  const trials: Trial[] = [];
  for (const problemId of problemIds) {
    for (const spec of SWEEP.models) {
      for (const level of spec.thinkingModes) {
        for (let rep = 0; rep < SWEEP.reps; rep++) {
          trials.push({
            problemId,
            spec,
            thinkingLevel: level,
            repIndex: rep,
            dedupKey: makeDedupKey(
              problemId,
              spec.provider,
              spec.model,
              level,
              SWEEP.presentation,
              SWEEP.strategy,
              SWEEP.promptVersion,
              rep,
            ),
          });
        }
      }
    }
  }
  return trials;
}
