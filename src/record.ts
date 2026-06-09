import type { Client } from "@libsql/client";
import { createHash } from "node:crypto";
import { httpRequest } from "./http.js";
import { redactHeaders, redactUrl } from "./redact.js";
import { computeCost, type ModelSpec } from "./models.js";
import type { MultimodalRequestParams, ThinkingLevel } from "./providers/types.js";

export type TrialContext = {
  sweepId: string;
  runnerId: string;
  problemId: string;
  spec: ModelSpec;
  thinkingLevel: ThinkingLevel;
  presentation: string;
  strategy: string;
  promptVersion: string;
  temperature: number;
  repIndex: number;
  dedupKey: string;
  params: MultimodalRequestParams;
};

export type TrialResult = {
  status: "complete" | "failed";
  httpStatus: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  costUsd: number | null;
  totalMs: number;
  errorMessage: string | null;
};

/** Replace long base64 blobs (images) with an auditable placeholder so the
 * stored request body stays small but still records that an image was sent. */
function elideImages(body: string): string {
  return body.replace(/[A-Za-z0-9+/]{500,}={0,2}/g, (m) => {
    const sha = createHash("sha256").update(m).digest("hex").slice(0, 16);
    return `<ELIDED_BASE64 sha256=${sha} chars=${m.length}>`;
  });
}

export async function recordTrial(client: Client, ctx: TrialContext): Promise<TrialResult> {
  const { spec, params } = ctx;
  const req = spec.adapter.buildRequest(params);

  let httpStatus: number | null = null;
  let responseBody = "";
  let responseHeaders: Record<string, string> = {};
  let totalMs = 0;
  let status: "complete" | "failed" = "complete";
  let errorMessage: string | null = null;

  let visibleText: string | null = null;
  let finishReason: string | null = null;
  let input: number | null = null;
  let output: number | null = null;
  let reasoning: number | null = null;
  let usageRaw: unknown = null;
  let modelVersion: string | null = null;

  try {
    const res = await httpRequest(req.url, { method: req.method, headers: req.headers, body: req.body });
    httpStatus = res.status;
    totalMs = res.totalMs;
    responseBody = res.body;
    responseHeaders = redactHeaders(res.headers);
    if (!res.ok) {
      status = "failed";
      errorMessage = `HTTP ${res.status}`;
    } else {
      const parsed = spec.adapter.parseResponse(res.body);
      visibleText = parsed.text;
      finishReason = parsed.finishReason;
      modelVersion = parsed.modelVersion;
      if (parsed.usage) {
        input = parsed.usage.input_tokens ?? null;
        output = parsed.usage.output_tokens ?? null;
        reasoning = parsed.usage.reasoning_tokens ?? null;
        usageRaw = parsed.usage.raw ?? null;
      }
      if (visibleText === null) {
        // HTTP 200 but no visible content (e.g. truncated by token budget).
        status = "failed";
        errorMessage = `no visible content (finish_reason=${finishReason ?? "?"})`;
      }
    }
  } catch (e) {
    status = "failed";
    errorMessage = e instanceof Error ? e.message : String(e);
  }

  const costUsd =
    input != null || output != null || reasoning != null
      ? computeCost(spec, input ?? 0, output ?? 0, reasoning ?? 0)
      : null;

  const elidedBody = elideImages(req.body);
  const thinkingParam = spec.adapter.thinkingParamFor(ctx.thinkingLevel, params.visibleMaxTokens);

  await client.execute({
    // OR REPLACE: a retry of a previously-failed cell overwrites its row
    // (the runner only ever reaches here for non-complete cells).
    sql: `INSERT OR REPLACE INTO results (
      created_at, sweep_id, dedup_key,
      problem_id, provider, model, thinking_level, thinking_param, presentation, strategy, prompt_version,
      temperature, max_tokens, rep_index,
      request_url, request_headers, request_body, request_body_bytes,
      http_status, response_headers, response_body, response_body_bytes, total_ms,
      input_tokens, output_tokens, reasoning_tokens, usage_raw, finish_reason,
      cost_usd, price_in, price_out, visible_text,
      node_version, runner_id, retry_count, status, error_message
    ) VALUES (
      :created_at, :sweep_id, :dedup_key,
      :problem_id, :provider, :model, :thinking_level, :thinking_param, :presentation, :strategy, :prompt_version,
      :temperature, :max_tokens, :rep_index,
      :request_url, :request_headers, :request_body, :request_body_bytes,
      :http_status, :response_headers, :response_body, :response_body_bytes, :total_ms,
      :input_tokens, :output_tokens, :reasoning_tokens, :usage_raw, :finish_reason,
      :cost_usd, :price_in, :price_out, :visible_text,
      :node_version, :runner_id, :retry_count, :status, :error_message
    )`,
    args: {
      created_at: new Date().toISOString(),
      sweep_id: ctx.sweepId,
      dedup_key: ctx.dedupKey,
      problem_id: ctx.problemId,
      provider: spec.provider,
      model: spec.model,
      thinking_level: ctx.thinkingLevel,
      thinking_param: thinkingParam ? JSON.stringify(thinkingParam) : null,
      presentation: ctx.presentation,
      strategy: ctx.strategy,
      prompt_version: ctx.promptVersion,
      temperature: ctx.temperature,
      max_tokens: params.visibleMaxTokens,
      rep_index: ctx.repIndex,
      request_url: redactUrl(req.url),
      request_headers: JSON.stringify(redactHeaders(req.headers)),
      request_body: elidedBody,
      request_body_bytes: Buffer.byteLength(req.body, "utf8"),
      http_status: httpStatus,
      response_headers: Object.keys(responseHeaders).length ? JSON.stringify(responseHeaders) : null,
      response_body: responseBody || null,
      response_body_bytes: responseBody ? Buffer.byteLength(responseBody, "utf8") : null,
      total_ms: totalMs,
      input_tokens: input,
      output_tokens: output,
      reasoning_tokens: reasoning,
      usage_raw: usageRaw != null ? JSON.stringify(usageRaw) : null,
      finish_reason: finishReason,
      cost_usd: costUsd,
      price_in: spec.priceIn,
      price_out: spec.priceOut,
      visible_text: visibleText,
      node_version: process.version,
      runner_id: ctx.runnerId,
      retry_count: 0,
      status,
      error_message: errorMessage,
    },
  });

  return {
    status,
    httpStatus,
    inputTokens: input,
    outputTokens: output,
    reasoningTokens: reasoning,
    costUsd,
    totalMs,
    errorMessage,
  };
}
