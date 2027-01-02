import { WebviewBundleRemote } from '@wvb/remote-aws/cdk';
import { App, CfnOutput, RemovalPolicy, Stack } from 'aws-cdk-lib';
import { getResourceName } from 'wvb-playground-tools/stage';

const REGION = 'us-east-1';

const name = await getResourceName('cdk');
const app = new App();
const stack = new Stack(app, 'Playground', {
  stackName: name,
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: REGION },
});
const remote = new WebviewBundleRemote(stack, 'Remote', {
  bucketName: name,
  bucketProps: { removalPolicy: RemovalPolicy.DESTROY, autoDeleteObjects: true },
});

new CfnOutput(stack, 'Bucket', { value: remote.bucket.bucketName });
new CfnOutput(stack, 'Region', { value: REGION });
new CfnOutput(stack, 'Endpoint', { value: remote.endpoint });
app.synth();
