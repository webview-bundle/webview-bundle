import * as pulumi from '@pulumi/pulumi';
import { WvbRemoteProvider } from '@wvb/remote-aws/pulumi';

const config = new pulumi.Config();
const name = config.require('name');

export const region = new pulumi.Config('aws').require('region');

const remote = new WvbRemoteProvider('remote', {
  name,
  region,
  bucketName: name,
  bucketForceDestroy: true,
});

export const bucket = remote.bucketName;
export const baseUrl = pulumi.interpolate`https://${remote.cloudfrontDistributionDomainName}`;
