import { performance } from "node:perf_hooks";

export type HttpResult = {
  status: number;
  ok: boolean;
  headers: Headers;
  body: string;
  totalMs: number;
};

// High-thinking calls can run several minutes, so allow a long timeout and
// retry transient network failures (the "fetch failed" drops we saw on xhigh/max).
const TIMEOUT_MS = Number(process.env.HTTP_TIMEOUT_MS ?? 600_000); // 10 min
const MAX_TRIES = Number(process.env.HTTP_MAX_TRIES ?? 3);

/** Minimal non-streaming POST. Captures status, headers, full body, total time.
 * Retries only on network/timeout errors (HTTP error *responses* are returned). */
export async function httpRequest(
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
): Promise<HttpResult> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
    const t0 = performance.now();
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
      const body = await res.text();
      const totalMs = Math.round(performance.now() - t0);
      return { status: res.status, ok: res.ok, headers: res.headers, body, totalMs };
    } catch (e) {
      lastErr = e;
      if (attempt < MAX_TRIES) await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
  throw lastErr;
}
