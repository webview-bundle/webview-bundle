import { type Context, type Env, Hono, type Schema } from 'hono';
import type { BlankEnv, BlankSchema } from 'hono/types';
import { generateUpdateDataETag } from '../etag.js';
import { stringifyUpdateData } from '../utils.js';
import type { AccessConfig, AccessContext, Config, ErrorContext } from './config.js';
import { Exception } from './exception.js';
import { parseRuntimeVersion } from './runtime.js';
import { parseExpectSignatureHeader, serializeSignature } from './signature.js';
import { isHTTPResponseError, matchesIfNoneMatch } from './utils.js';

const UPDATE_PROTOCOL_VERSION = '1';

export function buildServer<
  E extends Env = BlankEnv,
  S extends Schema = BlankSchema,
  BasePath extends string = '/',
>(config: Config<E, S, BasePath>): Hono<E, S, BasePath> {
  const {
    getUpdate,
    download,
    app = new Hono<E, S, BasePath>(),
    signaturePolicy = 'optional',
    disableIfNoneMatch = false,
    handleException,
    handleError,
    onError = defaultOnError,
    access = true,
  } = config;

  const shouldConfigureAccess = access !== false;
  let forwardedRequests: WeakSet<Request> | null = null;

  if (shouldConfigureAccess) {
    forwardedRequests = new WeakSet<Request>();

    app.use('*', async (c, next) => {
      const start = performance.now();
      await next();

      const log = (typeof access === 'object' ? access.log : undefined) ?? defaultAccessLog;
      const context: AccessContext<E> = {
        context: c,
        status: forwardedRequests?.has(c.req.raw) === true ? undefined : c.res.status,
        duration: performance.now() - start,
      };
      const logging = runAccessLog(log, context);

      const executionCtx = getExecutionCtx(c);
      if (typeof executionCtx?.waitUntil === 'function') {
        executionCtx.waitUntil(logging);
      } else {
        await logging;
      }
    });
  }

  app.onError(async (error, c) => {
    if (error instanceof Exception) {
      let customResponse: Response | undefined;

      try {
        customResponse = await handleException?.({
          context: c,
          exception: error,
        });
      } catch (e) {
        console.error(e);
      }

      return customResponse ?? error.getResponse();
    }

    if (isHTTPResponseError(error)) {
      return error.getResponse();
    }

    const e = error as Error;
    const ctx: ErrorContext<E> = { context: c, error: e };
    try {
      await onError(ctx);
    } catch (e) {
      console.error(e);
    }

    try {
      const customResponse = await handleError?.(ctx);

      if (customResponse != null) {
        return customResponse;
      }
    } catch (e) {
      console.error(e);
    }

    return c.json({ message: 'Internal server error' }, 500);
  });

  app.get('/update', async c => {
    const protocolVersion = c.req.header('wvb-update-protocol-version');
    if (protocolVersion !== UPDATE_PROTOCOL_VERSION) {
      throw new Exception('unsupported_update_protocol_version', {
        requestedProtocolVersion: protocolVersion,
      });
    }

    const channel = c.req.header('wvb-update-channel');
    const update = await getUpdate({
      context: c,
      runtimeVersion: parseRuntimeVersion(c.req.header('wvb-runtime-version')),
      channel,
    });

    if (update == null) {
      return c.body(null, 204);
    }

    const expectSignature = parseExpectSignatureHeader(c.req.header('wvb-expect-signature'));
    const signature = update.signatures.find(
      x => x.id === expectSignature?.keyId && x.alg === expectSignature?.alg
    );
    const isMissing =
      signaturePolicy === 'strict'
        ? signature == null
        : signaturePolicy === 'optional'
          ? expectSignature != null && signature == null
          : false;
    if (isMissing) {
      throw new Exception('missing_expect_signature', null);
    }

    const etag = update.etag ?? generateUpdateDataETag(update.data);
    c.header('etag', etag);

    if (!disableIfNoneMatch) {
      const ifNoneMatch = c.req.header('if-none-match');
      if (ifNoneMatch != null && matchesIfNoneMatch(ifNoneMatch, etag)) {
        return c.body(null, 304);
      }
    }

    c.header('content-type', 'application/json; charset=UTF-8');
    if (signature != null) {
      c.header('wvb-signature', serializeSignature(signature));
    }

    // Important: The response sent to the client must contain the same raw values as
    // the response data used for the signature.
    return c.body(stringifyUpdateData(update.data), 200);
  });

  app.get('/bundles/:name/:version', async c => {
    const bundleName = c.req.param('name')!;
    const version = c.req.param('version')!;

    const response = await download({
      context: c,
      bundleName,
      version,
    });

    if (response == null) {
      forwardedRequests?.add(c.req.raw);
      return c.body(null);
    }

    return response;
  });

  return app;
}

function defaultOnError<E extends Env = any>(ctx: ErrorContext<E>): void {
  console.error(ctx.error);
}

async function runAccessLog<E extends Env>(
  log: AccessConfig<E>['log'],
  ctx: AccessContext<E>
): Promise<void> {
  try {
    await log?.(ctx);
  } catch (e) {
    console.error(e);
  }
}

function defaultAccessLog<E extends Env = any>({
  context,
  status,
  duration,
}: AccessContext<E>): void {
  console.log(
    JSON.stringify({
      method: context.req.method,
      path: new URL(context.req.url).pathname,
      status,
      duration,
    })
  );
}

function getExecutionCtx(c: Context): Context['executionCtx'] | undefined {
  try {
    // Get safely execution context, because hono throws exception when 'executionCtx' is not provided.
    return c.executionCtx;
  } catch {
    return undefined;
  }
}
