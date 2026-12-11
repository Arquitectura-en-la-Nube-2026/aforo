// P3 fixtures: entry criterion (systemAvailable), QA data (qa), actors (buyer, twoBuyers) and the
// API as an actor uses it (api). Tests import { test, expect } from here, never from @playwright/test.
import { randomBytes, randomUUID } from 'node:crypto';
import {
  test as base,
  expect,
  request as playwrightRequest,
  type APIRequestContext,
  type APIResponse,
  type BrowserContext,
  type Page,
  type TestInfo,
} from '@playwright/test';
import { BASE_NAMESPACE, slotIds, type SectorName, type SlotName } from '../shared/qa-ids.mjs';
import { CatalogPage, LoginPage } from './pages';
import { ENV, type FaultMode } from './support/env';
import { PROBE_MAX_MS } from './support/limits';
import type { AvailabilityDto, EventDto, ProblemDto, SaleState } from './support/types';

// ---------------------------------------------------------------------------------------------
// api: APIRequestContext over API_BASE_URL with Idempotency-Key and X-Correlation-Id
// ---------------------------------------------------------------------------------------------

export interface RequestOptions {
  /** JSON body (POST). */
  body?: unknown;
  /** Raw body sent byte for byte (webhook HMAC). Wins over `body`. */
  rawBody?: string;
  buyer?: Pick<Buyer, 'authHeader'>;
  /** Idempotency-Key for a POST: a new v4 unless given; `false` omits the header. */
  idempotencyKey?: string | false;
  /** X-Correlation-Id: a new v4 unless given. */
  correlationId?: string;
  headers?: Record<string, string>;
  /** 0 = do not follow redirects. */
  maxRedirects?: number;
}

export interface Api {
  readonly request: APIRequestContext;
  get(path: string, options?: RequestOptions): Promise<APIResponse>;
  post(path: string, options?: RequestOptions): Promise<APIResponse>;
  /** Current `available` of one sector (asserts 200). */
  availabilityOf(eventId: string, sectorId: string): Promise<number>;
  /** Asserts status, application/problem+json and `code`; returns the problem. */
  expectProblem(res: APIResponse, status: number, code: string): Promise<ProblemDto>;
}

function makeApi(request: APIRequestContext, testInfo?: TestInfo): Api {
  const send = async (
    method: 'GET' | 'POST',
    path: string,
    o: RequestOptions = {},
  ): Promise<APIResponse> => {
    const correlationId = o.correlationId ?? randomUUID();
    const headers: Record<string, string> = { 'X-Correlation-Id': correlationId, ...o.headers };
    if (o.buyer) headers.Authorization = o.buyer.authHeader;
    if (method === 'POST' && o.idempotencyKey !== false)
      headers['Idempotency-Key'] = o.idempotencyKey ?? randomUUID();
    let data: string | undefined;
    if (o.rawBody !== undefined) data = o.rawBody;
    else if (o.body !== undefined) data = JSON.stringify(o.body);
    if (data !== undefined) headers['Content-Type'] = 'application/json';
    const res = await request.fetch(path, {
      method,
      headers,
      data,
      maxRedirects: o.maxRedirects,
      failOnStatusCode: false,
    });
    // Evidence: every correlationId of the test, with its outcome.
    testInfo?.annotations.push({
      type: 'correlationId',
      description: `${method} ${new URL(res.url()).pathname} -> ${res.status()} ${correlationId}`,
    });
    return res;
  };
  return {
    request,
    get: (path, o) => send('GET', path, o),
    post: (path, o) => send('POST', path, o),
    async availabilityOf(eventId, sectorId) {
      const res = await send('GET', `/api/v1/events/${eventId}/availability`);
      expect(res.status(), `availability of event ${eventId}`).toBe(200);
      const sector = ((await res.json()) as AvailabilityDto).sectors.find(
        (s) => s.sectorId === sectorId,
      );
      expect(sector, `sector ${sectorId} in availability of ${eventId}`).toBeDefined();
      return sector!.available;
    },
    async expectProblem(res, status, code) {
      expect(res.status(), `HTTP status (expected ${status} ${code})`).toBe(status);
      expect(res.headers()['content-type'] ?? '', 'problem content type').toContain(
        'application/problem+json',
      );
      const problem = (await res.json()) as ProblemDto;
      expect(problem.code, 'problem code').toBe(code);
      return problem;
    },
  };
}

/** GET retried on network errors, 429 and 5xx (cold start) for up to PROBE_MAX_MS; 2xx-4xx return at once. */
async function getAbsorbingTransients(
  request: APIRequestContext,
  url: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: unknown; cause?: string }> {
  let last: { status: number; body: unknown; cause?: string } = {
    status: 0,
    body: undefined,
    cause: 'no attempt',
  };
  try {
    await expect(async () => {
      try {
        const res = await request.get(url, {
          headers: { 'X-Correlation-Id': randomUUID(), ...headers },
          failOnStatusCode: false,
        });
        const text = await res.text();
        let body: unknown = text;
        try {
          body = JSON.parse(text);
        } catch {
          /* not JSON */
        }
        last = { status: res.status(), body };
      } catch (error) {
        last = { status: 0, body: undefined, cause: (error as Error).message.split('\n')[0] };
      }
      expect(last.status === 0 || last.status === 429 || last.status >= 500).toBe(false);
    }).toPass({ intervals: [2_000], timeout: PROBE_MAX_MS });
  } catch {
    /* transient condition never cleared: `last` holds the evidence */
  }
  return last;
}

// ---------------------------------------------------------------------------------------------
// buyer
// ---------------------------------------------------------------------------------------------

export interface Buyer {
  email: string;
  name: string;
  userId: string;
  token: string;
  authHeader: string;
  /** Logs in through the UI with LoginPage and returns the catalog. */
  loginUi(page: Page): Promise<CatalogPage>;
}

const tcIdOf = (title: string): string =>
  /^(TC-[A-Z0-9]+-\d{2})\b/.exec(title)?.[1] ?? 'TC-UNKNOWN-00';

async function createBuyer(api: Api, testInfo: TestInfo, label = ''): Promise<Buyer> {
  const tcId = tcIdOf(testInfo.title);
  const local = `tc-${tcId.slice(3).toLowerCase()}${label ? `-${label}` : ''}-${ENV.runId}-${randomBytes(3).toString('hex')}`;
  const name = `QA ${tcId}${label ? ` ${label.toUpperCase()}` : ''}`;
  let email = `${local}@qa.aforo`;
  let res = await api.post('/api/v1/auth/login', {
    body: { email, displayName: name },
    idempotencyKey: false,
  });
  if (res.status() === 422) {
    // Fallback if the gateway ever rejects the `qa.aforo` domain.
    email = `${local}@qa.aforo.dev`;
    testInfo.annotations.push({
      type: 'note',
      description: 'buyer email fell back to @qa.aforo.dev',
    });
    res = await api.post('/api/v1/auth/login', {
      body: { email, displayName: name },
      idempotencyKey: false,
    });
  }
  expect(res.status(), `login of ${email}`).toBe(200);
  const session = (await res.json()) as { accessToken: string; user: { id: string } };
  testInfo.annotations.push({ type: 'buyer', description: `${email} (${session.user.id})` });
  return {
    email,
    name,
    userId: session.user.id,
    token: session.accessToken,
    authHeader: `Bearer ${session.accessToken}`,
    loginUi: (page) => new LoginPage(page).open().then((login) => login.login(email, name)),
  };
}

// ---------------------------------------------------------------------------------------------
// qa: slots of the namespace, ids computed by shared/qa-ids.mjs
// ---------------------------------------------------------------------------------------------

export interface Slot {
  name: SlotName;
  eventId: string;
  /** Sector ids by name. Reading a sector the namespace lacks skips the test as INCONCLUSIVE. */
  sectors: Record<SectorName, string>;
  expectedSaleState: SaleState;
  rules: {
    maxTicketsPerPerson: number;
    reservationTtlSeconds: number;
    openingWindowSeconds: number;
  };
  /** GET /events/{id} as observed when the slot was checked. */
  event: EventDto;
}

export interface SlotOptions {
  /**
   * The test pays (any `@psp` test or one that calls `payOrder`). A payable slot is never used in
   * namespace `base`: the test is NOT RUN (precondition). Default false.
   */
  payable?: boolean;
}

export interface Qa {
  ns: string;
  slot(name: SlotName, options?: SlotOptions): Promise<Slot>;
}

type SlotCheck = { ok: true; event: EventDto } | { ok: false; cause: string };

// ---------------------------------------------------------------------------------------------
// Worker-scoped probe (cached): the entry criterion is evaluated once per worker, applied per test.
// ---------------------------------------------------------------------------------------------

interface Probe {
  /** (1) GET /api/v1/events -> 200. */
  api(): Promise<string | null>;
  /** (2) MAIN of P3_NS: 'absent' when not seeded (qa.slot decides), else null or the cause. */
  main(): Promise<string | null | 'absent'>;
  /** (3) GET /queue/{MAIN}/status with a probe buyer is not 5xx (404 = not in the queue: OK). */
  queue(): Promise<string | null>;
  /** (3b) GET <BASE_URL>/login -> 200. */
  web(): Promise<string | null>;
  /** Slot check, cached per worker. */
  slot(ns: string, name: SlotName): Promise<SlotCheck>;
  request: APIRequestContext;
}

const memo = <T>(fn: () => Promise<T>): (() => Promise<T>) => {
  let p: Promise<T> | undefined;
  return () => (p ??= fn());
};

function makeProbe(request: APIRequestContext): Probe {
  const slots = new Map<string, Promise<SlotCheck>>();
  const checkSlot = async (ns: string, name: SlotName): Promise<SlotCheck> => {
    const ids = slotIds(ns, name);
    if (!ids) return { ok: false, cause: `slot ${name} not available in namespace ${ns}` };
    const ev = await getAbsorbingTransients(request, `/api/v1/events/${ids.eventId}`);
    if (ev.status !== 200)
      return {
        ok: false,
        cause: `slot ${name} of namespace ${ns} not found (GET /events ${ev.status}${ev.cause ? `: ${ev.cause}` : ''})`,
      };
    const event = ev.body as EventDto;
    if (event.saleState !== ids.expectedSaleState) {
      return {
        ok: false,
        cause: `slot ${name} of namespace ${ns} not ${ids.expectedSaleState} (saleState ${event.saleState})`,
      };
    }
    const av = await getAbsorbingTransients(request, `/api/v1/events/${ids.eventId}/availability`);
    if (av.status !== 200)
      return {
        ok: false,
        cause: `slot ${name} of namespace ${ns} not projected (GET /availability ${av.status})`,
      };
    return { ok: true, event };
  };
  const probe: Probe = {
    request,
    api: memo(async () => {
      const r = await getAbsorbingTransients(
        request,
        '/api/v1/events?status=PUBLISHED&page=0&size=1',
      );
      return r.status === 200
        ? null
        : `API not available (GET /api/v1/events ${r.status}${r.cause ? `: ${r.cause}` : ''})`;
    }),
    main: memo(async () => {
      if (!ENV.ns) return 'absent';
      const ids = slotIds(ENV.ns, 'MAIN');
      if (!ids) return 'absent';
      const ev = await getAbsorbingTransients(request, `/api/v1/events/${ids.eventId}`);
      if (ev.status === 404) return 'absent';
      if (ev.status !== 200)
        return `MAIN of namespace ${ENV.ns} unreadable (GET /events ${ev.status})`;
      const av = await getAbsorbingTransients(
        request,
        `/api/v1/events/${ids.eventId}/availability`,
      );
      return av.status === 200
        ? null
        : `MAIN of namespace ${ENV.ns} has no availability (GET /availability ${av.status})`;
    }),
    queue: memo(async () => {
      const ids = ENV.ns ? slotIds(ENV.ns, 'MAIN') : null;
      if (!ids) return null;
      const email = `p3-probe-${ENV.runId}-${randomBytes(3).toString('hex')}@qa.aforo`;
      const login = await request.post('/api/v1/auth/login', {
        data: { email, displayName: 'QA probe' },
        failOnStatusCode: false,
      });
      if (login.status() !== 200) return `probe login failed (${login.status()})`;
      const { accessToken } = (await login.json()) as { accessToken: string };
      const st = await getAbsorbingTransients(request, `/api/v1/queue/${ids.eventId}/status`, {
        Authorization: `Bearer ${accessToken}`,
      });
      return st.status !== 0 && st.status < 500
        ? null
        : `queue not available (GET /queue/status ${st.status}${st.cause ? `: ${st.cause}` : ''})`;
    }),
    web: memo(async () => {
      const r = await getAbsorbingTransients(request, `${ENV.baseUrl}/login`);
      return r.status === 200
        ? null
        : `web not available (GET /login ${r.status}${r.cause ? `: ${r.cause}` : ''})`;
    }),
    slot(ns, name) {
      const key = `${ns}|${name}`;
      if (!slots.has(key)) slots.set(key, checkSlot(ns, name));
      return slots.get(key)!;
    },
  };
  return probe;
}

/**
 * Fault mode a @psp test needs: @F3-timeout|error -> that mode, @F3-recover and the rest -> none.
 * @F3-recover also needs P3_FAULT_RECOVERED_FROM (checked in systemAvailable).
 */
export function requiredFault(tags: readonly string[]): FaultMode {
  if (tags.includes('@F3-timeout')) return 'timeout';
  if (tags.includes('@F3-error')) return 'error';
  return 'none';
}

// ---------------------------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------------------------

export interface ActorWithPage extends Buyer {
  context: BrowserContext;
  page: Page;
}

interface TestFixtures {
  systemAvailable: void;
  api: Api;
  buyer: Buyer;
  /** One more unique buyer per call (series that need many orders beyond the per-person limit). */
  newBuyer: (label: string) => Promise<Buyer>;
  qa: Qa;
  twoBuyers: { a: ActorWithPage; b: ActorWithPage };
}

interface WorkerFixtures {
  probe: Probe;
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  probe: [
    async ({}, use) => {
      const request = await playwrightRequest.newContext({ baseURL: ENV.apiBaseUrl });
      await use(makeProbe(request));
      await request.dispose();
    },
    { scope: 'worker' },
  ],

  // Entry criterion (plan-v3 §2.3). Any failure -> INCONCLUSIVE; 429 and cold starts are absorbed.
  systemAvailable: [
    async ({ probe }, use, testInfo) => {
      const tags = testInfo.tags;
      const inconclusive = (cause: string) => testInfo.skip(true, `INCONCLUSIVE: ${cause}`);
      const actual = ENV.faultObserved ?? ENV.faultDeclared;
      // A recovery test is evidence only after an injected fault was switched off (P2 recovery step).
      // Checked first: it needs no network.
      if (tags.includes('@F3-recover')) {
        if (!ENV.faultRecoveredFrom)
          inconclusive('no injected fault before recovery (P3_FAULT_RECOVERED_FROM unset)');
        if (actual !== 'none')
          inconclusive(
            `fault mode is ${actual}, recovery needs none after ${ENV.faultRecoveredFrom}`,
          );
        testInfo.annotations.push({
          type: 'fault-recovered-from',
          description: ENV.faultRecoveredFrom!,
        });
      }
      // FR-16 counts the calls from a closed breaker: only the first test of a fresh error phase.
      if (tags.includes('@FR-16') && !ENV.errorPhaseFresh)
        inconclusive('not the first test of a fresh error phase (P3_ERROR_PHASE_FRESH unset)');
      const apiDown = await probe.api();
      if (apiDown) inconclusive(apiDown);
      const main = await probe.main();
      if (main && main !== 'absent') inconclusive(main);
      if ((tags.includes('@F1') || tags.includes('@ui')) && main === null) {
        const queueDown = await probe.queue();
        if (queueDown) inconclusive(queueDown);
      }
      if (tags.includes('@ui')) {
        const webDown = await probe.web();
        if (webDown) inconclusive(webDown);
      }
      if (tags.includes('@psp')) {
        const required = requiredFault(tags);
        if (!ENV.faultObserved)
          testInfo.annotations.push({
            type: 'fault-mode',
            description: `declared, not observed (${ENV.faultDeclared})`,
          });
        else
          testInfo.annotations.push({
            type: 'fault-mode',
            description: `observed (${ENV.faultObserved})`,
          });
        if (actual !== required) inconclusive(`fault mode is ${actual}, test needs ${required}`);
      }
      await use();
    },
    { auto: true },
  ],

  api: async ({}, use, testInfo) => {
    const request = await playwrightRequest.newContext({ baseURL: ENV.apiBaseUrl });
    await use(makeApi(request, testInfo));
    await request.dispose();
  },

  buyer: async ({ api }, use, testInfo) => {
    await use(await createBuyer(api, testInfo));
  },

  newBuyer: async ({ api }, use, testInfo) => {
    await use((label) => createBuyer(api, testInfo, label));
  },

  qa: async ({ probe }, use, testInfo) => {
    const ns = ENV.ns;
    const qa: Qa = {
      get ns() {
        if (!ns) testInfo.skip(true, 'NOT RUN (precondition): P3_NS not set');
        return ns!;
      },
      async slot(name, { payable = false } = {}) {
        if (!ns) testInfo.skip(true, 'NOT RUN (precondition): P3_NS not set');
        // RUNBOOK rule: never pay orders in the product seed. Checked before the probe (no network).
        if (payable && ns === BASE_NAMESPACE)
          testInfo.skip(
            true,
            'NOT RUN (precondition): payments are not allowed in the base namespace (RUNBOOK rule)',
          );
        const ids = slotIds(ns!, name);
        const check = await probe.slot(ns!, name);
        if (!ids || !check.ok) {
          testInfo.skip(
            true,
            `INCONCLUSIVE: ${check.ok ? `slot ${name} not available in namespace ${ns}` : check.cause}`,
          );
          throw new Error('unreachable');
        }
        const sectors = new Proxy(ids.sectors as Record<SectorName, string>, {
          get(target, key: string) {
            const id = target[key as SectorName];
            if (!id)
              testInfo.skip(
                true,
                `INCONCLUSIVE: sector ${key} of slot ${name} not available in namespace ${ns}`,
              );
            return id;
          },
        });
        testInfo.annotations.push({
          type: 'slot',
          description: `${ns}/${name} ${ids.eventId}${ns === BASE_NAMESPACE ? ' (product seed: do not pay)' : ''}`,
        });
        return {
          name,
          eventId: ids.eventId,
          sectors,
          expectedSaleState: ids.expectedSaleState,
          rules: ids.rules,
          event: check.event,
        };
      },
    };
    await use(qa);
  },

  twoBuyers: async ({ api, browser }, use, testInfo) => {
    const contexts: BrowserContext[] = [];
    const actor = async (label: string): Promise<ActorWithPage> => {
      const buyer = await createBuyer(api, testInfo, label);
      const context = await browser.newContext({ baseURL: ENV.baseUrl });
      contexts.push(context);
      return { ...buyer, context, page: await context.newPage() };
    };
    const a = await actor('a');
    const b = await actor('b');
    await use({ a, b });
    await Promise.all(contexts.map((c) => c.close()));
  },
});

export { expect };
