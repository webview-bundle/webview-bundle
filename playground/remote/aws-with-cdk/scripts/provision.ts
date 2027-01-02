import fs from 'node:fs/promises';
import { writeRemoteOutputs } from 'wvb-playground-tools';
import { run } from 'wvb-playground-tools/run';
import { getResourceName } from 'wvb-playground-tools/stage';

const CDK_OUTPUTS_FILE = '.cdk-outputs.json';

run('cdk', ['deploy', '--require-approval', 'never', '--outputs-file', CDK_OUTPUTS_FILE]);

const stacks = JSON.parse(await fs.readFile(CDK_OUTPUTS_FILE, 'utf8'));
const { Bucket, Region, Endpoint } = stacks[await getResourceName('cdk')];
await writeRemoteOutputs('aws-with-cdk', {
  type: 'aws',
  baseUrl: Endpoint,
  bucket: Bucket,
  region: Region,
});
