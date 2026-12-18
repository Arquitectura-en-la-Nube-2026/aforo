export type ExpirySchedulerKind = "cloud-tasks" | "local";

export interface InventoryConfig {
  port: number;
  logLevel: "debug" | "info" | "warn" | "error";
  databaseUrl: string;
  /** ADR-0005: 2 per instance in the cloud, 1 when running locally against dev. */
  dbPoolMax: number;
  gcpProjectId: string;
  gcpRegion: string;
  topicReservationExpired: string;
  expiryScheduler: ExpirySchedulerKind;
  tasksQueue: string;
  /** This service's own URL: the expiry task calls SELF_URL/internal/v1/reservations/{id}/expire. */
  selfUrl: string;
  tasksInvokerServiceAccount: string;
  /** Tactic T(C1), default off: keep-alive agent and a warmed token for the Cloud Tasks call. */
  tC1: boolean;
  /** Socket cap of the T(C1) keep-alive agent. */
  tC1TasksMaxSockets: number;
  /** Tactic T1' (DEF-06), default off: roll the reserve transaction back when X-Request-Deadline cannot be met. */
  deadlineRollback: boolean;
  /** Minimum remaining budget (ms) right before COMMIT; below it the transaction rolls back. */
  deadlineRollbackMarginMs: number;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

export function loadInventoryConfig(env = process.env): InventoryConfig {
  const port = Number(env.PORT ?? 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be a valid TCP port");
  const dbPoolMax = Number(env.DB_POOL_MAX ?? 2);
  if (!Number.isInteger(dbPoolMax) || dbPoolMax < 1) throw new Error("DB_POOL_MAX must be a positive integer");

  const logLevel = (env.LOG_LEVEL?.trim() || "info") as InventoryConfig["logLevel"];
  if (!["debug", "info", "warn", "error"].includes(logLevel))
    throw new Error("LOG_LEVEL must be debug, info, warn or error");

  const expiryScheduler = (env.EXPIRY_SCHEDULER?.trim() || "cloud-tasks") as ExpirySchedulerKind;
  if (expiryScheduler !== "cloud-tasks" && expiryScheduler !== "local") {
    throw new Error("EXPIRY_SCHEDULER must be cloud-tasks or local");
  }
  const tC1Raw = env.T_C1?.trim() || "off";
  if (tC1Raw !== "on" && tC1Raw !== "off") throw new Error("T_C1 must be on or off");
  const tC1TasksMaxSockets = Number(env.T_C1_TASKS_MAX_SOCKETS ?? 16);
  if (!Number.isInteger(tC1TasksMaxSockets) || tC1TasksMaxSockets < 1)
    throw new Error("T_C1_TASKS_MAX_SOCKETS must be a positive integer");
  const rollbackRaw = (env.DEADLINE_ROLLBACK?.trim() || "off").toLowerCase();
  if (rollbackRaw !== "on" && rollbackRaw !== "off") throw new Error("DEADLINE_ROLLBACK must be on or off");
  const deadlineRollbackMarginMs = Number(env.DEADLINE_ROLLBACK_MARGIN_MS?.trim() || 200);
  if (!Number.isInteger(deadlineRollbackMarginMs) || deadlineRollbackMarginMs < 0)
    throw new Error("DEADLINE_ROLLBACK_MARGIN_MS must be a non-negative integer");
  const cloud = expiryScheduler === "cloud-tasks";

  return {
    port,
    logLevel,
    databaseUrl: required(env, "DATABASE_URL"),
    dbPoolMax,
    gcpProjectId: required(env, "GCP_PROJECT_ID"),
    gcpRegion: env.GCP_REGION?.trim() || "southamerica-east1",
    topicReservationExpired: env.TOPIC_RESERVATION_EXPIRED?.trim() || "aforo.inventory.reservation-expired",
    expiryScheduler,
    tasksQueue: env.TASKS_QUEUE?.trim() || "reservation-expiry",
    selfUrl: (cloud ? required(env, "SELF_URL") : env.SELF_URL?.trim() || `http://127.0.0.1:${port}`).replace(
      /\/+$/,
      "",
    ),
    tasksInvokerServiceAccount: cloud ? required(env, "TASKS_INVOKER_SERVICE_ACCOUNT") : "",
    tC1: tC1Raw === "on",
    tC1TasksMaxSockets,
    deadlineRollback: rollbackRaw === "on",
    deadlineRollbackMarginMs,
  };
}
