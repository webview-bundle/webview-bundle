output "bucket_name" {
  description = "Name of the S3 bucket that stores bundles and updates."
  value       = aws_s3_bucket.this.id
}

output "bucket_arn" {
  description = "ARN of the S3 bucket."
  value       = aws_s3_bucket.this.arn
}

output "lambda_role_name" {
  description = "Name of the IAM role of the Lambda@Edge function."
  value       = aws_iam_role.origin_request.name
}

output "distribution_id" {
  description = "ID of the CloudFront distribution."
  value       = aws_cloudfront_distribution.this.id
}

output "distribution_arn" {
  description = "ARN of the CloudFront distribution."
  value       = aws_cloudfront_distribution.this.arn
}

output "distribution_domain_name" {
  description = "Domain name of the CloudFront distribution."
  value       = aws_cloudfront_distribution.this.domain_name
}

output "distribution_hosted_zone_id" {
  description = "Route 53 hosted zone ID of the CloudFront distribution, for alias records."
  value       = aws_cloudfront_distribution.this.hosted_zone_id
}
