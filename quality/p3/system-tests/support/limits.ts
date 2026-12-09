// Upper bounds for waits on observable conditions (plan-v3 §2.2). They bound polling; they are
// never asserted as latencies (performance is out of scope).

/** Admission: 2 x the admission interval (5 s, infra/envs/dev/services.tf) + a cold start. */
export const ADMISSION_MAX_MS = 2 * 5_000 + 15_000;
/** Payment approved -> order PAID (time is recorded in an annotation, not asserted). */
export const PAID_MAX_MS = 20_000;
/** Reservation expiry: TTL + the [A] 60 s tolerance of FR-23. */
export const expiryMaxMs = (ttlSeconds: number): number => (ttlSeconds + 60) * 1000;
/** PSP recovery (FR-15, R6): retry the payment every RECOVER_RETRY_MS for at most this long. */
export const RECOVER_MAX_MS = 90_000;
export const RECOVER_RETRY_MS = 5_000;
/** Polling interval: >= 2 s because of the gateway's per-IP rate limit. */
export const POLL_INTERVALS = [2_000];
/** Entry-criterion probes absorb cold starts and 429s for this long before declaring INCONCLUSIVE. */
export const PROBE_MAX_MS = 30_000;
