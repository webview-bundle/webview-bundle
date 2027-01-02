# Webview Bundle remote for AWS

Terraform module for a [webview-bundle](https://github.com/webview-bundle/webview-bundle) remote on AWS.

```hcl
module "webview_bundle_remote" {
  source  = "webview-bundle/webview-bundle/aws"
  version = "~> 0.4"

  bucket_name = "my-bundles"
  cloudfront_aliases = ["bundles.example.com"]
  # Put your acm certificate arn for SSL. 
  cloudfront_acm_certificate_arn = aws_acm_certificate.bundles.arn
}
```

## Notes

- `terraform destroy` keeps the Lambda@Edge function, because CloudFront may still hold replicas of it.
  Delete it manually once the replicas are gone. Before creating the module again with the same name,
  delete or import it.
- The Lamba@Edge function code is written to `.terraform/webview-bundle` during `plan`. To apply a
  saved plan on another machine, copy the directory as well.

## License

MIT License
