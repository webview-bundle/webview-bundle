import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { AssetHashType, Duration, RemovalPolicy, Stack, Tags, Token } from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';
import { mergeCacheHeaders } from '../cache-headers.js';
import { getOriginRequestHandleCodeFilePath } from '../lambda/code.js';
import { generateOriginRequestHandlerCode } from '../lambda/index.js';
import { override } from '../override.js';

/**
 * Settings of the default cache behavior, except for the origin and the cache policy. Use
 * `cachePolicyProps` to configure the cache policy.
 *
 * - `edgeLambdas` are added to the origin request handler, which must stay the only one of its type.
 * - `originRequestPolicy` must not forward the viewer `Host` header, or S3 rejects downloads.
 */
export type WebviewBundleRemoteDefaultBehavior = Omit<
  cloudfront.BehaviorOptions,
  'origin' | 'cachePolicy'
>;

/** Function settings, except for the ones which Lambda@Edge does not support. */
export type WebviewBundleRemoteOriginRequestProps = Partial<
  Omit<
    cloudfront.experimental.EdgeFunctionProps,
    | 'adotInstrumentation'
    | 'allowAllIpv6Outbound'
    | 'allowAllOutbound'
    | 'allowPublicSubnet'
    | 'architecture'
    | 'deadLetterQueue'
    | 'deadLetterQueueEnabled'
    | 'deadLetterTopic'
    | 'durableConfig'
    | 'environment'
    | 'environmentEncryption'
    | 'ephemeralStorageSize'
    | 'filesystem'
    | 'insightsVersion'
    | 'ipv6AllowedForDualStack'
    | 'layers'
    | 'paramsAndSecrets'
    | 'profiling'
    | 'profilingGroup'
    | 'reservedConcurrentExecutions'
    | 'securityGroups'
    | 'snapStart'
    | 'tenancyConfig'
    | 'tracing'
    | 'vpc'
    | 'vpcSubnets'
  >
>;

export interface WebviewBundleRemoteProps {
  /** A concrete, globally unique name, embedded in the Lambda bundle at synthesis time. */
  readonly bucketName: string;
  /** Bucket settings. The bucket is private, S3-encrypted and requires TLS by default. */
  readonly bucketProps?: Omit<s3.BucketProps, 'bucketName' | 'bucketNamePrefix'> & {
    readonly tags?: Readonly<Record<string, string>>;
  };
  /** Lambda@Edge settings. `initialPolicy` is added to the required S3 permissions. */
  readonly originRequestProps?: WebviewBundleRemoteOriginRequestProps & {
    readonly tags?: Readonly<Record<string, string>>;
  };
  /** Cache policy settings. `headerBehavior` is added to the headers required by the remote. */
  readonly cachePolicyProps?: cloudfront.CachePolicyProps;
  /** Distribution settings. `defaultBehavior` is merged with the behavior required by the remote. */
  readonly distributionProps?: Omit<cloudfront.DistributionProps, 'defaultBehavior'> & {
    readonly defaultBehavior?: WebviewBundleRemoteDefaultBehavior;
    readonly tags?: Readonly<Record<string, string>>;
  };
}

/** S3 remote with a CloudFront distribution and a published Lambda@Edge handler. */
export class WebviewBundleRemote extends Construct {
  readonly bucket: s3.Bucket;
  readonly originRequest: cloudfront.experimental.EdgeFunction;
  readonly distribution: cloudfront.Distribution;
  readonly endpoint: string;

  constructor(scope: Construct, id: string, props: WebviewBundleRemoteProps) {
    super(scope, id);
    const stack = Stack.of(this);
    if (Token.isUnresolved(props.bucketName)) {
      throw new Error(
        'bucketName must be a concrete string because it is embedded in the Lambda@Edge code.'
      );
    }
    if (Token.isUnresolved(stack.region)) {
      throw new Error('WebviewBundleRemote requires an explicit stack env.region.');
    }

    const { tags: bucketTags, ...bucketProps } = props.bucketProps ?? {};
    const { tags: originRequestTags, ...originRequestProps } = props.originRequestProps ?? {};
    const {
      tags: distributionTags,
      defaultBehavior,
      ...distributionProps
    } = props.distributionProps ?? {};
    if (
      defaultBehavior?.edgeLambdas?.some(
        ({ eventType }) => eventType === cloudfront.LambdaEdgeEventType.ORIGIN_REQUEST
      )
    ) {
      throw new Error(
        'The origin request handler cannot be added. Use originRequestProps.code to replace it.'
      );
    }

    this.bucket = new s3.Bucket(this, 'Bucket', {
      ...override(
        {
          blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
          encryption:
            bucketProps.encryptionKey == null ? s3.BucketEncryption.S3_MANAGED : undefined,
          enforceSSL: true,
        },
        bucketProps
      ),
      bucketName: props.bucketName,
    });
    for (const [key, value] of Object.entries(bucketTags ?? {})) {
      Tags.of(this.bucket).add(key, value);
    }
    // A literal bucket ARN avoids a dependency cycle between the regional stack and edge stack.
    const bucketArn = stack.formatArn({
      service: 's3',
      region: '',
      account: '',
      resource: props.bucketName,
    });
    this.originRequest = new cloudfront.experimental.EdgeFunction(this, 'OriginRequest', {
      ...override(
        {
          stackId: `wvb-edge-${this.node.addr}`,
          runtime: lambda.Runtime.NODEJS_22_X,
          handler: 'origin-request.handler',
          timeout: Duration.seconds(30),
          memorySize: 128,
        },
        originRequestProps
      ),
      // Edge replicas outlive distribution updates; immediate version deletion can fail.
      currentVersionOptions: override(
        { removalPolicy: RemovalPolicy.RETAIN },
        originRequestProps.currentVersionOptions
      ),
      code:
        originRequestProps.code ?? this.#createOriginRequestCode(props.bucketName, stack.region),
      initialPolicy: [
        new iam.PolicyStatement({ actions: ['s3:GetObject'], resources: [`${bucketArn}/*`] }),
        new iam.PolicyStatement({ actions: ['s3:ListBucket'], resources: [bucketArn] }),
        ...(originRequestProps.initialPolicy ?? []),
      ],
    });
    // Tag the actual function, which can live in a separate us-east-1 stack.
    for (const [key, value] of Object.entries(originRequestTags ?? {})) {
      Tags.of(this.originRequest.lambda).add(key, value);
    }

    const cachePolicy = new cloudfront.CachePolicy(this, 'CachePolicy', {
      ...override(
        {
          minTtl: Duration.seconds(0),
          defaultTtl: Duration.seconds(0),
          maxTtl: Duration.days(365),
          enableAcceptEncodingGzip: true,
          enableAcceptEncodingBrotli: true,
          cookieBehavior: cloudfront.CacheCookieBehavior.none(),
          queryStringBehavior: cloudfront.CacheQueryStringBehavior.none(),
        },
        props.cachePolicyProps
      ),
      headerBehavior: cloudfront.CacheHeaderBehavior.allowList(
        ...mergeCacheHeaders(props.cachePolicyProps?.headerBehavior?.headers)
      ),
    });
    this.distribution = new cloudfront.Distribution(this, 'Distribution', {
      ...distributionProps,
      defaultBehavior: {
        ...override(
          {
            viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
            allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD_OPTIONS,
            cachedMethods: cloudfront.CachedMethods.CACHE_GET_HEAD,
            compress: true,
          },
          defaultBehavior
        ),
        origin: origins.S3BucketOrigin.withOriginAccessControl(this.bucket),
        cachePolicy,
        edgeLambdas: [
          {
            functionVersion: this.originRequest.currentVersion,
            eventType: cloudfront.LambdaEdgeEventType.ORIGIN_REQUEST,
          },
          ...(defaultBehavior?.edgeLambdas ?? []),
        ],
      },
    });
    for (const [key, value] of Object.entries(distributionTags ?? {})) {
      Tags.of(this.distribution).add(key, value);
    }
    this.endpoint = `https://${this.distribution.distributionDomainName}`;
  }

  #createOriginRequestCode(bucketName: string, region: string): lambda.Code {
    const code = generateOriginRequestHandlerCode({ bucketName, region });

    return lambda.Code.fromAsset(path.dirname(getOriginRequestHandleCodeFilePath()), {
      assetHashType: AssetHashType.CUSTOM,
      assetHash: createHash('sha256').update(code).digest('hex'),
      bundling: {
        image: lambda.Runtime.NODEJS_26_X.bundlingImage,
        local: {
          tryBundle(outputDir) {
            writeFileSync(path.join(outputDir, 'origin-request.mjs'), code);
            return true;
          },
        },
      },
    });
  }
}
