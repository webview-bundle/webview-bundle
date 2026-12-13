import { isRegExp } from 'es-toolkit/predicate';
import pm from 'picomatch';
import { coerceArray } from './coerce.js';

export function isPatternMatches(
  patterns: string | RegExp | Array<string | RegExp>,
  input: string | string[]
): boolean {
  const patternsArr = coerceArray(patterns);
  for (const pattern of patternsArr) {
    if (typeof pattern === 'string') {
      // picomatch throws on an empty pattern.
      if (pattern.length > 0 && pm.isMatch(input, pattern)) {
        return true;
      }
    }

    if (isRegExp(pattern)) {
      const matches = coerceArray(input).some(x => pattern.test(x));
      if (matches) {
        return true;
      }
    }
  }
  return false;
}
