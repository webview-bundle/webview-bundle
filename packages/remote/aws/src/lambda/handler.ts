import { handle } from '@hono/lambda-edge';
import type { CloudFrontRequestEvent, CloudFrontRequestResult, Context, Handler } from 'aws-lambda';
import { type WebviewBundleRemoteConfig, wvbRemote } from './remote.js';

export type WebviewBundleRemoteHandler = Handler<CloudFrontRequestEvent, CloudFrontRequestResult>;

export function webviewBundleRemoteHandler(
  config: WebviewBundleRemoteConfig
): WebviewBundleRemoteHandler {
  const handler = handle(wvbRemote(config)) as (
    event: CloudFrontRequestEvent,
    context: Context
  ) => Promise<CloudFrontRequestResult>;

  // Lambda may stop the invocation once its callback is called, before the callbacks of the
  // configuration settle. Without it, a forwarded request is only returned.
  return (event, context) => handler(event, context);
}
