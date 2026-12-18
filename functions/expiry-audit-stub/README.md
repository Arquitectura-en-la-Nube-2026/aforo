# expiry-audit-stub (C6 re-verification, phase B)

Trial consumer of `ReservationExpired` (topic `aforo.inventory.reservation-expired`). A stub, not a product component and not in
`docs/plan/acceptance.md`; it lives on the trial branch `quality/p4-c6-trial` and is never merged to `main`. Same shape as `ticket-issuance-stub`; wired by one `push-consumer` Terraform block.

`POST /events/expiry-audit-reservation-expired` (push subscription `expiry-audit-reservation-expired`, OIDC of `aforo-pubsub-push`):

1. Body is not a valid `ReservationExpired` envelope (`parsePushEnvelope` from `@aforo/common`) -> `400` (dead-letters after 5 attempts).
2. `consumeOnce` from `@aforo/common` with a Firestore `InboxStore`: one document `expiry_audit_inbox/<messageId>`, existence check and create in one Firestore transaction (durable across instances and restarts).
3. First time: log `event=expiry_audited`, answer `204`. Repeated `messageId`: log `event=expiry_audit_duplicate`, answer `204`.
4. Store failure -> `500` (Pub/Sub retries).

Config (Terraform-owned): `GCP_PROJECT_ID`, `INBOX_COLLECTION`. Needs `roles/datastore.user` on its runtime SA.
Cold start: not measured (trial never deployed).
