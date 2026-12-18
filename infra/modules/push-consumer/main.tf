# One push consumer implemented as a Cloud Run function. A single block wires everything the
# consumer obligations of contracts/events/README.md need outside the function code:
#   - the function (modules/cloud-function), invokable only by the Pub/Sub push SA,
#   - its OIDC push subscription on the given topic, with retry backoff and 5 attempts,
#   - its DLQ topic, the Pub/Sub agent permissions, and the Eventarc trigger that makes
#     dlq-monitor alert on it (E-05),
#   - the IAM of its durable inbox store.
# Nothing here is aggregated elsewhere: no per-consumer line in locals, maps or other modules.

locals {
  # Deterministic URL: a function can't reference its own uri without a cycle, and the same value
  # is the OIDC audience (functions have no custom audiences).
  url          = "https://aforo-${var.name}-${var.project_number}.${var.region}.run.app"
  pubsub_agent = "serviceAccount:service-${var.project_number}@gcp-sa-pubsub.iam.gserviceaccount.com"
}

module "function" {
  source = "../cloud-function"

  name                  = var.name
  project_id            = var.project_id
  region                = var.region
  entry_point           = var.entry_point
  source_bucket         = var.source_bucket
  build_service_account = var.build_service_account
  timeout_seconds       = var.timeout_seconds
  invokers              = [var.push_service_account.member]
  env                   = var.env
}

# ---- durable store ----------------------------------------------------------------

resource "google_project_iam_member" "store" {
  count = var.durable_store == "firestore" ? 1 : 0

  project = var.project_id
  role    = "roles/datastore.user"
  member  = module.function.service_account_member
}

# ---- subscription and DLQ ---------------------------------------------------------

resource "google_pubsub_topic" "dlq" {
  name = "${var.subscription_name}-dlq"
}

resource "google_pubsub_subscription" "push" {
  name                 = var.subscription_name
  topic                = var.topic_id
  ack_deadline_seconds = 60

  push_config {
    push_endpoint = "${local.url}/events/${var.subscription_name}"

    oidc_token {
      service_account_email = var.push_service_account.email
      audience              = local.url
    }
  }

  retry_policy {
    minimum_backoff = "10s"
    maximum_backoff = "60s"
  }

  dead_letter_policy {
    dead_letter_topic     = google_pubsub_topic.dlq.id
    max_delivery_attempts = 5
  }

  # Never expire for inactivity (same as modules/pubsub-topic).
  expiration_policy {
    ttl = ""
  }
}

resource "google_pubsub_topic_iam_member" "dlq_agent_publisher" {
  topic  = google_pubsub_topic.dlq.name
  role   = "roles/pubsub.publisher"
  member = local.pubsub_agent
}

resource "google_pubsub_subscription_iam_member" "agent_subscriber" {
  subscription = google_pubsub_subscription.push.name
  role         = "roles/pubsub.subscriber"
  member       = local.pubsub_agent
}

# ---- dlq-monitor wiring -----------------------------------------------------------

resource "google_eventarc_trigger" "dlq_monitor" {
  name            = "aforo-dlq-${var.subscription_name}"
  location        = var.region
  service_account = var.dlq_monitor.eventarc_service_account

  matching_criteria {
    attribute = "type"
    value     = "google.cloud.pubsub.topic.v1.messagePublished"
  }

  transport {
    pubsub {
      topic = "projects/${var.project_id}/topics/${google_pubsub_topic.dlq.name}"
    }
  }

  destination {
    cloud_run_service {
      service = var.dlq_monitor.function_name
      region  = var.region
    }
  }
}
