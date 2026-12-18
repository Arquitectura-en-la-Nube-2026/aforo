# ticket-issuance-stub (C6 trial)

Trial consumer of `OrderPaid` (topic `aforo.orders.order-paid`). A stub, not a product component and not in
`docs/plan/acceptance.md`; it lives on the trial branch `quality/p4-c6-trial` and is never merged to `main`.

`POST /events/ticket-issuance-order-paid` (push subscription `ticket-issuance-order-paid`, OIDC of `aforo-pubsub-push`):

1. Body is not a valid `OrderPaid` envelope (`parsePushEnvelope` from `@aforo/common`) -> `400` (dead-letters after 5 attempts).
2. `consumeOnce` from `@aforo/common` with a Firestore `InboxStore`: one document `ticket_issuance_inbox/<messageId>`, existence check and create in one Firestore transaction (durable across instances and restarts).
3. First time: log `event=ticket_issuance_requested`, answer `204`. Repeated `messageId`: log `event=ticket_issuance_duplicate`, answer `204`.
4. Store failure -> `500` (Pub/Sub retries).

Config (Terraform-owned): `GCP_PROJECT_ID`, `INBOX_COLLECTION`. Needs `roles/datastore.user` on its runtime SA.
Cold start: not measured (trial never deployed).
