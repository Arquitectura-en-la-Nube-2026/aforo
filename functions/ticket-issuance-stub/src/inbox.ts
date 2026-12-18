// Durable inbox on Firestore (the database the mock payment gateway already uses), plugged into
// the consumeOnce() contract of @aforo/common. The common inbox is database-agnostic: it only
// needs an InboxStore, so no change to packages/common is required.
import type { InboxStore, InboxTransaction } from "@aforo/common";

/** The slice of the Firestore API used here, so tests can fake it without GCP. */
export interface DocRef {
  id: string;
}
export interface FirestoreTx {
  get(ref: DocRef): Promise<{ exists: boolean }>;
  create(ref: DocRef, data: Record<string, unknown>): unknown;
}
export interface FirestoreLike {
  collection(name: string): { doc(id: string): DocRef };
  runTransaction<T>(work: (tx: FirestoreTx) => Promise<T>): Promise<T>;
}

/**
 * One document `<collection>/<messageId>` per processed message. The existence check and the
 * create run in one Firestore transaction, so two instances (or a redelivery after a restart)
 * cannot both apply the same messageId.
 */
export function createFirestoreInbox(
  db: FirestoreLike,
  collection: string,
  now: () => Date = () => new Date(),
): InboxStore<InboxTransaction> {
  return {
    transaction: (work) =>
      db.runTransaction((tx) =>
        work({
          async insertIfAbsent(messageId) {
            const ref = db.collection(collection).doc(messageId);
            if ((await tx.get(ref)).exists) return false;
            tx.create(ref, { receivedAt: now().toISOString() });
            return true;
          },
        }),
      ),
  };
}
