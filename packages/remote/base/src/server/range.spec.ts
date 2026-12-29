import { describe, expect, it } from 'vitest';
import { resolveByteRange } from './range.js';

describe('resolveByteRange', () => {
  it('resolves a single range', () => {
    const headers = new Headers({ range: 'bytes=4-' });
    expect(resolveByteRange({ headers, size: 10 })).toEqual({ start: 4, end: 9 });

    headers.set('range', 'bytes=4-6');
    expect(resolveByteRange({ headers, size: 10 })).toEqual({ start: 4, end: 6 });

    headers.set('range', 'bytes=4-99');
    expect(resolveByteRange({ headers, size: 10 })).toEqual({ start: 4, end: 9 });

    headers.set('range', 'bytes=-3');
    expect(resolveByteRange({ headers, size: 10 })).toEqual({ start: 7, end: 9 });
  });

  it('rejects a range outside of the file', () => {
    const headers = new Headers({ range: 'bytes=10-' });
    expect(resolveByteRange({ headers, size: 10 })).toEqual('unsatisfiable');

    headers.set('range', 'bytes=-0');
    expect(resolveByteRange({ headers, size: 10 })).toEqual('unsatisfiable');
  });

  it('returns null if range header is invalid', () => {
    const headers = new Headers();
    expect(resolveByteRange({ headers, size: 10 })).toEqual(null);

    headers.set('range', 'bytes=-');
    expect(resolveByteRange({ headers, size: 10 })).toEqual(null);

    headers.set('range', 'bytes=0-1,4-5');
    expect(resolveByteRange({ headers, size: 10 })).toEqual(null);

    headers.set('range', 'invalid');
    expect(resolveByteRange({ headers, size: 10 })).toEqual(null);
  });

  it('requires a matching strong etag when if-range is given', () => {
    const headers = new Headers({ range: 'bytes=4-', 'if-range': '"foo"' });
    expect(resolveByteRange({ headers, etag: '"foo"', size: 10 })).toEqual({ start: 4, end: 9 });
    expect(resolveByteRange({ headers, etag: '"bar"', size: 10 })).toEqual(null);

    headers.set('if-range', 'W/"foo"');
    expect(resolveByteRange({ headers, etag: 'W/"foo"', size: 10 })).toEqual(null);
  });

  it('returns null when if-range is given without a current etag', () => {
    const headers = new Headers({ range: 'bytes=4-', 'if-range': '"foo"' });
    expect(resolveByteRange({ headers, size: 10 })).toEqual(null);

    headers.set('etag', '"foo"');
    expect(resolveByteRange({ headers, size: 10 })).toEqual(null);
  });
});
