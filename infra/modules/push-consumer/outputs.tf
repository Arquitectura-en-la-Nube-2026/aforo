output "name" {
  value = module.function.name
}

output "service_account_member" {
  value = module.function.service_account_member
}

output "dlq_topic" {
  value = google_pubsub_topic.dlq.name
}
