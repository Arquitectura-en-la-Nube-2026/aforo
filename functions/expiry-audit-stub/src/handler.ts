// Route logic with its dependencies injected, so it is testable without GCP.
import {
  consumeOnce,
  parsePushEnvelope,
  type InboxStore,
  type InboxTransaction,
  type ReservationExpiredData,
  type StructuredLogger,
} from "@aforo/common";

export interface Reply {
  status: number;
}

export interface Deps {
  inbox: InboxStore<InboxTransaction>;
  logger: StructuredLogger;
}

/** POST /events/expiry-audit-reservation-expired (push subscription on aforo.inventory.reservation-expired). */
export async function onReservationExpired(deps: Deps, body: unknown): Promise<Reply> {
  let message;
  try {
    message = parsePushEnvelope<ReservationExpiredData>(body, "ReservationExpired");
  } catch (error) {
    // 400, never 2xx: after 5 attempts the message lands in the DLQ and dlq-monitor alerts.
    deps.logger.write("WARNING", "Not a valid ReservationExpired envelope", {
      event: "expiry_audit_invalid",
      reason: (error as Error).message,
    });
    return { status: 400 };
  }

  const result = await consumeOnce(deps.inbox, message.messageId, async () => {
    // Nothing else to apply in the stub: the inbox row is the only state.
  });

  if (result === "duplicate") {
    deps.logger.write("INFO", "Duplicate ReservationExpired ignored", {
      event: "expiry_audit_duplicate",
      messageId: message.messageId,
      reservationId: message.data.reservationId,
      correlationId: message.correlationId,
    });
    return { status: 204 };
  }

  // After the commit, so a Firestore transaction retry can never log twice. A real auditor would
  // write its audit row inside the transaction above.
  deps.logger.write("INFO", "Expiry audited", {
    event: "expiry_audited",
    messageId: message.messageId,
    reservationId: message.data.reservationId,
    quantity: message.data.quantity,
    expiredAt: message.data.expiredAt,
    correlationId: message.correlationId,
  });
  return { status: 204 };
}
