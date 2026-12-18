variable "name" {
  description = "Consumer function name; deployed as aforo-<name> (see modules/cloud-function)."
  type        = string
}

variable "subscription_name" {
  description = "Push subscription name; its DLQ topic is <subscription_name>-dlq."
  type        = string
}

variable "topic_id" {
  description = "Full id of the business topic to subscribe to (module.topic_x.id)."
  type        = string
}

variable "entry_point" {
  type = string
}

variable "project_id" {
  type = string
}

variable "project_number" {
  description = "Names the Pub/Sub service agent and the deterministic function URL."
  type        = string
}

variable "region" {
  type = string
}

variable "source_bucket" {
  type = string
}

variable "build_service_account" {
  type = string
}

variable "push_service_account" {
  description = "SA whose OIDC token signs the push (aforo-pubsub-push)."
  type = object({
    email  = string
    member = string
  })
}

variable "dlq_monitor" {
  description = "dlq-monitor wiring: the function's name and the SA Eventarc delivers with."
  type = object({
    function_name            = string
    eventarc_service_account = string
  })
}

variable "timeout_seconds" {
  type    = number
  default = 30
}

variable "env" {
  type    = map(string)
  default = {}
}

variable "durable_store" {
  description = "Durable store of the consumer's inbox. \"firestore\" grants roles/datastore.user to its runtime SA; \"none\" grants nothing."
  type        = string
  default     = "firestore"

  validation {
    condition     = contains(["firestore", "none"], var.durable_store)
    error_message = "durable_store must be \"firestore\" or \"none\"."
  }
}
