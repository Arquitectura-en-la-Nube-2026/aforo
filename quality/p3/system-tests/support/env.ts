// Environment contract of the P3 harness (documented in quality/p3/README.md). The CI workflow maps
// run.json {ns, grep, fault, slow} onto these variables; locally, members export them by hand.
export type FaultMode = 'none' | 'error' | 'timeout';

const DEFAULT_BASE_URL = 'https://aforo-web-131072608617.southamerica-east1.run.app';
const DEFAULT_API_BASE_URL = 'https://aforo-gateway-131072608617.southamerica-east1.run.app';

const trimSlash = (url: string) => url.replace(/\/+$/, '');
const fault = (value: string | undefined): FaultMode | undefined => {
  if (!value) return undefined;
  if (value === 'none' || value === 'error' || value === 'timeout') return value;
  throw new Error(`Invalid fault mode "${value}" (expected none|error|timeout)`);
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
  /** HMAC secret of the payment webhook; only FR-20b/c need it. Never committed. */
  webhookSecret: process.env.P3_WEBHOOK_SECRET || undefined,
} as const;

export const TIMEZONE = 'America/Bogota';
