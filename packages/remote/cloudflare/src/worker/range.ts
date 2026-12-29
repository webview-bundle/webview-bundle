import type { R2Bucket } from '@cloudflare/workers-types';
import { resolveByteRange } from '@wvb/remote-base/server';

export async function downloadRange(
  bucket: R2Bucket,
  key: string,
  request: Request
): Promise<Response | null> {
  const head = await bucket.head(key);
  if (head == null) {
    return null;
  }

  const range = resolveByteRange({
    headers: request.headers,
    etag: head.httpEtag,
    size: head.size,
  });
  if (range == null) {
    return null;
  }
  if (range === 'unsatisfiable') {
    return new Response(null, {
      status: 416,
      headers: {
        'content-range': `bytes */${head.size}`,
      },
    });
  }

  const length = range.end - range.start + 1;
  const object = await bucket.get(key, {
    range: {
      offset: range.start,
      length,
    },
    onlyIf: {
      etagMatches: head.etag,
    },
  });
  if (object == null || !('body' in object)) {
    return null;
  }

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('content-type', 'application/webview-bundle');
  headers.set('content-length', String(length));
  headers.set('content-range', `bytes ${range.start}-${range.end}/${head.size}`);
  headers.set('etag', head.httpEtag);
  headers.set('accept-ranges', 'bytes');

  return new Response(object.body, {
    status: 206,
    headers,
  });
}
