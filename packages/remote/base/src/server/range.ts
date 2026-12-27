export interface ByteRange {
  start: number;
  /** Inclusive, as in the `content-range` header */
  end: number;
}

interface Params {
  headers: Headers;
  etag?: string;
  size: number;
}

/**
 * Resolves the `range` header of a request against the current representation.
 *
 * Returns `null` when the full representation has to be sent, which includes multiple ranges and
 * an `if-range` that no longer matches.
 */
export function resolveByteRange(request: Params): ByteRange | 'unsatisfiable' | null {
  const range = request.headers.get('range');
  const ifRange = request.headers.get('if-range');
  const etag = request.etag ?? request.headers.get('etag');

  if (range == null) {
    return null;
  }

  if (ifRange != null) {
    if (etag != null && ifRange !== etag) {
      return null;
    }

    if (etag?.startsWith('W/') === true) {
      return null;
    }
  }

  const rangeMatches = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (rangeMatches == null) {
    return null;
  }

  const [, first = '', last = ''] = rangeMatches;
  if (first === '') {
    if (last === '') {
      return null;
    }
    const length = Math.min(Number(last), request.size);
    return length === 0
      ? 'unsatisfiable'
      : {
          start: request.size - length,
          end: request.size - 1,
        };
  }

  const start = Number(first);
  const end = last === '' ? request.size - 1 : Math.min(Number(last), request.size - 1);

  if (last !== '' && Number(last) < start) {
    return null;
  }

  if (start >= request.size) {
    return 'unsatisfiable';
  }

  return {
    start,
    end,
  };
}
