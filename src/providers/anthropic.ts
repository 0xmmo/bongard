import type {
  HttpRequest,
  MultimodalRequestParams,
  NormalizedUsage,
  ParsedResponse,
  ProviderAdapter,
  ThinkingLevel,
} from "./types.js";
import { HIGH_THINK_BUDGET } from "./types.js";

const URL = "https://api.anthropic.com/v1/messages";
const VERSION = "2023-06-01";

// Opus 4.8 uses ADAPTIVE thinking: `thinking:{type:"adaptive"}` plus an
// `output_config.effort` knob (low/medium/high/xhigh/max; default high). The
// older `thinking.type:"enabled"` + budget_tokens is rejected. No hard "off".
function effortFor(level: ThinkingLevel): ThinkingLevel {
  return level;
}

// Headroom for max_tokens (thinking tokens count against it under adaptive).
const HEADROOM: Record<ThinkingLevel, number> = {
  none: 1500,
  low: 4000,
  medium: 8000,
  high: 16000,
  xhigh: 32000,
  max: 48000,
};
function headroom(level: ThinkingLevel): number {
  return HEADROOM[level] ?? HIGH_THINK_BUDGET;
}

function buildRequest(params: MultimodalRequestParams): HttpRequest {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set");

  const content: unknown[] = [{ type: "text", text: params.userText }];
  for (const img of params.images) {
    content.push({
      type: "image",
      source: { type: "base64", media_type: img.mimeType, data: img.dataBase64 },
    });
  }

  const body: Record<string, unknown> = {
    model: params.model,
    max_tokens: params.visibleMaxTokens + headroom(params.thinking),
    messages: [{ role: "user", content }],
    thinking: { type: "adaptive" },
    output_config: { effort: effortFor(params.thinking) },
    // temperature is deprecated for this model — omit it entirely.
  };
  if (params.systemText) body.system = params.systemText;

  return {
    url: URL,
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": VERSION,
    },
    body: JSON.stringify(body),
  };
}

function normalizeUsage(u: any): NormalizedUsage | null {
  if (!u) return null;
  const out: NormalizedUsage = { raw: u };
  if (typeof u.input_tokens === "number") out.input_tokens = u.input_tokens;
  const thinking = u.output_tokens_details?.thinking_tokens;
  if (typeof thinking === "number") out.reasoning_tokens = thinking;
  // output_tokens includes thinking — strip it so output_tokens is visible-only.
  if (typeof u.output_tokens === "number") {
    out.output_tokens = u.output_tokens - (typeof thinking === "number" ? thinking : 0);
  }
  return out;
}

function parseResponse(body: string): ParsedResponse {
  try {
    const obj = JSON.parse(body);
    // content is an array of blocks; concatenate only the visible text blocks
    // (skip "thinking" blocks).
    const text = Array.isArray(obj.content)
      ? obj.content
          .map((b: any) => (b?.type === "text" && typeof b.text === "string" ? b.text : ""))
          .join("")
      : null;
    return {
      text: text && text.length > 0 ? text : null,
      finishReason: obj.stop_reason ?? null,
      usage: normalizeUsage(obj.usage),
      modelVersion: obj.model ?? null,
      responseId: obj.id ?? null,
    };
  } catch {
    return { text: null, finishReason: null, usage: null, modelVersion: null, responseId: null };
  }
}

function thinkingParamFor(level: ThinkingLevel): Record<string, unknown> {
  return { thinking: { type: "adaptive" }, output_config: { effort: effortFor(level) } };
}

export const anthropic: ProviderAdapter = {
  name: "anthropic",
  buildRequest,
  parseResponse,
  thinkingParamFor,
};
