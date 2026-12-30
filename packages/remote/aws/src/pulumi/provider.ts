import * as aws from '@pulumi/aws';
import * as pulumi from '@pulumi/pulumi';
import { mergeCacheHeaders } from '../cache-headers.js';
import { override } from '../override.js';
import { getLambdaCode } from './lambda.js';

/** Function settings, except for the ones which Lambda@Edge does not support. */
export type WebviewBundleRemoteLambdaCodeConfig = Omit<
  aws.lambda.FunctionArgs,
  | 'architectures'
  | 'capacityProviderConfig'
  | 'deadLetterConfig'
  | 'durableConfig'
  | 'environment'
  | 'ephemeralStorage'
  | 'fileSystemConfig'
  | 'imageConfig'
  | 'imageUri'
  | 'kmsKeyArn'
  | 'layers'
  | 'packageType'
  | 'publish'
  | 'publishTo'
  | 'region'
  | 'replacementSecurityGroupIds'
  | 'replaceSecurityGroupsOnDestroy'
  | 'reservedConcurrentExecutions'
  | 'role'
  | 'snapStart'
  | 'tenancyConfig'
  | 'tracingConfig'
  | 'vpcConfig'
>;

type DefaultCacheBehavior = aws.types.input.cloudfront.DistributionDefaultCacheBehavior;

/**
 * Settings of the default cache behavior, except for the origin and the policies which cannot be
 * used with `forwardedValues`.
 *
 * - `forwardedValues.headers` are added to the headers required by the remote.
 * - `lambdaFunctionAssociations` are added to the origin request handler, which must stay the only
 *   one of its type.
 */
export type WebviewBundleRemoteDefaultCacheBehavior = Partial<
  Omit<
    DefaultCacheBehavior,
    'targetOriginId' | 'cachePolicyId' | 'originRequestPolicyId' | 'forwardedValues'
  >
> & {
  forwardedValues?: Partial<aws.types.input.cloudfront.DistributionDefaultCacheBehaviorForwardedValues>;
};

/** Bucket settings without a dedicated option. Use `bucketPolicyStatements` to extend the policy. */
export type WebviewBundleRemoteBucketArgs = Omit<
  aws.s3.BucketArgs,
  'bucket' | 'bucketPrefix' | 'forceDestroy' | 'tags' | 'policy' | 'region'
>;

/** Role settings without a dedicated option. The trust policy is controlled by the remote. */
export type WebviewBundleRemoteLambdaRoleArgs = Omit<
  aws.iam.RoleArgs,
  'name' | 'namePrefix' | 'assumeRolePolicy' | 'inlinePolicies'
>;

/** Distribution settings without a dedicated option. `origins` are added to the bucket origin. */
export type WebviewBundleRemoteCloudfrontArgs = Partial<
  Omit<
    aws.cloudfront.DistributionArgs,
    | 'aliases'
    | 'comment'
    | 'viewerCertificate'
    | 'tags'
    | 'enabled'
    | 'httpVersion'
    | 'waitForDeployment'
    | 'defaultCacheBehavior'
  >
>;

export interface WebviewBundleRemoteProviderConfig {
  name?: string;
  region?: pulumi.Input<string>;
  bucketName?: string;
  bucketForceDestroy?: pulumi.Input<boolean>;
  bucketTags?: pulumi.Input<{ [key: string]: pulumi.Input<string> }>;
  bucketArgs?: WebviewBundleRemoteBucketArgs;
  /** Statements added to the bucket policy required by the remote. */
  bucketPolicyStatements?: pulumi.Input<pulumi.Input<aws.iam.PolicyStatement>[]>;
  originAccessIdentityComment?: pulumi.Input<string>;
  lambdaOriginRequest?: WebviewBundleRemoteLambdaCodeConfig;
  lambdaRoleName?: pulumi.Input<string>;
  lambdaRoleArgs?: WebviewBundleRemoteLambdaRoleArgs;
  /** Actions allowed on every resource. Use `lambdaPolicyStatements` to restrict the resources. */
  lambdaPolicyActions?: string[];
  /** Statements added to the role policy required by the remote. */
  lambdaPolicyStatements?: pulumi.Input<aws.types.input.iam.GetPolicyDocumentStatementArgs>[];
  lambdaRolePolicyName?: pulumi.Input<string>;
  cloudfrontAliases?: pulumi.Input<pulumi.Input<string>[]>;
  cloudfrontComment?: pulumi.Input<string>;
  cloudfrontViewerCertificate?: aws.cloudfront.DistributionArgs['viewerCertificate'];
  cloudfrontTags?: pulumi.Input<{ [key: string]: pulumi.Input<string> }>;
  cloudfrontEnabled?: pulumi.Input<boolean>;
  cloudfrontHttpVersion?: pulumi.Input<'http1.1' | 'http2' | 'http2and3' | 'http3'>;
  cloudfrontWaitForDeployment?: pulumi.Input<boolean>;
  cloudfrontDefaultCacheBehavior?: WebviewBundleRemoteDefaultCacheBehavior;
  cloudfrontArgs?: WebviewBundleRemoteCloudfrontArgs;
}

export class WebviewBundleRemoteProvider extends pulumi.ComponentResource {
  public readonly bucketId: pulumi.Output<string>;
  public readonly bucketName: pulumi.Output<string>;
  public readonly bucketDomainName: pulumi.Output<string>;
  public readonly lambdaOriginRequestArn: pulumi.Output<string>;
  public readonly cloudfrontDistributionId: pulumi.Output<string>;
  public readonly cloudfrontDistributionArn: pulumi.Output<string>;
  public readonly cloudfrontDistributionDomainName: pulumi.Output<string>;

  constructor(
    name: string,
    config: WebviewBundleRemoteProviderConfig = {},
    opts?: pulumi.ComponentResourceOptions
  ) {
    super('webview-bundle:aws:RemoteProvider', name, {}, opts);

    const {
      name: baseName = 'webview-bundle',
      region,
      bucketName = `${baseName}-bucket`,
      bucketForceDestroy,
      bucketTags,
      bucketArgs,
      bucketPolicyStatements = [],
      originAccessIdentityComment = bucketName,
      lambdaOriginRequest,
      lambdaRoleName = `${baseName}-lambda-role`,
      lambdaRoleArgs,
      lambdaPolicyActions = [],
      lambdaPolicyStatements = [],
      lambdaRolePolicyName = `${baseName}-lambda-role-policy`,
      cloudfrontAliases,
      cloudfrontEnabled = true,
      cloudfrontHttpVersion = 'http2and3',
      cloudfrontComment = `${baseName}-cdn`,
      cloudfrontViewerCertificate = {
        cloudfrontDefaultCertificate: true,
      },
      cloudfrontWaitForDeployment = true,
      cloudfrontTags,
      cloudfrontDefaultCacheBehavior,
      cloudfrontArgs,
    } = config;

    const provider = new aws.Provider(
      'provider',
      {
        region,
      },
      { parent: this }
    );
    const usEast1Provider = new aws.Provider(
      'provider_us-east-1',
      {
        region: 'us-east-1',
      },
      { parent: this }
    );

    const bucket = new aws.s3.Bucket(
      'bucket',
      {
        ...bucketArgs,
        bucket: bucketName,
        forceDestroy: bucketForceDestroy,
        tags: bucketTags,
      },
      {
        provider,
        parent: this,
      }
    );

    const originAccessIdentity = new aws.cloudfront.OriginAccessIdentity(
      'origin_access_identity',
      {
        comment: originAccessIdentityComment,
      },
      { provider: usEast1Provider, parent: this }
    );
    new aws.s3.BucketPolicy(
      'bucket_policy',
      {
        bucket: bucket.id,
        policy: pulumi
          .all([bucket.arn, originAccessIdentity.iamArn, bucketPolicyStatements])
          .apply(([bucketArn, oaiArn, addedStatements]) =>
            JSON.stringify({
              Version: '2012-10-17',
              Statement: [
                {
                  Sid: 'AllowCloudfrontGetObject',
                  Effect: 'Allow',
                  Principal: {
                    AWS: oaiArn,
                  },
                  Action: 's3:GetObject',
                  Resource: `${bucketArn}/*`,
                },
                {
                  Sid: 'AllowCloudfrontListBuckets',
                  Effect: 'Allow',
                  Principal: {
                    AWS: oaiArn,
                  },
                  Action: 's3:ListBucket',
                  Resource: bucketArn,
                },
                ...addedStatements,
              ],
            })
          ),
      },
      { provider, parent: this, dependsOn: [bucket] }
    );

    const lambdaAssumeRolePolicy = aws.iam.getPolicyDocumentOutput({
      statements: [
        {
          effect: 'Allow',
          principals: [
            {
              type: 'Service',
              identifiers: ['lambda.amazonaws.com', 'edgelambda.amazonaws.com'],
            },
          ],
          actions: ['sts:AssumeRole'],
        },
      ],
    });

    const lambdaRole = new aws.iam.Role(
      'lambda_role',
      {
        ...lambdaRoleArgs,
        name: lambdaRoleName,
        assumeRolePolicy: lambdaAssumeRolePolicy.json,
      },
      { provider: usEast1Provider, parent: this }
    );

    const lambdaPolicy = aws.iam.getPolicyDocumentOutput({
      statements: [
        {
          effect: 'Allow',
          actions: ['s3:GetObject'],
          resources: [pulumi.interpolate`${bucket.arn}/*`],
        },
        { effect: 'Allow', actions: ['s3:ListBucket'], resources: [bucket.arn] },
        {
          effect: 'Allow',
          actions: ['logs:CreateLogGroup', 'logs:CreateLogStream', 'logs:PutLogEvents'],
          resources: ['arn:aws:logs:*:*:*'],
        },
        ...(lambdaPolicyActions.length === 0
          ? []
          : [{ effect: 'Allow', actions: lambdaPolicyActions, resources: ['*'] }]),
        ...lambdaPolicyStatements,
      ],
    });

    const lambdaRolePolicy = new aws.iam.RolePolicy(
      'lambda_role_policy',
      {
        name: lambdaRolePolicyName,
        role: lambdaRole.id,
        policy: lambdaPolicy.json,
      },
      { provider: usEast1Provider, parent: this }
    );

    const originRequestCode =
      lambdaOriginRequest?.code ??
      (lambdaOriginRequest?.s3Bucket == null
        ? getLambdaCode({
            bucket: bucket.bucket,
            region: region ?? aws.getRegionOutput({}, { provider, parent: this }).region,
          })
        : undefined);

    const lambdaOriginRequestFn = new aws.lambda.Function(
      'lambda_origin_request',
      {
        ...override(
          {
            name: `${baseName}-lambda-origin-request`,
            description: `${baseName} lambda origin request function`,
            runtime: 'nodejs26.x',
            handler: 'origin-request.handler',
          },
          lambdaOriginRequest
        ),
        publish: true,
        role: lambdaRole.arn,
        code: originRequestCode,
      },
      {
        provider: usEast1Provider,
        parent: this,
        dependsOn: [bucket, lambdaRolePolicy],
      }
    );

    const cloudfrontDistribution = new aws.cloudfront.Distribution(
      'cloudfront_distribution',
      {
        ...override(
          { restrictions: { geoRestriction: { restrictionType: 'none' } } },
          cloudfrontArgs
        ),
        aliases: cloudfrontAliases,
        enabled: cloudfrontEnabled,
        httpVersion: cloudfrontHttpVersion,
        comment: cloudfrontComment,
        tags: cloudfrontTags,
        waitForDeployment: cloudfrontWaitForDeployment,
        origins: pulumi.output(cloudfrontArgs?.origins).apply((added = []) => [
          {
            domainName: bucket.bucketRegionalDomainName,
            originId: bucket.id,
            s3OriginConfig: {
              originAccessIdentity: originAccessIdentity.cloudfrontAccessIdentityPath,
            },
          },
          ...added,
        ]),
        defaultCacheBehavior: {
          ...override(
            {
              allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
              cachedMethods: ['GET', 'HEAD'],
              compress: true,
              defaultTtl: 0,
              maxTtl: 31536000,
              minTtl: 0,
              viewerProtocolPolicy: 'redirect-to-https',
            },
            cloudfrontDefaultCacheBehavior
          ),
          targetOriginId: bucket.id,
          cachePolicyId: undefined,
          originRequestPolicyId: undefined,
          forwardedValues: {
            ...override(
              { queryString: false, cookies: { forward: 'none' } },
              cloudfrontDefaultCacheBehavior?.forwardedValues
            ),
            headers: pulumi
              .output(cloudfrontDefaultCacheBehavior?.forwardedValues?.headers)
              .apply(mergeCacheHeaders),
          },
          lambdaFunctionAssociations: pulumi
            .output(cloudfrontDefaultCacheBehavior?.lambdaFunctionAssociations)
            .apply((added = []) => {
              if (added.some(({ eventType }) => eventType === 'origin-request')) {
                throw new Error(
                  'The origin request handler cannot be added. Use lambdaOriginRequest.code to replace it.'
                );
              }
              return [
                { eventType: 'origin-request', lambdaArn: lambdaOriginRequestFn.qualifiedArn },
                ...added,
              ];
            }),
        },
        viewerCertificate: cloudfrontViewerCertificate,
      },
      {
        provider: usEast1Provider,
        parent: this,
      }
    );

    this.bucketId = bucket.id;
    this.bucketName = bucket.bucket;
    this.bucketDomainName = bucket.bucketDomainName;
    this.lambdaOriginRequestArn = lambdaOriginRequestFn.qualifiedArn;
    this.cloudfrontDistributionId = cloudfrontDistribution.id;
    this.cloudfrontDistributionArn = cloudfrontDistribution.arn;
    this.cloudfrontDistributionDomainName = cloudfrontDistribution.domainName;
    this.registerOutputs({
      bucketId: this.bucketId,
      bucketName: this.bucketName,
      bucketDomainName: this.bucketDomainName,
      lambdaOriginRequestArn: this.lambdaOriginRequestArn,
      cloudfrontDistributionId: this.cloudfrontDistributionId,
      cloudfrontDistributionArn: this.cloudfrontDistributionArn,
      cloudfrontDistributionDomainName: this.cloudfrontDistributionDomainName,
    });
  }
}
