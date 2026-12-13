import fs from 'node:fs/promises';
import path from 'node:path';
import type { CompressionConfig, HeadersConfig, IgnoreConfig } from '@wvb/config';
import { type Bundle, BundleBuilder, type Compression, writeBundle } from '@wvb/node';
import { filterAsync, isNotNil } from 'es-toolkit';
import pm from 'picomatch';
import { glob } from 'tinyglobby';
import { c } from '../console.js';
import { formatByteLength } from '../format.js';
import { pathExists, toAbsolutePath, withWvbExtension } from '../fs.js';
import { isLogLevelAtLeast, type Logger, type LogLevel } from '../log.js';
import { isPatternMatches } from '../utils/matches.js';
import { ApiError } from './error.js';

export interface PackParams {
  srcDir: string;
  /**
   * Output path for the archive, relative to `cwd` (or absolute).
   * The ".wvb" extension is appended automatically when omitted.
   */
  outFile: string;
  ignores?: IgnoreConfig[];
  headers?: HeadersConfig[];
  compression?: CompressionConfig[];
  write?: boolean;
  overwrite?: boolean;
  cwd?: string;
  logLevel?: LogLevel;
  logger?: Logger;
}

export interface PackResult {
  outFilePath: string;
  bundle: Bundle;
}

/**
 * Create Webview Bundle archive.
 */
export async function pack(params: PackParams): Promise<PackResult> {
  const {
    srcDir: srcDirInput,
    outFile: outFileInput,
    ignores,
    headers,
    compression: compressionConfig,
    write = true,
    overwrite = true,
    cwd = process.cwd(),
    logLevel = 'info',
    logger,
  } = params;
  const srcDir = toAbsolutePath(srcDirInput, cwd);
  const allFiles = await glob('**/*', {
    cwd: srcDir,
    onlyFiles: true,
    dot: true,
    debug: isLogLevelAtLeast(logLevel, 'debug'),
  });
  const ignoreInputs = ignores?.filter(isNotNil);
  const files = await filterAsync(allFiles, async file => {
    if (ignoreInputs == null || ignoreInputs.length === 0) {
      return true;
    }
    const ignored = await isFileIgnored(file, ignoreInputs);
    if (ignored) {
      logger?.debug(`File ignored: ${file}`);
    }
    return !ignored;
  });
  if (files.length === 0) {
    const message = 'No files to pack bundle';
    logger?.error(message);
    throw new ApiError(message);
  }
  logger?.info(`Target ${files.length} files:`);

  const builder = new BundleBuilder();
  const headersInput = headers?.filter(isNotNil);
  const compressionInput = [...(compressionConfig ?? [])];
  compressionInput.unshift('lz4');

  for (const file of files) {
    const filepath = path.join(srcDir, file);
    const data = await fs.readFile(filepath);
    logger?.info(`- ${c.info(file)} ${c.bytes(formatByteLength(data.byteLength))}`);

    const headers =
      headersInput != null ? await resolveHeadersConfig(file, headersInput) : undefined;
    const compression = await resolveCompressionConfig(file, compressionInput);

    builder.insertEntry(withSlash(file), data, undefined, headers, compression);
  }

  const outFilePath = withWvbExtension(toAbsolutePath(outFileInput, cwd));
  const displayOutFile = path.relative(cwd, outFilePath);

  const bundle = builder.build();

  if (!write) {
    return { outFilePath, bundle };
  }

  if (!overwrite) {
    if (await pathExists(outFilePath)) {
      const message = `Outfile already exists: ${c.bold(c.error(displayOutFile))}`;
      logger?.error(message);
      throw new ApiError(message);
    }
  }

  await fs.mkdir(path.dirname(outFilePath), { recursive: true });
  const size = await writeBundle(bundle, outFilePath);
  logger?.info(
    `Output: ${c.bold(c.success(displayOutFile))} ${c.bytes(formatByteLength(Number(size)))}`
  );

  return { outFilePath, bundle };
}

async function isFileIgnored(file: string, ignoreInputs: IgnoreConfig[]): Promise<boolean> {
  if (ignoreInputs.length === 0) {
    return false;
  }
  for (const ignoreInput of ignoreInputs) {
    if (typeof ignoreInput === 'function') {
      if (await ignoreInput(file)) {
        return true;
      }
      continue;
    }
    if (Array.isArray(ignoreInput) && isPatternMatches(ignoreInput, file)) {
      return true;
    }
  }
  return false;
}

async function resolveHeadersConfig(
  file: string,
  headerInputs: HeadersConfig[]
): Promise<Record<string, string> | undefined> {
  if (headerInputs.length === 0) {
    return undefined;
  }
  let headers = new Headers();
  for (const headerInput of headerInputs) {
    if (typeof headerInput === 'function') {
      const init = await headerInput(file);
      if (init != null) {
        headers = new Headers(init);
      }
    }
    const normalizedInput = Array.isArray(headerInput)
      ? headerInput
      : typeof headerInput === 'object' && headerInput != null
        ? Object.entries(headerInput)
        : [];
    for (const [pattern, init] of normalizedInput) {
      if (pm.isMatch(file, pattern)) {
        const appendHeaders = new Headers(init);
        for (const [key, value] of appendHeaders.entries()) {
          headers.set(key, value);
        }
      }
    }
  }
  const entries = [...headers.entries()];
  if (entries.length === 0) {
    return undefined;
  }
  return Object.fromEntries(entries);
}

async function resolveCompressionConfig(
  file: string,
  compressionInput: CompressionConfig[]
): Promise<Compression | undefined> {
  // Last config will be overwritten.
  const compressions = [...compressionInput].reverse();

  for (const compression of compressions) {
    if (typeof compression === 'function') {
      const result = await compression(file);
      if (result != null) {
        return result;
      }
      continue;
    }
    if (Array.isArray(compression)) {
      const target = compression.findLast(x => isPatternMatches(x[0], file));
      if (target != null) {
        return target[1];
      }
      continue;
    }
    if (typeof compression === 'object') {
      const target = Object.entries(compression).findLast(([x]) => isPatternMatches(x, file));
      if (target != null) {
        return target[1];
      }
      continue;
    }

    if (compression != null) {
      return compression;
    }
  }

  return undefined;
}

function withSlash(file: string): string {
  return file.startsWith('/') ? file : `/${file}`;
}
