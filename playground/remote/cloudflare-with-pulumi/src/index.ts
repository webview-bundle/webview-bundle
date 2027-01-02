import * as pulumi from '@pulumi/pulumi';
import { WvbRemoteProvider } from '@wvb/remote-cloudflare/pulumi';

const config = new pulumi.Config();
const name = config.require('name');

const remote = new WvbRemoteProvider('remote', {
  accountId: config.require('accountId'),
  bucket: { name },
  kv: { title: name },
  worker: { name, subdomain: { enabled: true, previewsEnabled: false } },
});

export const bucket = remote.bucketName;
export const kvNamespaceId = remote.kvNamespaceId;
