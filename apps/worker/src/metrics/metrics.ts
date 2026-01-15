type HistogramBucket = { le_ms: number; count: number };

type MetricsSnapshot = {
  jobs_processed_total: number;
  failures_total: number;
  retries_total: number;
  end_to_end_latency_buckets: HistogramBucket[];
};

// Process-local metrics (sufficient for assignment demo).
// In production you'd export Prometheus/OpenTelemetry metrics and aggregate across replicas.
const state: MetricsSnapshot = {
  jobs_processed_total: 0,
  failures_total: 0,
  retries_total: 0,
  end_to_end_latency_buckets: [
    { le_ms: 1000, count: 0 },
    { le_ms: 5000, count: 0 },
    { le_ms: 10000, count: 0 },
    { le_ms: 30000, count: 0 },
    { le_ms: 60000, count: 0 },
    { le_ms: Number.POSITIVE_INFINITY, count: 0 },
  ],
};

export function recordJobProcessed() {
  state.jobs_processed_total++;
}

export function recordRetry() {
  state.retries_total++;
}

export function recordFailure() {
  state.failures_total++;
}

export function recordEndToEndLatencyMs(ms: number) {
  const v = Number.isFinite(ms) && ms >= 0 ? ms : 0;
  for (const b of state.end_to_end_latency_buckets) {
    if (v <= b.le_ms) {
      b.count++;
      return;
    }
  }
  // should never happen (Infinity bucket)
  state.end_to_end_latency_buckets[state.end_to_end_latency_buckets.length - 1].count++;
}

export function getMetricsSnapshot(): MetricsSnapshot {
  // shallow clone is fine (buckets are small)
  return {
    jobs_processed_total: state.jobs_processed_total,
    failures_total: state.failures_total,
    retries_total: state.retries_total,
    end_to_end_latency_buckets: state.end_to_end_latency_buckets.map((b) => ({ ...b })),
  };
}

