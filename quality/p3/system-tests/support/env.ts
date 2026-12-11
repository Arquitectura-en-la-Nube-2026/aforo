// Environment contract of the P3 harness (documented in quality/p3/README.md). The CI workflow maps
// run.json {ns, grep, fault, faultRecoveredFrom, slow} onto these variables; locally, members export them by hand.
export type FaultMode = 'none' | 'error' | 'timeout';

const DEFAULT_BASE_URL = 'https://aforo-web-131072608617.southamerica-east1.run.app';
const DEFAULT_API_BASE_URL = 'https://aforo-gateway-131072608617.southamerica-east1.run.app';

const trimSlash = (url: string) => url.replace(/\/+$/, '');
const fault = (value: string | undefined): FaultMode | undefined => {
  if (!value) return undefined;
  if (value === 'none' || value === 'error' || value === 'timeout') return value;
  throw new Error(`Invalid fault mode "${value}" (expected none|error|timeout)`);
};

/** Fault injected before a recovery run: only error|timeout are meaningful; empty means none. */
const recoveredFrom = (value: string | undefined): Exclude<FaultMode, 'none'> | undefined => {
  if (!value) return undefined;
  if (value === 'error' || value === 'timeout') return value;
  throw new Error(`Invalid P3_FAULT_RECOVERED_FROM "${value}" (expected error|timeout or empty)`);
};

export const ENV = {
  /** Public web (use.baseURL). */
  baseUrl: trimSlash(process.env.BASE_URL || DEFAULT_BASE_URL),
  /** Public gateway (fixture `api`). */
  apiBaseUrl: trimSlash(process.env.API_BASE_URL || DEFAULT_API_BASE_URL),
  /** QA namespace; unset -> every test that uses `qa` is NOT RUN (precondition). */
  ns: process.env.P3_NS || undefined,
  /** Part of every unique buyer email. playwright.config.ts fixes it once so workers share it. */
  runId: process.env.P3_RUN_ID || Date.now().toString(36),
  /** Fault mode declared for this run (run.json -> P3_FAULT). */
  faultDeclared: fault(process.env.P3_FAULT) ?? 'none',
  /** Fault mode observed with gcloud (p3-check / workflow). When present it wins over the declared one. */
  faultObserved: fault(process.env.P3_FAULT_OBSERVED),
  /**
   * Fault injected (and then switched off) before this run (run.json -> P3_FAULT_RECOVERED_FROM).
   * Set by the operator for the P2 recovery step; unset -> every @F3-recover test is INCONCLUSIVE.
   */
  faultRecoveredFrom: recoveredFrom(process.env.P3_FAULT_RECOVERED_FROM),
  /**
   * The operator (or tools/p2-run.mjs) declares that the circuit breaker was closed when the error
   * phase started (a recovery to none accepted a payment) and that no other @psp test ran since.
   * Unset -> every @FR-16 test is INCONCLUSIVE: a series that starts on an open or HALF_OPEN breaker
   * measures a false N.
   */
  errorPhaseFresh: process.env.P3_ERROR_PHASE_FRESH === '1',
  /** HMAC secret of the payment webhook; only FR-20b/c need it. Never committed. */
  webhookSecret: process.env.P3_WEBHOOK_SECRET || undefined,
} as const;

export const TIMEZONE = 'America/Bogota';
