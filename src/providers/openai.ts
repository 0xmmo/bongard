import type {
  HttpRequest,
  MultimodalRequestParams,
  NormalizedUsage,
  ParsedResponse,
  ProviderAdapter,
  ThinkingLevel,
} from "./types.js";
import { HIGH_THINK_BUDGET } from "./types.js";

const URL = "https://api.openai.com/v1/chat/completions";

// gpt-5.5 reasoning_effort accepts none/low/medium/high/xhigh — pass the native
// mode straight through.
function effortFor(level: ThinkingLevel): ThinkingLevel {
  return level;
}

// Reasoning tokens count *inside* max_completion_tokens, so we add headroom on
// top of the visible allowance, scaled by effort to avoid truncation.
const HEADROOM: Record<ThinkingLevel, number> = {
  none: 1024,
  low: 4000,
  medium: 8000,
  high: 16000,
  xhigh: 32000,
  max: 32000,
};
function reasoningHeadroom(level: ThinkingLevel): number {
  return HEADROOM[level] ?? HIGH_THINK_BUDGET;
}

function buildRequest(params: MultimodalRequestParams): HttpRequest {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY is not set");

  const content: unknown[] = [{ type: "text", text: params.userText }];
  for (const img of params.images) {
    content.push({
      type: "image_url",
      image_url: { url: `data:${img.mimeType};base64,${img.dataBase64}` },
    });
  }

  const messages: unknown[] = [];
  if (params.systemText) messages.push({ role: "system", content: params.systemText });
  messages.push({ role: "user", content });

  const body: Record<string, unknown> = {
    model: params.model,
    messages,
    max_completion_tokens: params.visibleMaxTokens + reasoningHeadroom(params.thinking),
    reasoning_effort: effortFor(params.thinking),
    // NOTE: temperature is intentionally omitted — flagship reasoning models
    // reject non-default temperature.
  };

  return {
    url: URL,
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
  };
}

function normalizeUsage(u: any): NormalizedUsage | null {
  if (!u) return null;
  const out: NormalizedUsage = { raw: u };
  if (typeof u.prompt_tokens === "number") out.input_tokens = u.prompt_tokens;
  const reasoning = u.completion_tokens_details?.reasoning_tokens;
  if (typeof reasoning === "number") out.reasoning_tokens = reasoning;
  // completion_tokens includes reasoning tokens — strip them so output_tokens is
  // "visible content tokens" everywhere.
  if (typeof u.completion_tokens === "number") {
    out.output_tokens = u.completion_tokens - (typeof reasoning === "number" ? reasoning : 0);
  }
  return out;
}

function parseResponse(body: string): ParsedResponse {
  try {
    const obj = JSON.parse(body);
    const choice = obj.choices?.[0];
    return {
      text: typeof choice?.message?.content === "string" ? choice.message.content : null,
      finishReason: choice?.finish_reason ?? null,
      usage: normalizeUsage(obj.usage),
      modelVersion: obj.model ?? null,
      responseId: obj.id ?? null,
    };
  } catch {
    return { text: null, finishReason: null, usage: null, modelVersion: null, responseId: null };
  }
}

function thinkingParamFor(level: ThinkingLevel): Record<string, unknown> {
  return { reasoning_effort: effortFor(level) };
}

export const openai: ProviderAdapter = {
  name: "openai",
  buildRequest,
  parseResponse,
  thinkingParamFor,
};
