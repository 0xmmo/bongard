// Native thinking modes across providers. Each provider sweeps the subset it
// supports (see models.ts `thinkingModes`). "none" = true off (OpenAI only).
export type ThinkingLevel = "none" | "low" | "medium" | "high" | "xhigh" | "max";

export type ImageInput = {
  mimeType: string; // e.g. "image/png"
  dataBase64: string; // raw base64, no data: prefix
};

export type MultimodalRequestParams = {
  model: string;
  systemText?: string;
  userText: string;
  images: ImageInput[];
  /** Visible-output token allowance. Adapters add the thinking budget on top of this. */
  visibleMaxTokens: number;
  temperature: number;
  thinking: ThinkingLevel;
};

export type NormalizedUsage = {
  input_tokens?: number;
  /** VISIBLE output tokens only — thinking/reasoning tokens are stripped out. */
  output_tokens?: number;
  reasoning_tokens?: number;
  raw?: unknown;
};

export type HttpRequest = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
};

export type ParsedResponse = {
  text: string | null;
  finishReason: string | null;
  usage: NormalizedUsage | null;
  modelVersion: string | null;
  responseId: string | null;
};

export type ProviderAdapter = {
  name: "openai" | "anthropic" | "google";
  buildRequest(params: MultimodalRequestParams): HttpRequest;
  parseResponse(body: string): ParsedResponse;
  /**
   * The native thinking field(s) actually sent, recorded verbatim for auditing.
   * Returns null when nothing thinking-specific is sent (the "off" baseline on
   * providers where off means "omit the field").
   */
  thinkingParamFor(level: ThinkingLevel, visibleMaxTokens: number): Record<string, unknown> | null;
};

/**
 * Thinking budget (in tokens) used for the "high" level. Tunable knob — kept
 * modest for the cost-bounded smoke sweep. "off" sends 0 / minimal.
 */
export const HIGH_THINK_BUDGET = 6000;
