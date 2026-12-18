import https from "node:https";
import { HttpClient, MetadataClient, StructuredLogger, getCorrelationId } from "@aforo/common";
import type { InventoryConfig } from "../config/inventory-config";

export const EXPIRY_SCHEDULER = Symbol("EXPIRY_SCHEDULER");

/** Triggers POST /internal/v1/reservations/{id}/expire at `expiresAt`. Only a trigger: expires_at is the truth. */
export interface ExpiryScheduler {
  schedule(reservationId: string, expiresAt: Date, correlationId: string): Promise<void>;
}

// The service's custom audience (infra/modules/cloud-run-service): valid on every URL of it.
const AUDIENCE = "aforo-inventory";

/**
 * One named Cloud Tasks task per reservation (name = reservationId, so a retry cannot create a
 * second one). The task carries the purchase's X-Correlation-Id, so the expiry and its
 * ReservationExpired event join the purchase in the logs (E-05).
 */
const CONNECT_TIMEOUT_MS = 1000;
const RESPONSE_TIMEOUT_MS = 5000;

export interface CloudTasksSchedulerDeps {
  metadata?: MetadataClient;
  /** Test seam for the T(C1) transport; defaults to node:https. */
  httpsRequest?: typeof https.request;
}

/**
 * With T_C1=off the request goes through the shared HttpClient exactly as before. With T_C1=on it goes
 * through a dedicated keep-alive https.Agent (HttpClient cannot take an agent and packages/common is
 * another unit), so a burst reuses TLS connections instead of opening one per createTask call.
 */
export class CloudTasksExpiryScheduler implements ExpiryScheduler {
  private readonly http = new HttpClient({ connectTimeoutMs: CONNECT_TIMEOUT_MS, responseTimeoutMs: RESPONSE_TIMEOUT_MS });
  private readonly metadata: MetadataClient;
  private readonly httpsRequest: typeof https.request;
  /** Only set when T_C1=on. */
  readonly agent?: https.Agent;

  constructor(
    private readonly config: InventoryConfig,
    deps: CloudTasksSchedulerDeps = {},
  ) {
    this.metadata = deps.metadata ?? new MetadataClient();
    this.httpsRequest = deps.httpsRequest ?? https.request;
    if (config.tC1) this.agent = new https.Agent({ keepAlive: true, maxSockets: config.tC1TasksMaxSockets });
  }

  /** T(C1): fetch the access token once at boot so the first request does not pay for it. Never throws. */
  async warm(): Promise<void> {
    if (!this.agent) return;
    try {
      await this.metadata.accessToken();
    } catch {
      // The first real call fetches it again; a failed warm-up must not stop the boot.
    }
  }

  private post(url: string, headers: Record<string, string>, body: unknown): Promise<{ status: number }> {
    if (!this.agent) return this.http.request({ method: "POST", url, headers, body });
    const target = new URL(url);
    const payload = Buffer.from(JSON.stringify(body));
    const all: Record<string, string> = {
      Accept: "application/json",
      ...headers,
      "Content-Type": "application/json",
      "Content-Length": String(payload.length),
    };
    const correlationId = getCorrelationId();
    if (correlationId) all["X-Correlation-Id"] = correlationId;
    return new Promise((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined;
      let settled = false;
      const finish = (error: Error | null, status = 0): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) {
          outgoing.destroy();
          reject(error);
        } else resolve({ status });
      };
      const arm = (kind: string, ms: number): void => {
        clearTimeout(timer);
        timer = setTimeout(() => finish(new Error(`${kind} after ${ms} ms: POST ${target.host}`)), ms);
      };
      const outgoing = this.httpsRequest(target, { method: "POST", headers: all, agent: this.agent }, (incoming) => {
        incoming.on("data", () => undefined);
        incoming.on("error", (error: Error) => finish(error));
        incoming.on("end", () => finish(null, incoming.statusCode ?? 0));
      });
      outgoing.on("error", (error: Error) => finish(error));
      outgoing.on("socket", (socket) => {
        // A kept-alive socket is already connected: only the response timeout applies.
        if (!socket.connecting) return arm("response_timeout", RESPONSE_TIMEOUT_MS);
        arm("connect_timeout", CONNECT_TIMEOUT_MS);
        socket.once("connect", () => arm("response_timeout", RESPONSE_TIMEOUT_MS));
      });
      outgoing.end(payload);
    });
  }

  async schedule(reservationId: string, expiresAt: Date, correlationId: string): Promise<void> {
    const { gcpProjectId, gcpRegion, tasksQueue, selfUrl, tasksInvokerServiceAccount } = this.config;
    const queue = `projects/${gcpProjectId}/locations/${gcpRegion}/queues/${tasksQueue}`;
    const response = await this.post(
      `https://cloudtasks.googleapis.com/v2/${queue}/tasks`,
      { Authorization: `Bearer ${await this.metadata.accessToken()}` },
      {
        task: {
          name: `${queue}/tasks/${reservationId}`,
          scheduleTime: expiresAt.toISOString(),
          httpRequest: {
            url: `${selfUrl}/internal/v1/reservations/${reservationId}/expire`,
            httpMethod: "POST",
            headers: { "X-Correlation-Id": correlationId },
            oidcToken: { serviceAccountEmail: tasksInvokerServiceAccount, audience: AUDIENCE },
          },
        },
      },
    );
    if (response.status === 409) return; // ALREADY_EXISTS: this reservation is already scheduled
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`Cloud Tasks createTask answered ${response.status}`);
    }
  }
}

/**
 * EXPIRY_SCHEDULER=local only (no Cloud Tasks emulator exists, README): a timer that calls the same
 * endpoint. The one timer outside a request the repo allows, and only on a developer's machine.
 */
export class LocalExpiryScheduler implements ExpiryScheduler {
  private readonly http = new HttpClient();
  private readonly logger = new StructuredLogger(process.env.K_SERVICE ?? process.env.SERVICE_NAME ?? "inventory");

  constructor(private readonly selfUrl: string) {}

  async schedule(reservationId: string, expiresAt: Date, correlationId: string): Promise<void> {
    const delay = Math.max(expiresAt.getTime() - Date.now(), 0);
    setTimeout(() => {
      this.http
        .request({
          method: "POST",
          url: `${this.selfUrl}/internal/v1/reservations/${reservationId}/expire`,
          headers: { "X-Correlation-Id": correlationId },
        })
        .catch((error: unknown) =>
          this.logger.write("WARNING", "expiry.local_dispatch_failed", {
            reservationId,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
    }, delay).unref();
  }
}
