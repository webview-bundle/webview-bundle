import { fromFileUrl } from '@std/path';
import { errorFromNativePayload, WebviewBundleError } from './error.ts';
import {
  fetchChecksum,
  releaseAssetName,
  releaseAssetSuffixes,
  releaseBaseUrl,
  sha256Hex,
  VERSION,
} from './release.ts';

const SYMBOLS = {
  // Source. Disk/manifest ops run on the tokio runtime → nonblocking.
  wvb_source_new: { parameters: ['buffer'], result: 'pointer' },
  wvb_source_free: { parameters: ['pointer'], result: 'void' },
  wvb_source_list_bundles: { parameters: ['pointer'], result: 'pointer', nonblocking: true },
  wvb_source_list_builtin_bundles: {
    parameters: ['pointer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_source_list_remote_bundles: {
    parameters: ['pointer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_source_get_version: {
    parameters: ['pointer', 'buffer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_source_get_remote_staged_version: {
    parameters: ['pointer', 'buffer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_source_get_remote_previous_version: {
    parameters: ['pointer', 'buffer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_source_update_remote_version: {
    parameters: ['pointer', 'buffer', 'buffer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_source_update_remote_versions: {
    parameters: ['pointer', 'buffer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_source_stage_remote_bundle: {
    parameters: ['pointer', 'buffer', 'buffer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_source_stage_remote_bundles: {
    parameters: ['pointer', 'buffer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_source_resolve_filepath: {
    parameters: ['pointer', 'buffer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_source_get_builtin_bundle_filepath: {
    parameters: ['pointer', 'buffer', 'buffer'],
    result: 'pointer',
  },
  wvb_source_get_remote_bundle_filepath: {
    parameters: ['pointer', 'buffer', 'buffer'],
    result: 'pointer',
  },
  wvb_source_get_builtin_version_data: {
    parameters: ['pointer', 'buffer', 'buffer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_source_get_remote_version_data: {
    parameters: ['pointer', 'buffer', 'buffer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_source_fetch_bundle: {
    parameters: ['pointer', 'buffer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_source_fetch_builtin_bundle: {
    parameters: ['pointer', 'buffer', 'buffer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_source_fetch_remote_bundle: {
    parameters: ['pointer', 'buffer', 'buffer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_source_fetch_descriptor: {
    parameters: ['pointer', 'buffer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_source_load: { parameters: ['pointer', 'buffer'], result: 'pointer', nonblocking: true },
  wvb_source_unload: { parameters: ['pointer', 'buffer'], result: 'pointer' },
  wvb_source_remove_remote_bundle: {
    parameters: ['pointer', 'buffer', 'buffer', 'i8'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_source_remove_remote_bundles: {
    parameters: ['pointer', 'buffer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_source_prune_remote_bundle: {
    parameters: ['pointer', 'buffer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_source_prune_remote_bundles: {
    parameters: ['pointer', 'buffer'],
    result: 'pointer',
    nonblocking: true,
  },
  // Cancellation
  wvb_cancellation_new: { parameters: [], result: 'pointer' },
  wvb_cancellation_cancel: { parameters: ['pointer'], result: 'void' },
  wvb_cancellation_is_cancelled: { parameters: ['pointer'], result: 'u8' },
  wvb_cancellation_free: { parameters: ['pointer'], result: 'void' },
  // Protocol
  wvb_bundle_protocol_new: { parameters: ['pointer', 'buffer'], result: 'pointer' },
  wvb_proxy_protocol_new: { parameters: ['buffer'], result: 'pointer' },
  wvb_protocol_free: { parameters: ['pointer'], result: 'void' },
  wvb_protocol_handle: {
    parameters: ['pointer', 'buffer', 'buffer', 'buffer', 'buffer', 'usize'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_response_stream_next: { parameters: ['pointer'], result: 'pointer', nonblocking: true },
  wvb_response_stream_free: { parameters: ['pointer'], result: 'void' },
  // Remote
  wvb_remote_new: { parameters: ['buffer'], result: 'pointer' },
  wvb_remote_free: { parameters: ['pointer'], result: 'void' },
  wvb_remote_get_update: {
    parameters: ['pointer', 'buffer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_remote_download: {
    parameters: ['pointer', 'buffer', 'buffer', 'pointer'],
    result: 'pointer',
    nonblocking: true,
  },
  // Updater
  wvb_updater_new: { parameters: ['pointer', 'pointer', 'buffer', 'buffer'], result: 'pointer' },
  wvb_updater_free: { parameters: ['pointer'], result: 'void' },
  wvb_updater_get_update: {
    parameters: ['pointer', 'buffer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_updater_download: {
    parameters: ['pointer', 'buffer', 'buffer', 'pointer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_updater_install: {
    parameters: ['pointer', 'buffer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_updater_rollback: {
    parameters: ['pointer', 'buffer'],
    result: 'pointer',
    nonblocking: true,
  },
  // Bundle read/write (free fns). File I/O runs on the tokio runtime → nonblocking.
  wvb_read_bundle: { parameters: ['buffer'], result: 'pointer', nonblocking: true },
  wvb_read_bundle_from_bytes: { parameters: ['buffer', 'usize'], result: 'pointer' },
  wvb_write_bundle: { parameters: ['pointer', 'buffer'], result: 'pointer', nonblocking: true },
  wvb_write_bundle_to_bytes: { parameters: ['pointer'], result: 'pointer' },
  // Bundle handle (data already in memory → blocking).
  wvb_bundle_get_data: { parameters: ['pointer', 'buffer'], result: 'pointer' },
  wvb_bundle_header: { parameters: ['pointer'], result: 'pointer' },
  wvb_bundle_index: { parameters: ['pointer'], result: 'pointer' },
  wvb_bundle_free: { parameters: ['pointer'], result: 'void' },
  // BundleBuilder
  wvb_bundle_builder_new: { parameters: [], result: 'pointer' },
  wvb_bundle_builder_insert_entry: {
    parameters: ['pointer', 'buffer', 'buffer', 'usize', 'buffer', 'buffer', 'buffer'],
    result: 'pointer',
  },
  wvb_bundle_builder_remove_entry: { parameters: ['pointer', 'buffer'], result: 'pointer' },
  wvb_bundle_builder_contains_entry: { parameters: ['pointer', 'buffer'], result: 'pointer' },
  wvb_bundle_builder_entry_paths: { parameters: ['pointer'], result: 'pointer' },
  wvb_bundle_builder_build: { parameters: ['pointer', 'buffer'], result: 'pointer' },
  wvb_bundle_builder_free: { parameters: ['pointer'], result: 'void' },
  // BundleDescriptor (lazy reads reopen the file → nonblocking)
  wvb_descriptor_get_data: {
    parameters: ['pointer', 'buffer', 'buffer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_descriptor_header: { parameters: ['pointer'], result: 'pointer' },
  wvb_descriptor_index: { parameters: ['pointer'], result: 'pointer' },
  wvb_descriptor_free: { parameters: ['pointer'], result: 'void' },
  // LoadedDescriptor
  wvb_loaded_descriptor_get_data: {
    parameters: ['pointer', 'buffer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_loaded_descriptor_get_data_ranges: {
    parameters: ['pointer', 'buffer', 'buffer'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_loaded_descriptor_stream_data: {
    parameters: ['pointer', 'buffer', 'buffer', 'i64'],
    result: 'pointer',
    nonblocking: true,
  },
  wvb_loaded_descriptor_header: { parameters: ['pointer'], result: 'pointer' },
  wvb_loaded_descriptor_index: { parameters: ['pointer'], result: 'pointer' },
  wvb_loaded_descriptor_free: { parameters: ['pointer'], result: 'void' },
  wvb_entry_stream_remaining: { parameters: ['pointer'], result: 'pointer', nonblocking: true },
  wvb_entry_stream_next_part: { parameters: ['pointer'], result: 'pointer', nonblocking: true },
  wvb_entry_stream_free: { parameters: ['pointer'], result: 'void' },
  // Integrity (→ WvbResult). Pure hashing over bytes already in memory → blocking.
  wvb_compute_integrity: { parameters: ['buffer', 'buffer', 'usize'], result: 'pointer' },
  wvb_parse_integrity: { parameters: ['buffer'], result: 'pointer' },
  wvb_integrity_validate: {
    parameters: ['buffer', 'buffer', 'usize'],
    result: 'pointer',
  },
  // WvbResult accessors
  wvb_result_ok: { parameters: ['pointer'], result: 'u8' },
  wvb_result_json: { parameters: ['pointer'], result: 'pointer' },
  wvb_result_body_ptr: { parameters: ['pointer'], result: 'pointer' },
  wvb_result_body_len: { parameters: ['pointer'], result: 'usize' },
  wvb_result_free: { parameters: ['pointer'], result: 'void' },
} as const;

export type WvbLib = Deno.DynamicLibrary<typeof SYMBOLS>;

let lib: WvbLib | null = null;

/** Platform cdylib filename
 * - macOS : `libwvb_deno.dylib`
 * - Linux :`libwvb_deno.so` (Linux)
 * - Windows : `wvb_deno.dll` (Windows)
 */
export function libFileName(os: typeof Deno.build.os = Deno.build.os): string {
  switch (os) {
    case 'darwin':
      return 'libwvb_deno.dylib';
    case 'windows':
      return 'wvb_deno.dll';
    default:
      return 'libwvb_deno.so';
  }
}

function resolveLibFile(libPath: string | URL): string {
  const p = libPath instanceof URL ? fromFileUrl(libPath) : libPath;
  if (/\.(dylib|so|dll)$/i.test(p)) {
    return p;
  }
  return p.endsWith('/') || p.endsWith('\\') ? `${p}${libFileName()}` : `${p}/${libFileName()}`;
}

/**
 * Load the native library from an explicit path.
 */
export function loadLib(libPath: string | URL): WvbLib {
  lib ??= Deno.dlopen(resolveLibFile(libPath), SYMBOLS);
  return lib;
}

export interface LoadLibViaPlugOptions {
  /** Release base URL (a directory) */
  url?: string;
  /** Release version, used to build the default `url` */
  version?: string;
  /**
   * Verify the download against its release `.sha256` sidecar
   * @default true
   */
  integrity?: boolean;
}

/**
 * Download the platform cdylib from a release from github release.
 * Intended for development with `deno run` / library use where the dylib isn't bundled.
 * Packaged desktop apps should include the library installed by `@wvb/deno/install` instead.
 *
 * Requires `--allow-net --allow-read --allow-write --allow-env --allow-ffi`.
 */
// deno-lint-ignore require-await
export async function loadFromGitHub(options: LoadLibViaPlugOptions = {}): Promise<WvbLib> {
  if (lib != null) {
    return lib;
  }
  loadingPromise ??= loadFromGitHubInner(options).catch(e => {
    loadingPromise = null;
    throw e;
  });
  return loadingPromise;
}

async function loadFromGitHubInner(options: LoadLibViaPlugOptions): Promise<WvbLib> {
  const target = Deno.build.target;
  const base = `${(options.url ?? `${releaseBaseUrl(options.version ?? VERSION)}/`).replace(/\/+$/, '')}/`;
  const { download } = await import('@denosaurs/plug');
  const path = await download({
    name: 'wvb_deno',
    url: base,
    suffixes: releaseAssetSuffixes(),
  });
  if (options.integrity !== false) {
    const checksum = await fetchChecksum(base, releaseAssetName(target));
    const actual = await sha256Hex(await Deno.readFile(path));
    if (actual !== checksum) {
      await Deno.remove(path).catch(() => {});
      throw new Error(
        `wvb: checksum mismatch for ${releaseAssetName(target)}\n  expected ${checksum}\n  actual   ${actual}`
      );
    }
  }
  if (lib != null) {
    return lib;
  }
  lib = Deno.dlopen(path, SYMBOLS) as WvbLib;
  return lib;
}

let loadingPromise: Promise<WvbLib> | null = null;

export function getLib(): WvbLib {
  if (lib != null) {
    return lib;
  }
  // Reading env requires `--allow-env`; treat a denied/missing permission as "no override" rather
  // than crashing with a PermissionDenied.
  let env: string | undefined;
  try {
    env = Deno.env.get('WVB_DENO_LIB');
  } catch {
    env = undefined;
  }
  if (env != null && env.length > 0) {
    return loadLib(env);
  }
  throw new Error(
    'wvb: native library not loaded. Call loadLib(path), ' +
      'loadFromGitHub({ url }), or set WVB_DENO_LIB.'
  );
}

const encoder = new TextEncoder();

/** NUL-terminate a string for passing to a `*const c_char` parameter. */
export function cstr(value: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(`${value}\0`);
}

/**
 * Copy `len` bytes from a native pointer into a fresh JS-owned `Uint8Array`. Uses `copyInto` (not
 * `getArrayBuffer`) so the result never aliases Rust-owned memory.
 */
function copyBytes(ptr: Deno.PointerValue, len: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(len);
  if (len > 0 && ptr !== null) {
    new Deno.UnsafePointerView(ptr).copyInto(out);
  }
  return out;
}

/**
 * HTTP response returned by a protocol handler.
 *
 * The body comes in `chunk`, and unless `done`, in the parts `next()` returns after it (a body
 * larger than the protocol's part size). Use `bytes()` to read a body into memory as a whole, and
 * `close()` to release a streamed body that is not read to the end.
 *
 * ```ts
 * const response = await protocol.handle('get', 'bundle://app/video.mp4');
 * sink.write(response.chunk);
 * for (let part = await response.next(); part != null; part = await response.next()) {
 *   sink.write(part);
 * }
 * ```
 */
export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  /** The body if `done`; otherwise its first part, followed by the parts of `next()`. */
  chunk: Uint8Array<ArrayBuffer>;
  /** Whether `chunk` is known to hold the whole body. */
  done: boolean;
  /** Reads the next part of the body after `chunk`, or `null` once the body is finished. */
  next(): Promise<Uint8Array<ArrayBuffer> | null>;
  /** Reads the whole body into memory: `chunk` and the parts `next()` has not returned yet. */
  bytes(): Promise<Uint8Array<ArrayBuffer>>;
  /** Releases the rest of a streamed body without reading it. */
  close(): void;
}

const responseStreams = new FinalizationRegistry<bigint>(address => {
  const ptr = Deno.UnsafePointer.create(address);
  if (ptr !== null && lib !== null) {
    lib.symbols.wvb_response_stream_free(ptr);
  }
});

/** The rest of a streamed body: parts are read one at a time, and the native stream is freed once
 * it is finished, closed, or garbage collected. */
class ResponseStream {
  #ptr: Deno.PointerValue;
  #pending: Promise<unknown> = Promise.resolve();

  constructor(ptr: NonNullable<Deno.PointerValue>) {
    this.#ptr = ptr;
    responseStreams.register(this, Deno.UnsafePointer.value(ptr) as bigint, this);
  }

  next(): Promise<Uint8Array<ArrayBuffer> | null> {
    // The handle as it is now: a read asked for before `close()` still runs, and `close()` waits
    // for it.
    const ptr = this.#ptr;
    const part = this.#pending.then(() => this.#read(ptr));
    this.#pending = part.catch(() => {});
    return part;
  }

  async #read(ptr: Deno.PointerValue): Promise<Uint8Array<ArrayBuffer> | null> {
    if (ptr === null) {
      return null;
    }
    const l = getLib();
    try {
      const { json, body } = readResult(l, await l.symbols.wvb_response_stream_next(ptr));
      if (JSON.parse(json) === null) {
        this.close();
        return null;
      }
      return body;
    } catch (error) {
      this.close();
      throw error;
    }
  }

  close(): void {
    const ptr = this.#ptr;
    if (ptr === null) {
      return;
    }
    // The reads asked for before this may still run on a worker thread with the handle, so it's
    // freed once they are over.
    this.#ptr = null;
    responseStreams.unregister(this);
    this.#pending = this.#pending.then(() => getLib().symbols.wvb_response_stream_free(ptr));
  }
}

/** A decoded data-API result: parsed JSON payload + optional body bytes. */
export interface WvbResultData {
  json: string;
  body: Uint8Array<ArrayBuffer>;
}

/**
 * Read a `WvbResult` pointer, then free it. Throws (with the native message) when the result is an
 * error. On success returns the raw JSON string + body bytes for the caller to parse.
 */
export function readResult(l: WvbLib, resultPtr: Deno.PointerValue): WvbResultData {
  if (resultPtr === null) {
    throw new WebviewBundleError('null_handle', 'wvb: native call returned a null result');
  }
  try {
    const ok = l.symbols.wvb_result_ok(resultPtr) !== 0;
    const jsonPtr = l.symbols.wvb_result_json(resultPtr);
    const text = jsonPtr === null ? '' : new Deno.UnsafePointerView(jsonPtr).getCString();
    if (!ok) {
      throw errorFromNativePayload(text);
    }
    const len = Number(l.symbols.wvb_result_body_len(resultPtr));
    const body = copyBytes(l.symbols.wvb_result_body_ptr(resultPtr), len);
    return { json: text, body };
  } finally {
    l.symbols.wvb_result_free(resultPtr);
  }
}

/**
 * Read a result that carries a native handle: on success the JSON is the handle's address as a
 * decimal string (a pointer can exceed a JS-safe integer), rebuilt here into a `Deno.PointerValue`.
 * A failed result throws via {@link readResult}, so the reason survives — unlike a bare null return.
 */
export function readHandle(
  l: WvbLib,
  resultPtr: Deno.PointerValue
): NonNullable<Deno.PointerValue> {
  const { json } = readResult(l, resultPtr);
  const handle = Deno.UnsafePointer.create(BigInt(JSON.parse(json) as string));
  if (handle === null) {
    throw new WebviewBundleError('null_handle', 'wvb: native returned a null handle');
  }
  return handle;
}

/**
 * Read a protocol response: `{ status, headers }` + body bytes. A failed request throws (see
 * {@link readResult}) instead of answering, so hosts decide what response an error becomes.
 */
export function readResponse(l: WvbLib, resultPtr: Deno.PointerValue): HttpResponse {
  const { json, body: chunk } = readResult(l, resultPtr);
  const { status, headers, stream } = JSON.parse(json) as {
    status: number;
    headers: Record<string, string>;
    stream: string | null;
  };
  const ptr = stream != null ? Deno.UnsafePointer.create(BigInt(stream)) : null;
  const rest = ptr !== null ? new ResponseStream(ptr) : null;
  return {
    status,
    headers,
    chunk,
    done: rest === null,
    next: () => rest?.next() ?? Promise.resolve(null),
    async bytes() {
      if (rest === null) {
        return chunk;
      }
      const parts = [chunk];
      let len = chunk.length;
      for (let part = await rest.next(); part != null; part = await rest.next()) {
        parts.push(part);
        len += part.length;
      }
      const out = new Uint8Array(len);
      let at = 0;
      for (const part of parts) {
        out.set(part, at);
        at += part.length;
      }
      return out;
    },
    close: () => rest?.close(),
  };
}

/** The JSON payload of a blocking data call. */
export function readJson<T>(resultPtr: Deno.PointerValue): T {
  return JSON.parse(readResult(getLib(), resultPtr).json) as T;
}

/** The JSON payload of a nonblocking data call. */
export async function readJsonAsync<T>(pending: Promise<Deno.PointerValue>): Promise<T> {
  return readJson<T>(await pending);
}

/** The handle a nonblocking constructor call returns. */
export async function readHandleAsync(
  pending: Promise<Deno.PointerValue>
): Promise<NonNullable<Deno.PointerValue>> {
  return readHandle(getLib(), await pending);
}

/** A live handle, or the "already freed" error naming what was freed. */
export function requireHandle(
  ptr: Deno.PointerValue,
  what: string
): NonNullable<Deno.PointerValue> {
  if (ptr === null) {
    throw new WebviewBundleError('null_handle', `wvb: ${what} has been freed`);
  }
  return ptr;
}
