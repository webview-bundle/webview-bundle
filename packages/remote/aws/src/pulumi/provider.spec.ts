import * as pulumi from '@pulumi/pulumi';
import { expect, it } from 'vitest';
import { WebviewBundleRemoteProvider, type WebviewBundleRemoteProviderConfig } from './provider.js';

async function createResources(
  config: WebviewBundleRemoteProviderConfig = {},
  calls: pulumi.runtime.MockCallArgs[] = []
) {
  const resources: pulumi.runtime.MockResourceArgs[] = [];
  pulumi.runtime.setMocks(
    {
      newResource(args) {
        resources.push(args);
        return {
          id: args.name,
          state: {
            ...args.inputs,
            arn: `arn:${args.name}`,
            qualifiedArn: `arn:${args.name}:1`,
            domainName: 'cdn.example.com',
            bucketRegionalDomainName: 'bucket.s3.amazonaws.com',
            bucketDomainName: 'bucket.s3.amazonaws.com',
            iamArn: 'arn:oai',
            cloudfrontAccessIdentityPath: 'origin-access-identity/cloudfront/oai',
          },
        };
      },
      call(args) {
        calls.push(args);
        return { json: '{}' };
      },
    },
    'project',
    'stack',
    false
  );
  const remote = new WebviewBundleRemoteProvider('test', {
    region: 'ap-northeast-2',
    lambdaOriginRequest: {
      code: new pulumi.asset.AssetArchive({
        'origin-request.mjs': new pulumi.asset.StringAsset('export const handler = () => {};'),
      }),
    },
    ...config,
  });
  await new Promise<void>(resolve => {
    pulumi.all([remote.lambdaOriginRequestArn, remote.cloudfrontDistributionId]).apply(() => {
      resolve();
    });
  });
  return resources;
}

it('creates a published edge Lambda and forwards update protocol headers', async () => {
  const resources = await createResources();
  const lambda = resources.find(resource => resource.type === 'aws:lambda/function:Function')!;
  expect(lambda.inputs).toMatchObject({
    publish: true,
    runtime: 'nodejs26.x',
    handler: 'origin-request.handler',
  });
  expect(lambda.inputs.environment).toBeUndefined();
  const distribution = resources.find(
    resource => resource.type === 'aws:cloudfront/distribution:Distribution'
  )!;
  expect(distribution.inputs.defaultCacheBehavior.forwardedValues.headers).toContain(
    'wvb-runtime-version'
  );
  expect(distribution.inputs.defaultCacheBehavior.forwardedValues.headers).toContain(
    'wvb-update-channel'
  );
  expect(
    resources.some(
      resource => resource.type === 'pulumi:providers:aws' && resource.inputs.region === 'us-east-1'
    )
  ).toBe(true);
});

it('merges default cache behavior settings while keeping what the remote requires', async () => {
  const cloudfrontDefaultCacheBehavior = {
    viewerProtocolPolicy: undefined,
    allowedMethods: ['GET', 'HEAD'],
    compress: false,
    responseHeadersPolicyId: pulumi.output('response-headers-policy'),
    targetOriginId: 'other',
    cachePolicyId: 'other',
    originRequestPolicyId: 'other',
    forwardedValues: {
      queryString: true,
      cookies: undefined,
      headers: pulumi.output(['X-App-Version', 'WVB-Runtime-Version']),
    },
    lambdaFunctionAssociations: [{ eventType: 'viewer-response', lambdaArn: 'arn:viewer:1' }],
  };
  const resources = await createResources({ cloudfrontDefaultCacheBehavior });

  const distribution = resources.find(
    resource => resource.type === 'aws:cloudfront/distribution:Distribution'
  )!;
  const behavior = distribution.inputs.defaultCacheBehavior;
  expect(behavior).toMatchObject({
    viewerProtocolPolicy: 'redirect-to-https',
    allowedMethods: ['GET', 'HEAD'],
    cachedMethods: ['GET', 'HEAD'],
    compress: false,
    defaultTtl: 0,
    responseHeadersPolicyId: 'response-headers-policy',
    targetOriginId: distribution.inputs.origins[0].originId,
    forwardedValues: {
      queryString: true,
      cookies: { forward: 'none' },
      headers: [
        'wvb-update-protocol-version',
        'wvb-runtime-version',
        'wvb-update-channel',
        'wvb-expect-signature',
        'if-none-match',
        'X-App-Version',
      ],
    },
    lambdaFunctionAssociations: [
      { eventType: 'origin-request' },
      { eventType: 'viewer-response', lambdaArn: 'arn:viewer:1' },
    ],
  });
  expect(behavior.cachePolicyId).toBeUndefined();
  expect(behavior.originRequestPolicyId).toBeUndefined();
});

it('applies resource settings while keeping what the remote requires', async () => {
  const resources = await createResources({
    bucketName: 'custom-bucket',
    bucketTags: { Resource: 'bundles' },
    bucketArgs: { versioning: { enabled: true } },
    bucketPolicyStatements: [
      {
        Sid: 'DenyInsecureTransport',
        Effect: 'Deny',
        Principal: '*',
        Action: 's3:*',
        Resource: pulumi.output('arn:aws:s3:::custom-bucket/*'),
        Condition: { Bool: { 'aws:SecureTransport': 'false' } },
      },
    ],
    originAccessIdentityComment: 'custom identity',
    lambdaRoleName: 'custom-role',
    lambdaRoleArgs: {
      permissionsBoundary: 'arn:aws:iam::123456789012:policy/boundary',
      managedPolicyArns: ['arn:aws:iam::123456789012:policy/signing'],
    },
    cloudfrontComment: 'custom cdn',
    cloudfrontArgs: {
      priceClass: 'PriceClass_100',
      webAclId: 'web-acl',
      restrictions: undefined,
      origins: pulumi.output([{ domainName: 'other.example.com', originId: 'other' }]),
      orderedCacheBehaviors: [
        {
          pathPattern: '/assets/*',
          targetOriginId: 'other',
          allowedMethods: ['GET', 'HEAD'],
          cachedMethods: ['GET', 'HEAD'],
          viewerProtocolPolicy: 'https-only',
          cachePolicyId: 'cache-policy',
        },
      ],
    },
  });
  const inputsOf = (type: string) => resources.find(resource => resource.type === type)!.inputs;

  expect(inputsOf('aws:s3/bucket:Bucket')).toMatchObject({
    bucket: 'custom-bucket',
    tags: { Resource: 'bundles' },
    versioning: { enabled: true },
  });
  const policy = JSON.parse(inputsOf('aws:s3/bucketPolicy:BucketPolicy').policy);
  expect(policy.Statement.map((statement: { Sid: string }) => statement.Sid)).toEqual([
    'AllowCloudfrontGetObject',
    'AllowCloudfrontListBuckets',
    'DenyInsecureTransport',
  ]);
  expect(policy.Statement[2].Resource).toBe('arn:aws:s3:::custom-bucket/*');
  expect(inputsOf('aws:cloudfront/originAccessIdentity:OriginAccessIdentity')).toMatchObject({
    comment: 'custom identity',
  });
  expect(inputsOf('aws:iam/role:Role')).toMatchObject({
    name: 'custom-role',
    assumeRolePolicy: '{}',
    permissionsBoundary: 'arn:aws:iam::123456789012:policy/boundary',
    managedPolicyArns: ['arn:aws:iam::123456789012:policy/signing'],
  });
  expect(inputsOf('aws:cloudfront/distribution:Distribution')).toMatchObject({
    comment: 'custom cdn',
    enabled: true,
    priceClass: 'PriceClass_100',
    webAclId: 'web-acl',
    restrictions: { geoRestriction: { restrictionType: 'none' } },
    origins: [
      {
        domainName: 'bucket.s3.amazonaws.com',
        s3OriginConfig: { originAccessIdentity: 'origin-access-identity/cloudfront/oai' },
      },
      { domainName: 'other.example.com', originId: 'other' },
    ],
    orderedCacheBehaviors: [{ pathPattern: '/assets/*', targetOriginId: 'other' }],
    defaultCacheBehavior: { lambdaFunctionAssociations: [{ eventType: 'origin-request' }] },
  });
});

it('merges function settings and role policy statements', async () => {
  const calls: pulumi.runtime.MockCallArgs[] = [];
  const resources = await createResources(
    {
      lambdaOriginRequest: {
        s3Bucket: 'code-bucket',
        s3Key: 'origin-request.zip',
        handler: undefined,
        memorySize: 256,
        skipDestroy: true,
      },
      lambdaPolicyStatements: [{ actions: ['kms:Sign'], resources: ['arn:aws:kms:key'] }],
    },
    calls
  );

  const lambda = resources.find(resource => resource.type === 'aws:lambda/function:Function')!;
  expect(lambda.inputs).toMatchObject({
    publish: true,
    handler: 'origin-request.handler',
    s3Bucket: 'code-bucket',
    s3Key: 'origin-request.zip',
    memorySize: 256,
    skipDestroy: true,
  });
  expect(lambda.inputs.code).toBeUndefined();
  const statements = calls.flatMap(call => call.inputs.statements ?? []);
  expect(statements).toContainEqual({ actions: ['kms:Sign'], resources: ['arn:aws:kms:key'] });
  expect(statements).toContainEqual(expect.objectContaining({ actions: ['s3:GetObject'] }));
});
