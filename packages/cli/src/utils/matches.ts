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

    if (isRegExp(pattern) && coerceArray(input).some(x => testRegExp(pattern, x))) {
      return true;
    }
  }
  return false;
}

/** `pattern.test(input)` from the start of `input`: a global or sticky RegExp otherwise goes on
 * from where its last match ended, so it would match every other file. */
function testRegExp(pattern: RegExp, input: string): boolean {
  pattern.lastIndex = 0;
  const matched = pattern.test(input);
  pattern.lastIndex = 0;
  return matched;
}
