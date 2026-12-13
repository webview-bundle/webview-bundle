import { describe, expect, it } from 'vitest';
import { isPatternMatches } from './matches.js';

describe('isPatternMatches', () => {
  it('matches globs and regular expressions', () => {
    expect(isPatternMatches('**/*.js', 'a/b.js')).toBe(true);
    expect(isPatternMatches(/\.js$/, 'a/b.js')).toBe(true);
    expect(isPatternMatches(['**/*.css', /\.map$/], 'a/b.js')).toBe(false);
  });

  it('checks the patterns after a regular expression that does not match', () => {
    expect(isPatternMatches([/\.map$/, '.env'], '.env')).toBe(true);
  });

  it('matches every input with a global or sticky regular expression', () => {
    for (const pattern of [/\.mp4$/g, /video/y]) {
      const files = ['video.mp4', 'video.mp4', 'video.mp4'];
      expect(files.map(file => isPatternMatches(pattern, file))).toEqual([true, true, true]);
      expect(pattern.lastIndex).toBe(0);
    }
  });

  it('matches nothing with an empty glob', () => {
    expect(isPatternMatches('', 'a.js')).toBe(false);
  });
});
