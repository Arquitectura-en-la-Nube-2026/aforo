output "name" {
  value = google_pubsub_topic.this.name
}

output "id" {
  description = "Full topic id, for subscriptions created outside this module (modules/push-consumer)."
  value       = google_pubsub_topic.this.id
}

output "dlq_topics" {
  description = "Subscription name => its DLQ topic name (dlq-monitor subscribes to these)."
  value       = { for k, t in google_pubsub_topic.dlq : k => t.name }
}
