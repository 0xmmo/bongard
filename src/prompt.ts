// Rule-induction prompt for Bongard problems presented as a single composite
// board image (6 boxes on the left, 6 on the right). Strategy "direct.v1".
// The model must return a strict JSON object so score.ts can parse it uniformly
// across providers (no provider-specific structured-output / tool modes — that
// keeps one code path and composes cleanly with extended thinking).

export const STRATEGY = "direct";
export const PROMPT_VERSION = "direct.v1";

export const SYSTEM_TEXT =
  "You are an expert at solving Bongard problems — visual abstract-reasoning puzzles. " +
  "A Bongard problem shows twelve boxes split into a left group (six boxes) and a right group (six boxes). " +
  "All six left boxes share some property; all six right boxes share the opposite or a contrasting property. " +
  "Your job is to infer the single distinguishing rule.";

export const USER_TEXT = [
  "The attached image is one Bongard problem: six boxes on the left, six on the right.",
  "Study all twelve boxes and determine the rule that all left-side boxes satisfy and the contrasting rule that all right-side boxes satisfy.",
  "",
  "Respond with ONLY a single JSON object (no markdown, no prose before or after) of exactly this shape:",
  '{"left_rule": "<concise rule for the left group>", "right_rule": "<concise rule for the right group>", "confidence": <number between 0 and 1>}',
].join("\n");

export function buildPrompt(): { systemText: string; userText: string } {
  return { systemText: SYSTEM_TEXT, userText: USER_TEXT };
}
