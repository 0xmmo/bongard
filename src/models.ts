import { openai } from "./providers/openai.js";
import { anthropic } from "./providers/anthropic.js";
import { gemini } from "./providers/gemini.js";
import type { ProviderAdapter, ThinkingLevel } from "./providers/types.js";

export type ModelSpec = {
  key: string; // friendly label used in logs/exports
  provider: "openai" | "anthropic" | "google";
  model: string; // API model id (override via env)
  adapter: ProviderAdapter;
  priceIn: number; // USD per 1M input tokens
  priceOut: number; // USD per 1M output tokens (thinking billed as output)
  thinkingModes: ThinkingLevel[]; // the provider's native thinking ladder
};

// One top-tier flagship per provider. Model IDs and prices are overridable via
// env and SHOULD be confirmed against each provider's current model list before
// a paid run (model names + prices move fast). Prices below are 2026 estimates
// used for the projected-cost calculation and snapshotted onto every row.
export const FLAGSHIPS: ModelSpec[] = [
  {
    key: "openai-flagship",
    provider: "openai",
    model: process.env.OPENAI_MODEL ?? "gpt-5.5",
    adapter: openai,
    priceIn: numEnv("OPENAI_PRICE_IN", 1.25),
    priceOut: numEnv("OPENAI_PRICE_OUT", 10),
    // xhigh dropped (cost guard, matching Anthropic). #1-50 xhigh rows remain in DB.
    thinkingModes: ["none", "low", "medium", "high"],
  },
  {
    key: "anthropic-flagship",
    provider: "anthropic",
    model: process.env.ANTHROPIC_MODEL ?? "claude-opus-4-8",
    adapter: anthropic,
    priceIn: numEnv("ANTHROPIC_PRICE_IN", 15),
    priceOut: numEnv("ANTHROPIC_PRICE_OUT", 75),
    // xhigh+max dropped as a cost guard (they were $0.15-1.81/call and barely
    // moved accuracy). The #1-20 xhigh/max rows already collected remain in the DB.
    thinkingModes: ["low", "medium", "high"],
  },
  {
    key: "google-flagship",
    provider: "google",
    model: process.env.GEMINI_MODEL ?? "gemini-3.1-pro-preview",
    adapter: gemini,
    priceIn: numEnv("GEMINI_PRICE_IN", 2),
    priceOut: numEnv("GEMINI_PRICE_OUT", 12),
    thinkingModes: ["low", "medium", "high"],
  },
];

/** Cheap text-only model used by score.ts as the LLM judge. */
export const JUDGE_MODEL: ModelSpec = {
  key: "judge",
  provider: process.env.JUDGE_PROVIDER as ModelSpec["provider"] ?? "openai",
  model: process.env.JUDGE_MODEL ?? "gpt-5-mini",
  adapter: openai,
  priceIn: numEnv("JUDGE_PRICE_IN", 0.25),
  priceOut: numEnv("JUDGE_PRICE_OUT", 2),
  thinkingModes: ["low"],
};

function numEnv(name: string, dflt: number): number {
  const v = process.env[name];
  if (!v) return dflt;
  const n = Number(v);
  return Number.isFinite(n) ? n : dflt;
}

/** Cost in USD from token counts. Thinking/reasoning tokens are billed as output. */
export function computeCost(
  spec: { priceIn: number; priceOut: number },
  inputTokens: number,
  outputTokens: number,
  reasoningTokens: number,
): number {
  return (
    (inputTokens * spec.priceIn) / 1_000_000 +
    ((outputTokens + reasoningTokens) * spec.priceOut) / 1_000_000
  );
}
