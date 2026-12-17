# Findings notes (for report §7 Hallazgos y limitaciones)

- **QA DB users are `cloudsqlsuperuser` members.** `qa_reader` and `p4_injector` are created through the Cloud SQL
  Admin API (Terraform `google_sql_user`), and Cloud SQL makes such users members of `cloudsqlsuperuser`. This is a
  threat to the validity of the oracle and the injectors: they run with far broader privilege than they need, so a
  result could depend on privileges the measured system never grants. Least privilege would be `pg_read_all_stats`
  (reader) and `pg_signal_backend` (injector). Mitigation in D4: the code runs only the fixed statements in
  `quality/p4/lib/sql/`. B9 result (Dec 16 smoke window): cloudsqlsuperuser membership = yes — qa_reader and p4_injector are both members (in addition to the granted pg_read_all_stats / pg_signal_backend); bootstrap execution aforo-p4-runner-7qsp8.
- **Correlation-ID format of README §5 never reaches the logs.** The services accept only UUID v4 correlation ids
  (`packages/common` `normalizeCorrelationId`) and replace anything else, so `${CORRELATION_PREFIX}-<uuid>` would be
  lost. The run is instead encoded in the UUID itself (first 8 hex digits = `sha256("p4-<run-id>")`, next 4 = population);
  logs are filtered with `=~"^<hex8>-"` (`quality/p4/lib/common.mjs`, `lib/k6/aforo.js`, RUNBOOK "Correlation ids").
