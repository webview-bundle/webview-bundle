const REQUIRED_CACHE_HEADERS = [
  'wvb-update-protocol-version',
  'wvb-runtime-version',
  'wvb-update-channel',
  'wvb-expect-signature',
  'if-none-match',
];

/** Adds headers to the cache key, which are also forwarded to the origin request handler. */
export function mergeCacheHeaders(added: readonly string[] = []): string[] {
  const headers = new Map(REQUIRED_CACHE_HEADERS.map(header => [header, header]));
  for (const header of added) {
    const name = header.toLowerCase();
    if (name === 'host' || name === '*') {
      throw new Error(
        `"${header}" cannot be a cache header because S3 rejects requests with the viewer host.`
      );
    }
    if (!headers.has(name)) {
      headers.set(name, header);
    }
  }
  return [...headers.values()];
}
