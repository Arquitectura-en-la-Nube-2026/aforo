# Delivery 4 quality runs (quality/p4/README.md): load generator + oracle as Cloud Run jobs, the
# evidence bucket, two QA SQL users, and the p4 tactic flags. Test-only resources; an idle job and
# an empty bucket cost ~0, so there is no on/off switch. Terraform owns the config, `make p4-image`
# (on quality/p4) owns the image (ADR-0004).

# ---- Tactic flags ---------------------------------------------------------------
# JSON object keyed by service: {"orders":{"P4_REV":"..."},"inventory":{"DEADLINE_PROPAGATION":"on"}}.
# Merged into the env of orders, inventory, gateway and queue (services.tf). The Makefile reads it
# back (output switch_p4_flags_json) and passes it on every apply, so no target resets it.

variable "p4_flags_json" {
  description = "P4 tactic flags: JSON object service => { ENV_NAME = value }. Changed only through make p4-flag."
  type        = string
  default     = "{}"

  validation {
    condition     = can(tomap(jsondecode(var.p4_flags_json)))
    error_message = "p4_flags_json must be a JSON object keyed by service."
  }
}

locals {
  p4_flags = {
    for svc, kv in jsondecode(var.p4_flags_json) :
    svc => { for k, v in kv : k => tostring(v) }
  }
}

output "switch_p4_flags_json" {
  value = var.p4_flags_json
}

# ---- Evidence bucket --------------------------------------------------------------
# Mounted at /mnt/p4 in both jobs; also the Cloud Build staging dir of the runner image.

resource "google_storage_bucket" "p4_evidence" {
  name                        = "${var.project_id}-p4-evidence"
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = true

  lifecycle_rule {
    condition {
      age = 30
    }
    action {
      type = "Delete"
    }
  }
}

# ---- Runner identity (least privilege) ---------------------------------------------

resource "google_service_account" "p4_runner" {
  account_id   = "aforo-p4-runner"
  display_name = "P4 load generator and oracle (test-only)"
}

# cloudsql.client: the /cloudsql connector socket. logging.logWriter: the job's own logs.
# datastore.viewer: read-only access to the mock PSP journal (Firestore `payments`) for the
# double-charge check (C2.R6) and the webhook capture of AC6. No Logging/Monitoring viewer roles:
# those exports run on the operator side after the job.
resource "google_project_iam_member" "p4_runner" {
  for_each = toset([
    "roles/cloudsql.client",
    "roles/logging.logWriter",
    "roles/datastore.viewer",
  ])

  project = var.project_id
  role    = each.value
  member  = google_service_account.p4_runner.member
}

resource "google_storage_bucket_iam_member" "p4_runner_evidence" {
  bucket = google_storage_bucket.p4_evidence.name
  role   = "roles/storage.objectAdmin"
  member = google_service_account.p4_runner.member
}

# ---- QA SQL users ------------------------------------------------------------------
# Grants are SQL, not Terraform (quality/p4/lib/sql/grants.sql), applied once by
# `make p4-bootstrap` connecting as each DB owner. Passwords live only in Secret Manager.

locals {
  p4_sql_users = {
    qa_reader   = "aforo-p4-qa-reader-password"
    p4_injector = "aforo-p4-injector-password"
  }
}

resource "random_password" "p4_sql" {
  for_each = local.p4_sql_users

  length  = 32
  special = false
}

resource "google_sql_user" "p4" {
  for_each = local.p4_sql_users

  name     = each.key
  instance = "aforo-pg"
  password = random_password.p4_sql[each.key].result

  # The instance must exist (and be running: make p4-up applies with env_on = true).
  depends_on = [module.cloud_sql]
}

resource "google_secret_manager_secret" "p4_sql" {
  for_each = local.p4_sql_users

  secret_id = each.value

  replication {
    auto {}
  }
}

resource "google_secret_manager_secret_version" "p4_sql" {
  for_each = local.p4_sql_users

  secret      = google_secret_manager_secret.p4_sql[each.key].id
  secret_data = random_password.p4_sql[each.key].result
}

# The QA passwords, plus the inventory/orders owner DATABASE_URLs. The owner secrets are needed
# only by the one-off `run.sh --bootstrap` (GRANTs must be issued by the table owner); they are
# mounted as files in aforo-p4-runner only, never exported as env to the scenario scripts.
resource "google_secret_manager_secret_iam_member" "p4_runner" {
  for_each = merge(
    { for user, secret in local.p4_sql_users : user => google_secret_manager_secret.p4_sql[user].secret_id },
    {
      owner_inventory = module.cloud_sql.database_url_secret_ids["inventory"]
      owner_orders    = module.cloud_sql.database_url_secret_ids["orders"]
    },
  )

  secret_id = each.value
  role      = "roles/secretmanager.secretAccessor"
  member    = google_service_account.p4_runner.member
}

# ---- The two jobs (one image) ------------------------------------------------------
# aforo-p4-runner: 4 vCPU / 8 GiB, 1 task (every scenario but C3), the only one with the owner
# secrets (bootstrap). aforo-p4-runner-c3: 1 vCPU / 2 GiB x 30 tasks in parallel (C3 only):
# `jobs execute` cannot change CPU, and 30 x 4 vCPU would exceed a new project's regional quota.

locals {
  p4_jobs = {
    "aforo-p4-runner" = {
      cpu          = "4"
      memory       = "8Gi"
      task_count   = 1
      parallelism  = 1
      owner_secret = true
    }
    "aforo-p4-runner-c3" = {
      cpu          = "1"
      memory       = "2Gi"
      task_count   = 30
      parallelism  = 30
      owner_secret = false
    }
  }

  p4_env = {
    BASE_URL         = module.gateway.uri
    REGION           = var.region
    GCP_PROJECT_ID   = var.project_id
    REDIS_URL        = module.memorystore.url
    CLOUDSQL_SOCKET  = "/cloudsql/${module.cloud_sql.connection_name}"
    EVIDENCE_MOUNT   = "/mnt/p4"
    EVIDENCE_BUCKET  = google_storage_bucket.p4_evidence.name
    OWNER_SECRET_DIR = "/secrets/owner"
  }

  p4_secret_env = {
    QA_READER_PASSWORD   = google_secret_manager_secret.p4_sql["qa_reader"].secret_id
    P4_INJECTOR_PASSWORD = google_secret_manager_secret.p4_sql["p4_injector"].secret_id
  }

  p4_owner_secrets = {
    inventory = module.cloud_sql.database_url_secret_ids["inventory"]
    orders    = module.cloud_sql.database_url_secret_ids["orders"]
  }
}

resource "google_cloud_run_v2_job" "p4" {
  for_each = local.p4_jobs

  name                = each.key
  location            = var.region
  deletion_protection = false

  template {
    task_count  = each.value.task_count
    parallelism = each.value.parallelism

    template {
      service_account = google_service_account.p4_runner.email
      max_retries     = 0
      timeout         = "3600s"

      # Same network/subnet as gateway: reaches Memorystore (FLT-05); public traffic keeps the
      # default egress path.
      vpc_access {
        egress = "PRIVATE_RANGES_ONLY"
        network_interfaces {
          network    = google_compute_network.aforo.id
          subnetwork = google_compute_subnetwork.aforo.id
        }
      }

      containers {
        # Placeholder (Google's sample job, usually exits 0) until `make p4-image` sets the image by
        # digest with `gcloud run jobs update` (ignored below); `make p4-run` (quality/p4) refuses
        # to run while a job still has this placeholder image.
        image = "us-docker.pkg.dev/cloudrun/container/job"

        resources {
          limits = {
            cpu    = each.value.cpu
            memory = each.value.memory
          }
        }

        dynamic "env" {
          for_each = local.p4_env
          content {
            name  = env.key
            value = env.value
          }
        }

        dynamic "env" {
          for_each = local.p4_secret_env
          content {
            name = env.key
            value_source {
              secret_key_ref {
                secret  = env.value
                version = "latest"
              }
            }
          }
        }

        volume_mounts {
          name       = "cloudsql"
          mount_path = "/cloudsql"
        }

        volume_mounts {
          name       = "evidence"
          mount_path = "/mnt/p4"
        }

        dynamic "volume_mounts" {
          for_each = each.value.owner_secret ? local.p4_owner_secrets : {}
          content {
            name       = "owner-${volume_mounts.key}"
            mount_path = "/secrets/owner/${volume_mounts.key}"
          }
        }
      }

      volumes {
        name = "cloudsql"
        cloud_sql_instance {
          instances = [module.cloud_sql.connection_name]
        }
      }

      volumes {
        name = "evidence"
        gcs {
          bucket    = google_storage_bucket.p4_evidence.name
          read_only = false
        }
      }

      # /secrets/owner/<db>/url = that DB owner's DATABASE_URL (read only by run.sh --bootstrap).
      dynamic "volumes" {
        for_each = each.value.owner_secret ? local.p4_owner_secrets : {}
        content {
          name = "owner-${volumes.key}"
          secret {
            secret = volumes.value
            items {
              version = "latest"
              path    = "url"
            }
          }
        }
      }
    }
  }

  depends_on = [
    google_secret_manager_secret_iam_member.p4_runner,
    google_project_iam_member.p4_runner,
    google_storage_bucket_iam_member.p4_runner_evidence,
    google_secret_manager_secret_version.p4_sql,
  ]

  lifecycle {
    # make p4-image owns the image (ADR-0004).
    ignore_changes = [
      template[0].template[0].containers[0].image,
      client,
      client_version,
    ]
  }
}

output "p4_evidence_bucket" {
  value = google_storage_bucket.p4_evidence.name
}
