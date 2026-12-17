// Smoke extractor: error ratio and p95 of the measured requests (report only, no thresholds).
import { percentile } from '../lib/common.mjs';

export function extract({ series, summary }) {
  const m = series.filter((r) => r.scenario === 'measure');
  const errors = m.filter((r) => !(r.status >= 200 && r.status < 400)).length;
  const dropped = summary?.metrics?.dropped_iterations?.count ?? 0;
  return {
    requests: m.length,
    error_ratio: m.length + dropped ? (errors + dropped) / (m.length + dropped) : null,
    p95_ms: percentile(m.map((r) => r.duration_ms), 95),
    dropped_iterations: dropped,
  };
}
