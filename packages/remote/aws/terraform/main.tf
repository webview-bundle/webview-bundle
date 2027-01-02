data "aws_partition" "current" {}

data "aws_region" "current" {}

locals {
  name       = coalesce(var.name, replace(var.bucket_name, ".", "-"))
  bucket_arn = "arn:${data.aws_partition.current.partition}:s3:::${var.bucket_name}"

  # Lambda@Edge does not support environment variables, so the configuration is part of the code.
  handler_config = { for key, value in {
    bucketName         = var.bucket_name
    region             = data.aws_region.current.region
    signaturePolicy    = var.signature_policy
    disableIfNoneMatch = var.disable_if_none_match
  } : key => value if value != null }
}

resource "aws_s3_bucket" "this" {
  bucket        = var.bucket_name
  force_destroy = var.bucket_force_destroy
  tags          = var.bucket_tags
}

resource "aws_s3_bucket_public_access_block" "this" {
  bucket = aws_s3_bucket.this.id


  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_policy" "this" {
  bucket = aws_s3_bucket.this.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "AllowCloudFront"
        Effect    = "Allow"
        Principal = { Service = "cloudfront.amazonaws.com" }
        Action    = ["s3:GetObject", "s3:ListBucket"]
        Resource  = [local.bucket_arn, "${local.bucket_arn}/*"]
        Condition = {
          StringEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.this.arn }
        }
      },
      {
        Sid       = "DenyInsecureTransport"
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:*"
        Resource  = [local.bucket_arn, "${local.bucket_arn}/*"]
        Condition = {
          Bool = { "aws:SecureTransport" = "false" }
        }
      },
    ]
  })
  depends_on = [aws_s3_bucket_public_access_block.this]
}

resource "aws_iam_role" "origin_request" {
  name = local.name
  tags = var.lambda_iam_role_tags
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = ["lambda.amazonaws.com", "edgelambda.amazonaws.com"] }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "origin_request" {
  name = local.name
  role = aws_iam_role.origin_request.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "s3:GetObject"
        Resource = "${local.bucket_arn}/*"
      },
      {
        Effect   = "Allow"
        Action   = "s3:ListBucket"
        Resource = local.bucket_arn
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:${data.aws_partition.current.partition}:logs:*:*:*"
      },
    ]
  })
}

data "archive_file" "origin_request" {
  type             = "zip"
  output_path      = "${path.root}/.terraform/webview-bundle/${var.bucket_name}/origin-request.zip"
  output_file_mode = "0644"

  source {
    filename = "origin-request.mjs"
    content = replace(
      file(coalesce(var.handler_file, "${path.module}/dist/origin-request.mjs")),
      "__WVB_REMOTE_CONFIG__",
      jsonencode(local.handler_config),
    )
  }
}

resource "aws_lambda_function" "origin_request" {
  # Lambda@Edge functions have to be created in us-east-1.
  region           = "us-east-1"
  function_name    = local.name
  description      = "Webview Bundle remote for ${var.bucket_name}"
  role             = aws_iam_role.origin_request.arn
  runtime          = var.lambda_runtime
  handler          = "origin-request.handler"
  memory_size      = var.lambda_memory_size
  timeout          = var.lambda_timeout
  filename         = data.archive_file.origin_request.output_path
  source_code_hash = data.archive_file.origin_request.output_base64sha256
  publish          = true
  tags             = var.lambda_tags

  # Edge replicas outlive the distribution, and a replicated function cannot be deleted.
  skip_destroy = true

  depends_on = [aws_iam_role_policy.origin_request]
}

resource "aws_cloudfront_origin_access_control" "this" {
  name                              = local.name
  description                       = "Webview Bundle remote for ${var.bucket_name}"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

resource "aws_cloudfront_cache_policy" "this" {
  name        = local.name
  min_ttl     = 0
  default_ttl = 0
  max_ttl     = 31536000

  parameters_in_cache_key_and_forwarded_to_origin {
    enable_accept_encoding_brotli = true
    enable_accept_encoding_gzip   = true

    cookies_config {
      cookie_behavior = "none"
    }

    headers_config {
      header_behavior = "whitelist"
      headers {
        items = [
          "if-none-match",
          "wvb-expect-signature",
          "wvb-runtime-version",
          "wvb-update-channel",
          "wvb-update-protocol-version",
        ]
      }
    }

    query_strings_config {
      query_string_behavior = "none"
    }
  }
}

resource "aws_cloudfront_distribution" "this" {
  enabled             = true
  is_ipv6_enabled     = true
  http_version        = "http2and3"
  comment             = "Webview Bundle remote for ${var.bucket_name}"
  aliases             = var.cloudfront_aliases
  price_class         = var.cloudfront_price_class
  web_acl_id          = var.cloudfront_web_acl_id
  wait_for_deployment = var.cloudfront_wait_for_deployment
  tags                = var.cloudfront_tags

  origin {
    origin_id                = "bucket"
    domain_name              = aws_s3_bucket.this.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.this.id
  }

  default_cache_behavior {
    target_origin_id       = "bucket"
    viewer_protocol_policy = "https-only"
    allowed_methods        = ["GET", "HEAD", "OPTIONS"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true
    cache_policy_id        = aws_cloudfront_cache_policy.this.id

    lambda_function_association {
      event_type = "origin-request"
      lambda_arn = aws_lambda_function.origin_request.qualified_arn
    }
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = var.cloudfront_acm_certificate_arn == null
    acm_certificate_arn            = var.cloudfront_acm_certificate_arn
    minimum_protocol_version       = var.cloudfront_acm_certificate_arn == null ? null : "TLSv1.2_2021"
    ssl_support_method             = var.cloudfront_acm_certificate_arn == null ? null : "sni-only"
  }

  lifecycle {
    precondition {
      condition     = length(var.cloudfront_aliases) == 0 || var.cloudfront_acm_certificate_arn != null
      error_message = "aliases requires \"cloudfront_acm_certificate_arn\"."
    }
  }
}
