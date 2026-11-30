variable "region" {
  description = "AWS region (ap-south-1 keeps data close to Indian families)."
  type        = string
  default     = "ap-south-1"
}

variable "environment" {
  description = "Environment name used in resource names and tags."
  type        = string
  default     = "prod"
}

variable "app_domain" {
  description = "Public hostname of the web app, e.g. app.dor.family."
  type        = string
}

variable "api_domain" {
  description = "Public hostname of the API, e.g. api.dor.family."
  type        = string
}

variable "certificate_arn" {
  description = "ARN of an ACM certificate (same region) covering app_domain and api_domain."
  type        = string
}

variable "vpc_cidr" {
  type    = string
  default = "10.40.0.0/16"
}

variable "availability_zones" {
  description = "Two availability zones in the region. Empty = first two available."
  type        = list(string)
  default     = []
}

variable "image_tag" {
  description = "Container image tag deployed for api, web and worker."
  type        = string
  default     = "latest"
}

variable "ecr_repository_prefix" {
  description = "Prefix for the ECR repositories used by the ECS services."
  type        = string
  default     = "dor"
}

variable "api_cpu" {
  type    = number
  default = 512
}

variable "api_memory" {
  type    = number
  default = 1024
}

variable "api_desired_count" {
  type    = number
  default = 2
}

variable "web_cpu" {
  type    = number
  default = 256
}

variable "web_memory" {
  type    = number
  default = 512
}

variable "web_desired_count" {
  type    = number
  default = 2
}

variable "worker_cpu" {
  type    = number
  default = 256
}

variable "worker_memory" {
  type    = number
  default = 512
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.small"
}

variable "db_allocated_storage" {
  type    = number
  default = 20
}

variable "db_max_allocated_storage" {
  type    = number
  default = 100
}

variable "db_multi_az" {
  type    = bool
  default = true
}

variable "db_deletion_protection" {
  type    = bool
  default = true
}

variable "redis_node_type" {
  type    = string
  default = "cache.t4g.micro"
}

variable "log_retention_days" {
  type    = number
  default = 30
}

variable "use_pgvector" {
  description = "Use in-database pgvector cosine search for document semantic search."
  type        = bool
  default     = true
}

variable "app_secrets" {
  description = "Extra secret environment variables for api and worker (e.g. GEMINI_API_KEY, TWILIO_AUTH_TOKEN, ELEVENLABS_API_KEY)."
  type        = map(string)
  default     = {}
  sensitive   = true
}

variable "app_environment" {
  description = "Extra non-secret environment variables for api and worker (e.g. LLM_PROVIDER, EMBEDDING_PROVIDER, SMS_PROVIDER)."
  type        = map(string)
  default     = {}
}
