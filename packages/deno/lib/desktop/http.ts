import type { HttpResponse } from '../mod.ts';

/** Statuses the `Response` constructor rejects a body for — e.g. a proxied `304 Not Modified`. */
const NULL_BODY_STATUS: ReadonlySet<number> = new Set([101, 103, 204, 205, 304]);

export function toResponse(resp: HttpResponse): Response {
  const headers = new Headers();
  for (const [name, value] of Object.entries(resp.headers)) {
    headers.set(name, value);
  }
  if (NULL_BODY_STATUS.has(resp.status)) {
    resp.close();
    return new Response(null, { status: resp.status, headers });
  }
  if (resp.done) {
    return new Response(resp.chunk, { status: resp.status, headers });
  }
  // A streamed body is read from the bundle as the client consumes it, so only about a part of it
  // is held in memory at a time.
  const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      if (resp.chunk.length > 0) {
        controller.enqueue(resp.chunk);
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
      resp.close();
    },
  });
  return new Response(body, { status: resp.status, headers });
}
