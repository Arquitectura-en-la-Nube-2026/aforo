import { http, type Request, type Response } from "@google-cloud/functions-framework";
import { Firestore } from "@google-cloud/firestore";
import { normalizeCorrelationId, StructuredLogger } from "@aforo/common";
import { onReservationExpired, type Deps } from "./handler.ts";
import { createFirestoreInbox, type FirestoreLike } from "./inbox.ts";

const logger = new StructuredLogger("expiry-audit-stub");
let deps: Deps | undefined;

// Lazy: the Firestore client is created on the first push and reused by warm invocations.
const getDeps = (): Deps => {
  if (!deps) {
    const projectId = process.env.GCP_PROJECT_ID?.trim();
    if (!projectId) throw new Error("GCP_PROJECT_ID must be set");
    const collection = process.env.INBOX_COLLECTION?.trim() || "expiry_audit_inbox";
    const db = new Firestore({ projectId }) as unknown as FirestoreLike;
    deps = { logger, inbox: createFirestoreInbox(db, collection) };
  }
  return deps;
};

// Authenticated push: the function is private (no allUsers); Cloud Run only admits the OIDC token
// of aforo-pubsub-push (invokers in Terraform). All work finishes before the response.
http("expiryAuditStub", async (req: Request, res: Response) => {
  const correlationId = normalizeCorrelationId(req.header("x-correlation-id"));
  let status: number;
  try {
    if (req.method !== "POST") status = 405;
    else if (req.path === "/events/expiry-audit-reservation-expired") status = (await onReservationExpired(getDeps(), req.body)).status;
    else status = 404;
  } catch (error) {
    // Firestore unavailable or a bug: non-2xx so Pub/Sub retries.
    logger.write("ERROR", "Unexpected error", { event: "expiry_audit_error", error: (error as Error).message, correlationId });
    status = 500;
  }
  res.status(status).end();
});
