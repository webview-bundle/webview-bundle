import { removeRemoteOutputs } from 'wvb-playground-tools';
import { run } from 'wvb-playground-tools/run';

run('cdk', ['destroy', '--force']);
await removeRemoteOutputs('aws-with-cdk');
