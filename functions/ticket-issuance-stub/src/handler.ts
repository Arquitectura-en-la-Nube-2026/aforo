// Route logic with its dependencies injected, so it is testable without GCP.
import {
  consumeOnce,
  parsePushEnvelope,
  type InboxStore,
  type InboxTransaction,
  type OrderPaidData,
  type StructuredLogger,
} from "@aforo/common";

export interface Reply {
  status: number;
}

export interface Deps {
  inbox: InboxStore<InboxTransaction>;
  logger: StructuredLogger;
}

/** POST /events/ticket-issuance-order-paid (push subscription on aforo.orders.order-paid). */
export async function onOrderPaid(deps: Deps, body: unknown): Promise<Reply> {
  let message;
  try {
    message = parsePushEnvelope<OrderPaidData>(body, "OrderPaid");
  } catch (error) {
    // 400, never 2xx: after 5 attempts the message lands in the DLQ and dlq-monitor alerts.
    deps.logger.write("WARNING", "Not a valid OrderPaid envelope", {
      event: "ticket_issuance_invalid",
      reason: (error as Error).message,
    });
    return { status: 400 };
  }

  const result = await consumeOnce(deps.inbox, message.messageId, async () => {
    // Nothing else to apply in the stub: the inbox row is the only state.
  });

  if (result === "duplicate") {
    deps.logger.write("INFO", "Duplicate OrderPaid ignored", {
      event: "ticket_issuance_duplicate",
      messageId: message.messageId,
      orderId: message.data.orderId,
      correlationId: message.correlationId,
    });
    return { status: 204 };
  }

  // After the commit, so a Firestore transaction retry can never log twice. A real issuer would
  // write its tickets inside the transaction above.
  deps.logger.write("INFO", "Ticket issuance requested", {
    event: "ticket_issuance_requested",
    messageId: message.messageId,
    orderId: message.data.orderId,
    paymentId: message.data.paymentId,
    quantity: message.data.quantity,
    paidAt: message.data.paidAt,
    correlationId: message.correlationId,
  });
  return { status: 204 };
}
