import { Buffer } from 'node:buffer';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import type {
  BundleProtocolOptions,
  HttpMethod,
  HttpResponse,
  Source,
  UriBundleResolver,
  UriPathResolver,
} from '@wvb/node';
import type { Protocol as ElectronProtocol, Privileges } from 'electron';
import { app, protocol as electronProtocol } from 'electron';
import { wvbNode } from './native.js';
import { makeError, uploadDataBody } from './utils.js';

export type {
  BundleProtocolOptions,
  HostnameSegment,
  UriBundleResolver,
  UriPathResolver,
} from '@wvb/node';

/** Handles one Fetch-compatible request for a registered protocol. */
export interface ProtocolHandler {
  /** Produces the protocol response. */
  handle(req: Request): Promise<Response>;
}

/** Options shared by bundle and proxy protocol registrations. */
export interface ProtocolOptions {
  /** Electron protocol registry to use. Defaults to Electron's global registry. */
  protocol?: () => ElectronProtocol;
  /** Privileges merged with the secure defaults for this scheme. */
  privileges?: Privileges;
  /**
   * Builds the response when the handler throws (default: `500` with the error message). The error
   * carries a `WebviewBundleErrorCode` when it comes from the bundle itself, so it can be routed by code.
   *
   * @example
   * ```typescript
   * import { isWebviewBundleError } from '@wvb/electron';
   *
   * errorResponse: e =>
   *   isWebviewBundleError(e) && e.code === 'core.checksum_mismatch'
   *     ? new Response('bundle corrupted', { status: 502 })
   *     : new Response(e.message, { status: 500 });
   * ```
   */
  errorResponse?: (e: Error) => Response;
}

/** Context provided when a protocol handler is lazily constructed. */
export interface ProtocolHandlerBuildContext {
  /** Source from which the handler reads bundles. */
  source: Source;
}
/** Lazily constructs a protocol handler after Electron is ready. */
export type ProtocolHandlerBuild = (
  ctx: ProtocolHandlerBuildContext
) => ProtocolHandler | Promise<ProtocolHandler>;

/** A scheme, handler, and registration options managed by Webview Bundle. */
export interface Protocol {
  /** URI scheme without `://`. */
  scheme: string;
  /** Ready handler or async factory for one. */
  handler: ProtocolHandler | ProtocolHandlerBuild;
  /** Optional Electron registration settings. */
  options?: ProtocolOptions;
}

const DEFAULT_PRIVILEGES: Privileges = {
  standard: true,
  secure: true,
  bypassCSP: true,
  allowServiceWorkers: true,
  supportFetchAPI: true,
  corsEnabled: true,
  stream: true,
  codeCache: true,
};

/**
 * Register webview protocol into electron protocol so the registered scheme can be handled.
 */
export async function registerProtocol(protocol: Protocol, source: Source): Promise<void> {
  const { scheme, handler, options = {} } = protocol;
  const { protocol: getProtocol, privileges, errorResponse } = options;

  electronProtocol.registerSchemesAsPrivileged([
    {
      scheme,
      privileges: { ...DEFAULT_PRIVILEGES, ...privileges },
    },
  ]);

  await app.whenReady();
  const h = typeof handler === 'function' ? await handler({ source }) : handler;
  const p = getProtocol?.() ?? electronProtocol;

  const defaultErrorResponse = (e: Error) => {
    return new Response(e.message, { status: 500 });
  };

  if (typeof p.handle === 'function') {
    p.handle(scheme, async request => {
      const response = await h.handle(request).catch(e => {
        const error = makeError(e);
        const resp = errorResponse?.(error) ?? defaultErrorResponse(error);
        return resp;
      });
      return response;
    });
  } else {
    // support for electron < 25
    p.registerStreamProtocol(scheme, async (req, callback) => {
      const request = new Request(req.url, {
        method: req.method,
        headers: req.headers,
        body: uploadDataBody(req),
      });

      const response = await h.handle(request).catch(e => {
        const error = makeError(e);
        const resp = errorResponse?.(error) ?? defaultErrorResponse(error);
        return resp;
      });

      callback({
        statusCode: response.status,
        headers: normalizeHeaders(response.headers),
        data: Readable.from((response.body as NodeReadableStream | null) ?? []),
      });
    });
  }
}

type Hosts = Record<string, string>;

/**
 * Resolves the proxy target for a request uri (`null` to not proxy). The path and query of the
 * request are appended to whatever it returns.
 */
export type ProxyResolver = (uri: string) => Promise<string | null>;

/** Either a host → target mapping, or a resolver called with each request uri — never both. */
export type ProxyProtocolConfig = ProtocolOptions &
  (
    | {
        /** Host → target url mapping, or a function returning one, evaluated when the handler is built. */
        hosts: Hosts | (() => Hosts | Promise<Hosts>);
        resolver?: never;
      }
    | {
        /** Called with each request uri, for routing that depends on the request. */
        resolver: ProxyResolver;
        hosts?: never;
      }
  );

/** Proxy the scheme to another server (a dev server with hot reload). */
export function proxyProtocol(scheme: string, config: ProxyProtocolConfig): Protocol {
  const { hosts, resolver, ...options } = config;
  const protocol: Protocol = {
    scheme,
    handler: async () => {
      const proxy = new wvbNode.ProxyProtocol(
        resolver ?? (typeof hosts === 'function' ? await hosts() : (hosts as Hosts))
      );
      return {
        handle: async req => {
          const method = req.method.toLowerCase() as HttpMethod;
          const resp = await proxy.handle(
            method,
            req.url,
            normalizeHeaders(req.headers),
            await readBody(req)
          );
          return makeResponse(resp);
        },
      };
    },
    options,
  };
  return protocol;
}

/** The request body, or `undefined` when it has none — a proxied POST/PUT/PATCH carries one. */
async function readBody(req: Request): Promise<Buffer | undefined> {
  if (req.body == null) {
    return undefined;
  }
  const body = Buffer.from(await req.arrayBuffer());
  return body.byteLength > 0 ? body : undefined;
}

export interface BundleProtocolConfig extends ProtocolOptions, BundleProtocolOptions {
  /**
   * How the bundle name is resolved from the request uri (default: the first hostname segment,
   * e.g. `app://my-app/index.html` -> bundle "my-app").
   */
  bundleResolver?: UriBundleResolver;
  /**
   * How the file path in the bundle is resolved from the request uri (default: `'directory_index'`,
   * i.e. `/about` -> `/about/index.html`).
   */
  pathResolver?: UriPathResolver;
  /**
   * The size of the parts a response body is read in, about (default: 1 MiB). A body that fits in
   * one part is sent whole; a larger one is streamed from the bundle file part by part instead of
   * read into memory.
   */
  partSize?: number;
  /**
   * The most bytes a response to a range request holds (default: no limit). A longer range is
   * answered with its start, up to this length, and a media player requests the rest as it needs it.
   */
  maxRangeLength?: number;
}

/** Creates a protocol that serves files from the configured bundle source. */
export function bundleProtocol(scheme: string, config: BundleProtocolConfig = {}): Protocol {
  const { bundleResolver, pathResolver, partSize, maxRangeLength, ...options } = config;
  const protocol: Protocol = {
    scheme,
    handler: ({ source }) => {
      const bundle = new wvbNode.BundleProtocol(source, {
        bundleResolver,
        pathResolver,
        partSize,
        maxRangeLength,
      });
      return {
        handle: async req => {
          const method = req.method.toLowerCase() as HttpMethod;
          const resp = await bundle.handle(method, req.url, normalizeHeaders(req.headers));
          return makeResponse(resp);
        },
      };
    },
    options,
  };
  return protocol;
}

function normalizeHeaders(headers: Headers): Record<string, string> {
  const map: Record<string, string> = {};
  for (const [key, value] of headers.entries()) {
    map[key] = value;
  }
  return map;
}

/** Statuses the `Response` constructor rejects a body for — e.g. a proxied `304 Not Modified`. */
const NULL_BODY_STATUS: ReadonlySet<number> = new Set([101, 103, 204, 205, 304]);

function makeResponse(resp: HttpResponse): Response {
  const { status } = resp;
  const headers = new Headers();
  for (const [key, value] of Object.entries(resp.headers)) {
    headers.set(key, value);
  }
  if (NULL_BODY_STATUS.has(status)) {
    return new Response(null, { status, headers });
  }
  const chunk = resp.chunk;
  if (resp.done) {
    return new Response(chunk as any, { status, headers });
  }
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      if (chunk.length > 0) {
        controller.enqueue(chunk);
      }
    },
    async pull(controller) {
      const part = await resp.next();
      if (part == null) {
        controller.close();
      } else {
        controller.enqueue(part);
      }
    },
    cancel() {
      return resp.close();
    },
  });
  return new Response(body, { status, headers });
}
