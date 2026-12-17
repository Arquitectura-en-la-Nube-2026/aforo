# P4 runner image (test-only): Node 24 + k6 0.55.0 + psql 17 + the runner libraries and their deps.
# One image for both jobs (aforo-p4-runner, aforo-p4-runner-c3). Scenario scripts are NOT baked:
# every run extracts its own bundle (git archive of quality/p4 at the run's SHA) from /mnt/p4.
# Built only in Cloud Build (quality/p4/cloudbuild.yaml, make p4-image); bases pinned by digest.
FROM grafana/k6:0.55.0@sha256:b24f418fc99a26dd57904c952c03bfaf79462be18508acc45aafa07ff68e7df2 AS k6

FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8

# psql 17 from the PostgreSQL apt repository (bookworm ships 15).
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates curl; \
    install -d /usr/share/postgresql-common/pgdg; \
    curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc; \
    echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list; \
    apt-get update; \
    apt-get install -y --no-install-recommends postgresql-client-17; \
    rm -rf /var/lib/apt/lists/*

COPY --from=k6 /usr/bin/k6 /usr/bin/k6

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY lib ./lib
COPY run.sh ./run.sh
RUN chmod 0755 /app/run.sh

ENTRYPOINT ["/app/run.sh"]
