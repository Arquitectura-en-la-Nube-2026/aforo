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
	@grep -hE '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'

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
