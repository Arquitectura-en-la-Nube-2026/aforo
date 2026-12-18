# Aforo — entry points for the whole team.
# Targets marked TODO are placeholders owned by the Platform front (see docs/runbooks/).

SHELL := /bin/bash
PROJECT ?= aforo-teamf
REGION  ?= southamerica-east1
SERVICES := gateway catalog queue orders inventory
CONTRACTS := $(SERVICES) mock-payment-gateway prewarmer
PRISM_PORT ?= 4010

.DEFAULT_GOAL := help

.PHONY: help
help: ## List targets
	@grep -hE '^[a-zA-Z0-9_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'

## ---- Contracts ----------------------------------------------------------

.PHONY: mock
mock: ## Prism mock of a contract: make mock SERVICE=inventory
	@test -n "$(SERVICE)" || (echo "usage: make mock SERVICE=<$(CONTRACTS)>" && exit 1)
	npx --yes @stoplight/prism-cli@5.16.0 mock -p $(PRISM_PORT) contracts/openapi/$(SERVICE).yaml

.PHONY: lint-contracts
lint-contracts: ## Lint every OpenAPI file
	npx --yes @redocly/cli@1 lint $(foreach s,$(CONTRACTS),contracts/openapi/$(s).yaml)

## ---- Environment (Platform front) ---------------------------------------
# Runtime switches live in Terraform (ADR-0004). Every target reads the current values back from
# state and passes all of them, changing only its own, so no apply flips a switch by accident.
# Never run `terraform apply` by hand.

TF_DIR := infra/envs/dev
TF     := terraform -chdir=$(TF_DIR)
TF_APPLY_FLAGS ?=
TF_PLAN_FLAGS ?=

# Current value of switch $(1) from state, or default $(2) when the output doesn't exist yet.
tf_switch = $(or $(shell $(TF) output -raw switch_$(1) 2>/dev/null),$(2))
CUR_ENV_ON = $(call tf_switch,env_on,false)
CUR_REDIS  = $(call tf_switch,redis_enabled,false)
CUR_FAULT  = $(call tf_switch,mock_fault_mode,none)
# P4 tactic flags (infra/envs/dev/p4.tf): a JSON object, so it is passed as a variable referenced
# directly and single-quoted, never as a $(call) argument (its commas would split the arguments).
# Every apply keeps the current flags; only make p4-flag (quality/p4) overrides P4_FLAGS.
CUR_P4_FLAGS = $(call tf_switch,p4_flags_json,{})
P4_FLAGS ?= $(CUR_P4_FLAGS)
# T(C1) (infra/envs/dev/variables.tf): kept across applies like the other switches; override with T_C1=true|false.
CUR_T_C1 = $(call tf_switch,t_c1,false)
T_C1 ?= $(CUR_T_C1)

# $(1) env_on · $(2) redis_enabled · $(3) mock_fault_mode · P4_FLAGS
tf_apply = $(TF) apply -input=false $(TF_APPLY_FLAGS) -var env_on=$(1) -var redis_enabled=$(2) -var mock_fault_mode=$(3) -var 'p4_flags_json=$(P4_FLAGS)' -var t_c1=$(T_C1)

.PHONY: tf-init tf-state
tf-init:
	@$(TF) init -input=false >/dev/null

# Fails if the state can't be read, so switches never fall back to defaults by mistake.
tf-state: tf-init
	@$(TF) output -json >/dev/null

.PHONY: status
status: tf-state ## Show the runtime switches (env_on, redis_enabled, mock_fault_mode, p4_flags_json, t_c1)
	@echo "env_on=$(CUR_ENV_ON) redis_enabled=$(CUR_REDIS) mock_fault_mode=$(CUR_FAULT) p4_flags_json='$(CUR_P4_FLAGS)' t_c1=$(CUR_T_C1)"

.PHONY: plan
plan: tf-state ## terraform plan for dev with the current switches
	$(TF) plan -input=false $(TF_PLAN_FLAGS) -var env_on=$(CUR_ENV_ON) -var redis_enabled=$(CUR_REDIS) -var mock_fault_mode=$(CUR_FAULT) -var 'p4_flags_json=$(P4_FLAGS)' -var t_c1=$(T_C1)

.PHONY: apply
apply: tf-state ## Apply infra changes, keeping the current switches
	$(call tf_apply,$(CUR_ENV_ON),$(CUR_REDIS),$(CUR_FAULT))

.PHONY: up
up: tf-state ## Turn dev on (Cloud SQL, housekeeping jobs) and run the seed. Keeps Redis as it is
	$(call tf_apply,true,$(CUR_REDIS),$(CUR_FAULT))
	$(MAKE) seed

.PHONY: down
down: tf-state ## Turn everything off (Cloud SQL, Memorystore, fault reset). Announce it first!
	$(call tf_apply,false,false,none)

.PHONY: redis-up
redis-up: tf-state ## Create Memorystore for live tests/demos (~10 min), then re-run the seed (ADR-0001)
	$(call tf_apply,true,true,$(CUR_FAULT))
	$(MAKE) seed

.PHONY: redis-down
redis-down: tf-state ## Destroy Memorystore; the rest stays as it is
	$(call tf_apply,$(CUR_ENV_ON),false,$(CUR_FAULT))

.PHONY: seed
seed: ## Run the idempotent catalog seed against dev (Cloud Run job aforo-catalog-seed)
	@IMAGE=$$(gcloud run jobs describe aforo-catalog-seed --project $(PROJECT) --region $(REGION) \
	  --format='value(spec.template.spec.template.spec.containers[0].image)' 2>/dev/null); \
	if [ -z "$$IMAGE" ] || [[ "$$IMAGE" == *cloudrun/container* ]]; then \
	  echo "WARNING: catalog is not deployed yet (aforo-catalog-seed has no catalog image); skipping. Run make deploy SERVICE=catalog, then make seed"; \
	else \
	  for i in 1 2 3; do \
	    gcloud run jobs execute aforo-catalog-seed --project $(PROJECT) --region $(REGION) --wait && exit 0; \
	    echo "Seed attempt $$i failed (Cloud SQL may still be starting); retrying in 30 s"; \
	    sleep 30; \
	  done; \
	  echo "ERROR: seed failed 3 times"; exit 1; \
	fi

FUNCTIONS := dlq-monitor prewarmer mock-payment-gateway

.PHONY: deploy
deploy: ## Deploy one unit from main through CI (immutable artifact, blue/green): make deploy SERVICE=gateway
	@case "$(SERVICE)" in \
	  gateway|catalog|queue|orders|inventory) WF=service-$(SERVICE).yml ;; \
	  web) WF=web.yml ;; \
	  dlq-monitor|prewarmer|mock-payment-gateway) WF=function-$(SERVICE).yml ;; \
	  *) echo "usage: make deploy SERVICE=<$(SERVICES) web $(FUNCTIONS)>"; exit 1 ;; \
	esac; \
	gh workflow run "$$WF" --ref main && sleep 5 && \
	RUN=$$(gh run list --workflow "$$WF" --event workflow_dispatch --limit 1 --json databaseId -q '.[0].databaseId') && \
	echo "Deploying $(SERVICE) from main: $$(gh run view $$RUN --json url -q .url)" && \
	gh run watch "$$RUN" --exit-status

# deploy-all: every unit from main through its CI workflow (D-19 path per unit), fully serial in
# dependency order: inventory, orders -> catalog, queue -> gateway, web -> the three functions.
# Before each dispatch the highest existing run id of that workflow is recorded; the run watched is
# the lowest id above it (no local clock, not "the latest run"), so a concurrent run is never
# watched by mistake. Also before each dispatch, the revision serving 100 % of the unit's Cloud Run
# service is recorded. Fails fast on the first failed workflow: every unit of this invocation whose
# traffic moved (the ones already shifted and the failing one) is sent back to its recorded
# revision with update-traffic (the RUNBOOK C5 rollback), a summary is printed and the target exits
# non-zero. Functions are gen2 Cloud Run functions, i.e. Cloud Run services named aforo-<name>, so
# they roll back the same way. Prints the total lead time on success.
DEPLOY_ORDER := service-inventory service-orders service-catalog service-queue service-gateway web \
                function-prewarmer function-dlq-monitor function-mock-payment-gateway

.PHONY: deploy-all
deploy-all: tf-state ## Deploy all 9 units from main, serially in dependency order; rolls traffic back on failure. Needs make up
	@[ "$(CUR_ENV_ON)" = true ] || { echo "deploy-all: dev is off (env_on=$(CUR_ENV_ON)); run make up first (migrations and smoke tests need Cloud SQL)"; exit 1; }
	@set -euo pipefail; T0=$$(date +%s); DONE=""; \
	command -v jq >/dev/null || { echo "deploy-all: jq is required"; exit 1; }; \
	svcof() { local n=$${1#service-}; echo "aforo-$${n#function-}"; }; \
	serving() { \
	  gcloud run services describe "$$1" --region "$(REGION)" --project "$(PROJECT)" --format=json \
	    | jq -r '[.status.traffic[]? | select(.percent == 100) | .revisionName] | first // empty'; \
	}; \
	dispatch() { \
	  local wf=$$1 last id="" i; \
	  last=$$(gh run list --workflow "$$wf.yml" --event workflow_dispatch --branch main --limit 20 \
	    --json databaseId -q '[.[].databaseId] | max // 0'); \
	  gh workflow run "$$wf.yml" --ref main >/dev/null; \
	  for i in $$(seq 1 30); do \
	    id=$$(gh run list --workflow "$$wf.yml" --event workflow_dispatch --branch main --limit 10 \
	      --json databaseId -q "[.[].databaseId | select(. > $${last:-0})] | min // empty"); \
	    [ -n "$$id" ] && break; sleep 2; \
	  done; \
	  [ -n "$$id" ] || { echo "deploy-all: no run of $$wf appeared after the dispatch" >&2; return 1; }; \
	  echo "deploy-all: $$wf -> $$(gh run view "$$id" --json url -q .url)" >&2; echo "$$id"; \
	}; \
	rollback() { \
	  local entry svc prev cur summary=""; \
	  echo "deploy-all: FAILED $$1; rolling back the traffic of the units of this invocation"; \
	  for entry in $$DONE; do \
	    svc=$${entry%%=*}; prev=$${entry#*=}; \
	    cur=$$(serving "$$svc" || echo "?"); \
	    if [ -z "$$prev" ]; then summary="$$summary  $$svc: NOT rolled back (no revision served 100 % before; now $${cur:-none})\n"; \
	    elif [ "$$cur" = "$$prev" ]; then summary="$$summary  $$svc: unchanged ($$prev)\n"; \
	    elif gcloud run services update-traffic "$$svc" --region "$(REGION)" --project "$(PROJECT)" \
	        --to-revisions "$$prev=100" --quiet >/dev/null; then summary="$$summary  $$svc: rolled back $${cur:-none} -> $$prev\n"; \
	    else summary="$$summary  $$svc: ROLLBACK FAILED, still $${cur:-none}; run: gcloud run services update-traffic $$svc --region $(REGION) --to-revisions $$prev=100\n"; fi; \
	  done; \
	  printf "deploy-all: rollback summary\n%b" "$$summary"; \
	}; \
	for wf in $(DEPLOY_ORDER); do \
	  svc=$$(svcof "$$wf"); id=""; \
	  prev=$$(serving "$$svc") || { echo "deploy-all: cannot read the traffic of $$svc; $$wf not dispatched"; [ -z "$$DONE" ] || rollback "$$wf (pre-check)"; exit 1; }; \
	  DONE="$$DONE $$svc=$$prev"; \
	  if id=$$(dispatch "$$wf") && gh run watch "$$id" --exit-status >/dev/null; then \
	    echo "deploy-all: OK $$wf ($$svc, previous revision $${prev:-none})"; \
	  else rollback "$$wf$${id:+ (run $$id)}"; exit 1; fi; \
	done; \
	T1=$$(date +%s); echo "deploy-all: 9 units deployed from main in $$(( (T1-T0)/60 )) min $$(( (T1-T0)%60 )) s (1 command)"

.PHONY: fault
fault: tf-state ## Fault injection on the mock payment gateway (Terraform switch, ~1 min): make fault MODE=<none|error|timeout>
	@case "$(MODE)" in none|error|timeout) ;; *) echo "usage: make fault MODE=<none|error|timeout>"; exit 1;; esac
	$(call tf_apply,$(CUR_ENV_ON),$(CUR_REDIS),$(MODE))

.PHONY: poison
poison: ## Publish an invalid message to demo DLQ + dlq-monitor alert (E-05): make poison TOPIC=aforo.catalog.event-published
	@test -n "$(TOPIC)" || (echo "usage: make poison TOPIC=<topic>" && exit 1)
	@CID=$$(uuidgen | tr 'A-Z' 'a-z'); \
	gcloud pubsub topics publish "$(TOPIC)" --project "$(PROJECT)" --message 'not-an-envelope' \
	  --attribute "type=Poison,correlationId=$$CID" >/dev/null && \
	echo "Published poison message, correlationId=$$CID. It dead-letters after 5 attempts (~2-3 min); then search Cloud Logging for jsonPayload.correlationId=\"$$CID\"."

## ---- Quality P3 (test-only targets; see quality/p3/RUNBOOK.md) ----------
# Test-only: these targets build nothing and change no product code. p3-up turns on the already
# deployed dev environment and seeds QA namespaces (owner only: the team has roles/viewer);
# p3-seed / p3-check / p3-down are its steps. Guards run before any terraform or gcloud call.

comma := ,
P3_RUN_LIST = $(subst $(comma), ,$(RUN))
P3_NS_RE := ^(official|official-spare|rehearsal|dev-[a-z-]+)$$

# Make-level guard: aborts while expanding, so even `make -n` stops here without RUN.
p3_need_run = $(if $(strip $(RUN)),,$(error p3: RUN is required, e.g. make p3-up RUN=rehearsal or RUN=dev-<member>[,<ns>...] (official, official-spare, rehearsal, dev-<member>)))

.PHONY: p3-guard
p3-guard:
	$(p3_need_run)
	@for ns in $(P3_RUN_LIST); do [[ "$$ns" =~ $(P3_NS_RE) ]] || { echo "p3: invalid namespace '$$ns'"; exit 1; }; done
	@git fetch -q origin main && git diff --quiet origin/main -- infra/ || { echo "p3-up: apply must come from main's infra/ (git diff origin/main -- infra/ is not empty)"; exit 1; }

.PHONY: p3-up
p3-up: p3-guard tf-state ## Owner: dev on + Redis + product seed + QA seed + p3-check: make p3-up RUN=<ns>[,<ns>...]
	@CUR=$$($(TF) output -raw switch_mock_fault_mode 2>/dev/null || echo none); \
	  [ "$$CUR" = none ] || { echo "p3-up: mock_fault_mode=$$CUR; run make fault MODE=none first"; exit 1; }
	$(call tf_apply,true,true,none)
	$(MAKE) seed
	$(MAKE) p3-seed RUN=$(RUN)
	$(MAKE) p3-check RUN=$(firstword $(P3_RUN_LIST))

.PHONY: p3-seed
p3-seed: ## Owner: seed QA namespaces via the catalog seed job: make p3-seed RUN=a,b,c [FORCE=1]
	$(p3_need_run)
	node quality/p3/seed/qa-seed.mjs --ns $(RUN)$(if $(FORCE), --force)

.PHONY: p3-check
p3-check: ## Anyone (viewer-safe): entry check + warm-up of a namespace: make p3-check RUN=<ns>
	$(p3_need_run)
	node quality/p3/tools/p3-check.mjs --ns $(firstword $(P3_RUN_LIST))

.PHONY: p3-down
p3-down: ## Owner: turn dev off after P3 (make down). Announce it first: make p3-down CONFIRM=yes
	$(if $(filter yes,$(CONFIRM)),,$(error p3-down turns dev off for everyone: announce it first, then run make p3-down CONFIRM=yes))
	@echo "p3-down: announce it first (it affects everyone). Turning dev off with make down."
	$(MAKE) down

## ---- Quality P4 (test-only targets; see quality/p4/RUNBOOK.md) ----------
# Test-only: these targets change no product code and declare no GCP resource. Every resource they
# use (jobs aforo-p4-runner[-c3], bucket, SA, QA SQL users, p4_flags_json) is Terraform on main
# (infra/envs/dev/p4.tf). They wrap existing entry points (tf_apply, make seed/down/apply) and run
# the jobs/tools. Owner only (Julián is the only GCP operator). Guards run before any gcloud call.

P4_CLEAN     = git status --porcelain -- quality/p4 ':!quality/p4/evidence' ':!quality/p4/.run'
P4_REPO      = $(REGION)-docker.pkg.dev/$(PROJECT)/aforo/p4-runner
P4_BUCKET    = $(PROJECT)-p4-evidence
P4_JOBS      = aforo-p4-runner aforo-p4-runner-c3
P4_TF_LOCK   = gs://aforo-teamf-tfstate/envs/dev/default.tflock
P4_RUN_ID    = $(shell echo '$(SCENARIO)-$(VARIANT)-$(PHASE)-r$(REP)' | tr 'A-Z' 'a-z')

.PHONY: p4-guard-clean p4-guard-pushed p4-guard-lock p4-guard-flags
p4-guard-clean:
	@test -z "$$($(P4_CLEAN))" || { echo "p4: quality/p4 has uncommitted changes (outside evidence/ and .run/); commit and push first:"; $(P4_CLEAN); exit 1; }
p4-guard-pushed:
	@git fetch -q origin && test -n "$$(git branch -r --contains HEAD)" || { echo "p4: HEAD $$(git rev-parse --short=12 HEAD) is not pushed to origin; git push first"; exit 1; }
p4-guard-lock:
	@! gcloud storage ls $(P4_TF_LOCK) >/dev/null 2>&1 || { echo "p4: Terraform state is locked ($(P4_TF_LOCK)): an apply is running; wait for it"; exit 1; }
# The p4_flags_json support of tf_apply reaches quality/p4 only through main (PR julian/p4-runner).
p4-guard-flags:
	@grep -q "p4_flags_json=\$$(P4_FLAGS)" Makefile || { echo "p4: this Makefile's tf_apply does not pass p4_flags_json yet; git fetch origin && git merge origin/main (after the runner PR merges)"; exit 1; }

.PHONY: p4-up
p4-up: p4-guard-flags tf-state ## Owner: dev on + Redis (always) + product seed + p4-check new window (~10 min for Memorystore)
	@git fetch -q origin main && git diff --quiet origin/main -- infra/ || { echo "p4-up: infra/ differs from origin/main; git merge origin/main into quality/p4 first"; exit 1; }
	@CUR=$$($(TF) output -raw switch_mock_fault_mode 2>/dev/null || echo none); \
	  [ "$$CUR" = none ] || { echo "p4-up: mock_fault_mode=$$CUR; run make fault MODE=none first"; exit 1; }
	@echo "p4-up: applying env_on=true redis_enabled=true fault=none p4_flags='$(P4_FLAGS)' (creates/updates the P4 jobs, bucket and SQL users; Memorystore takes ~10 min)"
	$(call tf_apply,true,true,none)
	$(MAKE) seed
	$(MAKE) p4-check NEW_WINDOW=1

.PHONY: p4-down
p4-down: ## Owner: turn dev off after a P4 window and verify it: make p4-down CONFIRM=yes
	$(if $(filter yes,$(CONFIRM)),,$(error p4-down turns dev off for everyone: announce it first, then run make p4-down CONFIRM=yes))
	$(MAKE) down
	@ACT=$$(gcloud sql instances describe aforo-pg --project $(PROJECT) --format='value(settings.activationPolicy)'); \
	  REDIS=$$(gcloud redis instances list --project $(PROJECT) --region $(REGION) --format='value(name)'); \
	  echo "p4-down: Cloud SQL activationPolicy=$$ACT; Memorystore instances: $${REDIS:-none}"; \
	  [ "$$ACT" = NEVER ] && [ -z "$$REDIS" ] || { echo "p4-down: NOT fully off"; exit 1; }

.PHONY: p4-check
p4-check: tf-state ## Owner: served digests/config -> quality/p4/.run/env.json; fails on drift in the window [ACCEPT_NEW_DIGESTS=1]
	ACCEPT_NEW_DIGESTS=$(ACCEPT_NEW_DIGESTS) node quality/p4/lib/p4-check.mjs $(if $(NEW_WINDOW),--new-window)

.PHONY: p4-run
p4-run: ## Owner: one measured run: make p4-run SCENARIO=c1 VARIANT=P PHASE=base REP=1 [TASKS=n]
	$(if $(and $(SCENARIO),$(VARIANT),$(PHASE),$(REP)),,$(error usage: make p4-run SCENARIO=<smoke|c1..c5> VARIANT=<v> PHASE=<phase> REP=<k> [TASKS=n]))
	@$(MAKE) --no-print-directory p4-guard-clean p4-guard-pushed
	@node quality/p4/lib/thresholds-guard.mjs
	@test ! -e quality/p4/evidence/$(P4_RUN_ID) || { echo "p4-run: quality/p4/evidence/$(P4_RUN_ID) already exists (one run id = one run)"; exit 1; }
	@$(MAKE) --no-print-directory p4-guard-lock
	@$(MAKE) --no-print-directory p4-check
	node quality/p4/lib/p4-run.mjs --scenario $(SCENARIO) --variant $(VARIANT) --phase $(PHASE) --rep $(REP)$(if $(TASKS), --tasks $(TASKS))

.PHONY: p4-commit-evidence
p4-commit-evidence: ## Owner: commit + push new evidence folders (never during a run)
	@git add quality/p4/evidence && \
	  RUNS=$$(git diff --cached --name-only -- quality/p4/evidence | awk -F/ 'NF>4{print $$4}' | sort -u); \
	  test -n "$$RUNS" || { echo "p4-commit-evidence: nothing new"; exit 0; }; \
	  FIRST=$$(echo "$$RUNS" | head -1); LAST=$$(echo "$$RUNS" | tail -1); \
	  git commit -q -m "test(quality): P4 evidence $$FIRST..$$LAST" -- quality/p4/evidence && git push -q && \
	  echo "p4-commit-evidence: committed and pushed $$FIRST..$$LAST"

.PHONY: p4-mark
p4-mark: ## Owner: operator mark of the current run: make p4-mark EVENT=fault_start|fault_end|shift_start|revision_100|deploy_start [T=<UTC ISO>]
	$(if $(EVENT),,$(error usage: make p4-mark EVENT=<fault_start|fault_end|shift_start|revision_100|deploy_start|...> [T=<UTC ISO, e.g. a gh step timestamp>]))
	@RUN=$$(cat quality/p4/.run/current 2>/dev/null) && test -n "$$RUN" || { echo "p4-mark: no current run (quality/p4/.run/current)"; exit 1; }; \
	  T="$(T)"; if [ -z "$$T" ]; then T=$$(date -u +%Y-%m-%dT%H:%M:%S.000Z); else echo "$$T" | grep -Eq '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$$' || { echo "p4-mark: T must be UTC ISO ending in Z"; exit 1; }; fi; \
	  gcloud logging write p4-marks "{\"run_id\":\"$$RUN\",\"event\":\"$(EVENT)\",\"t\":\"$$T\"}" --payload-type=json --project $(PROJECT) && \
	  echo "p4-mark: $$RUN $(EVENT) $$T"

.PHONY: p4-image
p4-image: ## Owner: build the runner image in Cloud Build (or reuse it) and set both jobs by digest (after p4-up)
	@$(MAKE) --no-print-directory p4-guard-clean p4-guard-pushed
	@set -euo pipefail; TAG=$$(git rev-parse --short=12 HEAD); \
	  if gcloud artifacts docker images describe $(P4_REPO):$$TAG --project $(PROJECT) >/dev/null 2>&1; then \
	    echo "p4-image: $(P4_REPO):$$TAG already exists (immutable tags): reusing it"; \
	  else \
	    gcloud builds submit quality/p4 --project $(PROJECT) --region $(REGION) --config quality/p4/cloudbuild.yaml \
	      --service-account projects/$(PROJECT)/serviceAccounts/aforo-functions-build@$(PROJECT).iam.gserviceaccount.com \
	      --gcs-source-staging-dir gs://$(P4_BUCKET)/_build-src --substitutions _TAG=$$TAG; \
	  fi; \
	  DIGEST=$$(gcloud artifacts docker images describe $(P4_REPO):$$TAG --project $(PROJECT) --format='value(image_summary.digest)'); \
	  test -n "$$DIGEST" || { echo "p4-image: no digest for $(P4_REPO):$$TAG"; exit 1; }; \
	  for J in $(P4_JOBS); do gcloud run jobs update $$J --project $(PROJECT) --region $(REGION) --image $(P4_REPO)@$$DIGEST --quiet >/dev/null; echo "p4-image: $$J -> $(P4_REPO)@$$DIGEST"; done; \
	  mkdir -p quality/p4/.run && echo "$(P4_REPO)@$$DIGEST $$TAG" > quality/p4/.run/image.txt
	$(MAKE) p4-check ACCEPT_NEW_DIGESTS=1

.PHONY: p4-bootstrap
p4-bootstrap: ## Owner: one-off SQL grants + privilege check, in the job (the only step that reads the owner secrets)
	gcloud run jobs execute aforo-p4-runner --project $(PROJECT) --region $(REGION) --wait --args=--bootstrap
	@echo "p4-bootstrap: report in gs://$(P4_BUCKET)/_bootstrap/ and in the job's logs (p4-bootstrap: ...)"

.PHONY: p4-flag
p4-flag: p4-guard-flags tf-state ## Owner: toggle a tactic flag (new revision of the listed services): make p4-flag SERVICE=orders NAME=P4_REV VALUE=x
	$(if $(and $(SERVICE),$(NAME)),,$(error usage: make p4-flag SERVICE=<orders|inventory|gateway|queue>[,<svc>] NAME=<ENV_NAME> VALUE=<value|empty to remove>))
	@NEW=$$(node -e 'const [cur,svcs,name,value]=process.argv.slice(1); const f=JSON.parse(cur||"{}"); \
	  for (const s of svcs.split(",")) { if (!["orders","inventory","gateway","queue"].includes(s)) { console.error("p4-flag: unknown service "+s); process.exit(1); } \
	  f[s]=f[s]||{}; if (value==="") delete f[s][name]; else f[s][name]=value; if (!Object.keys(f[s]).length) delete f[s]; } \
	  process.stdout.write(JSON.stringify(f));' '$(CUR_P4_FLAGS)' '$(SERVICE)' '$(NAME)' '$(VALUE)') && \
	  echo "p4-flag: p4_flags_json $(CUR_P4_FLAGS) -> $$NEW" && \
	  $(MAKE) apply P4_FLAGS="$$NEW"
	$(MAKE) p4-check ACCEPT_NEW_DIGESTS=1
