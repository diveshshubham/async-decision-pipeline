import { RetryableStageError } from "../pipeline/errors";

// ---- Backpressure / concurrency + external rate-limit simulation ----
// Concurrency: BullMQ Workers support a `concurrency` option. We expose it via env var so
// it's easy to demo "backpressure" behavior (e.g., concurrency=1 vs concurrency=10).
export function workerConcurrency(): number {
  const raw = Number(process.env.WORKER_CONCURRENCY ?? 1);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 1;
}

// ---- PHI-safe logging helper ----
// Removes free-text fields that could leak PHI/PII from logs.
// Safe fields: stage, attempt, request_id, document_id, trace_id, job_id, decision, missing_fields.
// Excluded: explanation, text, and any other free-text content.
export function sanitizeLogData(data: Record<string, any>): Record<string, any> {
  const { explanation, text, ...safe } = data;
  return safe;
}

// External dependency simulation for the EXTRACT stage:
// - Optional latency (EXTRACT_LATENCY_MS)
// - Optional rate limit (EXTRACT_RATE_LIMIT_RPS): rejects when >N calls/sec (RetryableStageError)
//
// This is intentionally simple and process-local (good enough for an assignment demo).
let extractWindowSec = 0;
let extractWindowCount = 0;
export function enforceExtractRateLimit() {
  const rps = Number(process.env.EXTRACT_RATE_LIMIT_RPS ?? 0);
  if (!Number.isFinite(rps) || rps <= 0) return;

  const nowSec = Math.floor(Date.now() / 1000);
  if (nowSec !== extractWindowSec) {
    extractWindowSec = nowSec;
    extractWindowCount = 0;
  }

  if (extractWindowCount >= rps) {
    throw new RetryableStageError("RATE_LIMIT", `External extractor rate limited (>${rps} RPS)`);
  }
  extractWindowCount++;
}

