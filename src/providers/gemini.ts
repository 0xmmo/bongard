import type {
  HttpRequest,
  MultimodalRequestParams,
  NormalizedUsage,
  ParsedResponse,
  ProviderAdapter,
  ThinkingLevel,
} from "./types.js";
import { HIGH_THINK_BUDGET } from "./types.js";

const BASE = "https://generativelanguage.googleapis.com/v1beta";

// Gemini 3.x uses thinkingLevel (low/medium/high) — NOT thinkingBudget (that is
// Gemini 2.5 only and is silently IGNORED on 3.x). 3.1 Pro can't disable
// thinking; it only sweeps low/medium/high. Clamp anything outside that.
function levelFor(level: ThinkingLevel): "low" | "medium" | "high" {
  if (level === "low" || level === "medium" || level === "high") return level;
  return level === "none" ? "low" : "high";
}

function buildRequest(params: MultimodalRequestParams): HttpRequest {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not set");

  const parts: unknown[] = [{ text: params.userText }];
  for (const img of params.images) {
    parts.push({ inlineData: { mimeType: img.mimeType, data: img.dataBase64 } });
  }

  const generationConfig: Record<string, unknown> = {
    // generous headroom so high-level thinking is never truncated
    maxOutputTokens: params.visibleMaxTokens + HIGH_THINK_BUDGET,
    thinkingConfig: { thinkingLevel: levelFor(params.thinking), includeThoughts: true },
    // temperature omitted — 3.x Pro degrades below 1 and thinking is always on.
  };

  const body: Record<string, unknown> = {
    contents: [{ role: "user", parts }],
    generationConfig,
  };
  if (params.systemText) body.systemInstruction = { parts: [{ text: params.systemText }] };

  const url = `${BASE}/models/${encodeURIComponent(params.model)}:generateContent?key=${apiKey}`;
  return {
    url,
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

function parseResponse(body: string): ParsedResponse {
  try {
    const obj = JSON.parse(body);
    const candidate = obj?.candidates?.[0];
    const parts: any[] = candidate?.content?.parts ?? [];
    const text =
      parts
        .filter((p) => p?.thought !== true)
        .map((p) => (typeof p?.text === "string" ? p.text : ""))
        .join("") || null;
    const u = obj?.usageMetadata;
    const usage: NormalizedUsage | null = u
      ? {
          input_tokens: u.promptTokenCount,
          output_tokens: u.candidatesTokenCount,
          reasoning_tokens: u.thoughtsTokenCount,
          raw: u,
        }
      : null;
    return {
      text,
      finishReason: candidate?.finishReason ?? null,
      usage,
      modelVersion: obj?.modelVersion ?? null,
      responseId: obj?.responseId ?? null,
    };
  } catch {
    return { text: null, finishReason: null, usage: null, modelVersion: null, responseId: null };
  }
}

function thinkingParamFor(level: ThinkingLevel): Record<string, unknown> {
  return { thinkingConfig: { thinkingLevel: levelFor(level), includeThoughts: true } };
}

export const gemini: ProviderAdapter = {
  name: "google",
  buildRequest,
  parseResponse,
  thinkingParamFor,
};
