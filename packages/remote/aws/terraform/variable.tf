variable "bucket_name" {
  description = "Globally unique name of the S3 bucket that stores bundles and updates."
  type        = string
}

variable "name" {
  description = "Name of the Lambda function, IAM role and CloudFront policies. Defaults to the bucket name, with dots replaced by hyphens."
  type        = string
  default     = null

  validation {
    condition     = var.name == null ? true : can(regex("^[a-zA-Z0-9_-]{1,64}$", var.name))
    error_message = "name must be 1 to 64 letters, digits, hyphens or underscores."
  }
}

variable "bucket_force_destroy" {
  description = "Delete the bucket even if it still contains objects."
  type        = bool
  default     = false
}

variable "bucket_tags" {
  description = "Tags of bucket bucket."
  type        = map(string)
  default     = {}
}

variable "lambda_iam_role_tags" {
  description = "Tags of lambda iam role."
  type        = map(string)
  default     = {}
}

variable "signature_policy" {
  description = "How a request for a signed update is handled: `strict`, `optional` or `off`. Defaults to `optional`."
  type        = string
  default     = null

  validation {
    condition     = var.signature_policy == null ? true : contains(["strict", "optional", "off"], var.signature_policy)
    error_message = "signature_policy must be strict, optional or off."
  }
}

variable "disable_if_none_match" {
  description = "Always respond with the full update, ignoring the `If-None-Match` header."
  type        = bool
  default     = null
}

variable "handler_file" {
  description = "Path to a bundled ES module that replaces the default Lambda@Edge handler. `__WVB_REMOTE_CONFIG__` in it is replaced with the configuration."
  type        = string
  default     = null
}

variable "lambda_runtime" {
  description = "Node.js runtime of the Lambda@Edge function."
  type        = string
  default     = "nodejs26.x"
}

variable "lambda_memory_size" {
  description = "Memory of the Lambda@Edge function in MB."
  type        = number
  default     = 128
}

variable "lambda_timeout" {
  description = "Timeout of the Lambda@Edge function in seconds."
  type        = number
  default     = 30
}

variable "lambda_tags" {
  description = "Tags of lambda@Edge function."
  type        = map(string)
  default     = {}
}

variable "cloudfront_aliases" {
  description = "Custom domain names of the distribution. Requires `cloudfront_acm_certificate_arn`."
  type        = list(string)
  default     = []
}

variable "cloudfront_acm_certificate_arn" {
  description = "ARN of an ACM certificate in us-east-1 that covers `cloudfront_aliases`."
  type        = string
  default     = null
}

variable "cloudfront_price_class" {
  description = "Price class of the distribution."
  type        = string
  default     = "PriceClass_All"
}

variable "cloudfront_web_acl_id" {
  description = "ARN of an AWS WAF web ACL to associate with the distribution."
  type        = string
  default     = null
}

variable "cloudfront_wait_for_deployment" {
  description = "Wait until the distribution is deployed."
  type        = bool
  default     = true
}

variable "cloudfront_tags" {
  description = "Tags of cloudfront distribution."
  type        = map(string)
  default     = {}
}