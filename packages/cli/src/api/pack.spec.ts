import fs from 'node:fs/promises';
import path from 'node:path';
import { Fixture } from '@fixture-kit/core';
import type { CompressionConfig } from '@wvb/config';
import { type Compression, readBundle } from '@wvb/node';
import { describe, expect, it } from 'vitest';
import { pathExists } from '../fs.js';
import { pack } from './pack.js';

describe('pack', () => {
  it('packs every file under srcDir as an entry with a leading slash', async () => {
    await using fixture = await Fixture.create({
      src: {
        'index.html': '<h1>Hello</h1>',
        assets: { 'app.js': 'console.log("app");' },
      },
    });

    const { bundle } = await pack({ srcDir: './src', outFile: './app', cwd: fixture.root });

    expect(Object.keys(bundle.descriptor().index().entries()).sort()).toEqual([
      '/assets/app.js',
      '/index.html',
    ]);
    expect(bundle.getData('/index.html')?.toString('utf8')).toBe('<h1>Hello</h1>');
    expect(bundle.getData('/assets/app.js')?.toString('utf8')).toBe('console.log("app");');
  });

  it('includes dotfiles', async () => {
    await using fixture = await Fixture.create({
      src: { 'index.html': '<h1>Hello</h1>', '.env': 'TOKEN=1' },
    });

    const { bundle } = await pack({ srcDir: './src', outFile: './app', cwd: fixture.root });

    expect(Object.keys(bundle.descriptor().index().entries()).sort()).toEqual([
      '/.env',
      '/index.html',
    ]);
  });

  it('detects the content type of each entry from its file extension', async () => {
    await using fixture = await Fixture.create({
      src: { 'index.html': '<h1>Hello</h1>', 'style.css': 'body { margin: 0 }' },
    });

    const { bundle } = await pack({ srcDir: './src', outFile: './app', cwd: fixture.root });

    expect(bundle.descriptor().index().getEntry('/index.html')?.contentType).toBe('text/html');
    expect(bundle.descriptor().index().getEntry('/style.css')?.contentType).toBe('text/css');
  });

  it('appends the ".wvb" extension to the out file when omitted', async () => {
    await using fixture = await Fixture.create({
      src: { 'index.html': '<h1>Hello</h1>' },
    });

    const { outFilePath } = await pack({
      srcDir: './src',
      outFile: './dist/app',
      cwd: fixture.root,
    });

    expect(outFilePath).toBe(path.join(fixture.root, 'dist', 'app.wvb'));
  });

  it('keeps a single ".wvb" extension when the out file already has one', async () => {
    await using fixture = await Fixture.create({
      src: { 'index.html': '<h1>Hello</h1>' },
    });

    const { outFilePath } = await pack({
      srcDir: './src',
      outFile: './dist/app.wvb',
      cwd: fixture.root,
    });

    expect(outFilePath).toBe(path.join(fixture.root, 'dist', 'app.wvb'));
  });

  it('resolves srcDir and outFile relative to cwd', async () => {
    await using fixture = await Fixture.create({
      nested: { src: { 'index.html': '<h1>Hello</h1>' } },
    });

    const { outFilePath, bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: path.join(fixture.root, 'nested'),
    });

    expect(outFilePath).toBe(path.join(fixture.root, 'nested', 'app.wvb'));
    expect(Object.keys(bundle.descriptor().index().entries())).toEqual(['/index.html']);
  });

  it('uses an absolute outFile as-is', async () => {
    await using fixture = await Fixture.create({
      src: { 'index.html': '<h1>Hello</h1>' },
    });
    const absoluteOutFile = path.join(fixture.root, 'somewhere', 'app.wvb');

    const { outFilePath } = await pack({
      srcDir: './src',
      outFile: absoluteOutFile,
      cwd: fixture.root,
    });

    expect(outFilePath).toBe(absoluteOutFile);
  });

  it('writes a readable archive, creating missing parent directories', async () => {
    await using fixture = await Fixture.create({
      src: { 'index.html': '<h1>Hello</h1>' },
    });

    const { outFilePath } = await pack({
      srcDir: './src',
      outFile: './deep/nested/app',
      cwd: fixture.root,
    });
    const written = await readBundle(outFilePath);

    expect(Object.keys(written.descriptor().index().entries())).toEqual(['/index.html']);
    expect(written.getData('/index.html')?.toString('utf8')).toBe('<h1>Hello</h1>');
  });

  it('does not touch the disk when write is false', async () => {
    await using fixture = await Fixture.create({
      src: { 'index.html': '<h1>Hello</h1>' },
    });

    const { outFilePath, bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      write: false,
    });

    expect(Object.keys(bundle.descriptor().index().entries())).toEqual(['/index.html']);
    expect(await pathExists(outFilePath)).toBe(false);
  });

  it('overwrites an existing archive by default', async () => {
    await using fixture = await Fixture.create({
      src: { 'index.html': '<h1>Hello</h1>' },
      'app.wvb': 'this is not a bundle',
    });

    const { outFilePath } = await pack({ srcDir: './src', outFile: './app', cwd: fixture.root });
    const written = await readBundle(outFilePath);

    expect(Object.keys(written.descriptor().index().entries())).toEqual(['/index.html']);
  });

  it('throws when the archive already exists and overwrite is false', async () => {
    await using fixture = await Fixture.create({
      src: { 'index.html': '<h1>Hello</h1>' },
      'app.wvb': 'keep me',
    });

    await expect(
      pack({ srcDir: './src', outFile: './app', cwd: fixture.root, overwrite: false })
    ).rejects.toThrow('Outfile already exists: app.wvb');
    expect(await fs.readFile(path.join(fixture.root, 'app.wvb'), 'utf8')).toBe('keep me');
  });

  it('throws when srcDir has no files', async () => {
    await using fixture = await Fixture.create({ src: {} });

    await expect(pack({ srcDir: './src', outFile: './app', cwd: fixture.root })).rejects.toThrow(
      'No files to pack bundle'
    );
  });

  it('throws when srcDir does not exist', async () => {
    await using fixture = await Fixture.create({});

    await expect(
      pack({ srcDir: './missing', outFile: './app', cwd: fixture.root })
    ).rejects.toThrow('No files to pack bundle');
  });

  it('throws when every file is ignored', async () => {
    await using fixture = await Fixture.create({
      src: { 'index.html': '<h1>Hello</h1>' },
    });

    await expect(
      pack({ srcDir: './src', outFile: './app', cwd: fixture.root, ignores: [['**/*']] })
    ).rejects.toThrow('No files to pack bundle');
  });
});

describe('pack ignores', () => {
  it('excludes files matching a glob pattern', async () => {
    await using fixture = await Fixture.create({
      src: {
        'index.html': '<h1>Hello</h1>',
        'app.js': 'console.log("app");',
        'app.js.map': '{"version":3}',
      },
    });

    const { bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      ignores: [['**/*.map']],
    });

    expect(Object.keys(bundle.descriptor().index().entries()).sort()).toEqual([
      '/app.js',
      '/index.html',
    ]);
  });

  it('excludes files matching a regular expression', async () => {
    await using fixture = await Fixture.create({
      src: {
        'index.html': '<h1>Hello</h1>',
        'app.js': 'console.log("app");',
        'app.js.map': '{"version":3}',
      },
    });

    const { bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      ignores: [[/\.map$/]],
    });

    expect(Object.keys(bundle.descriptor().index().entries()).sort()).toEqual([
      '/app.js',
      '/index.html',
    ]);
  });

  it('excludes files rejected by a predicate that receives the srcDir-relative path', async () => {
    await using fixture = await Fixture.create({
      src: {
        'index.html': '<h1>Hello</h1>',
        'app.js': 'console.log("app");',
        'app.js.map': '{"version":3}',
      },
    });
    const seen: string[] = [];

    const { bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      ignores: [
        file => {
          seen.push(file);
          return file.endsWith('.map');
        },
      ],
    });

    expect(Object.keys(bundle.descriptor().index().entries()).sort()).toEqual([
      '/app.js',
      '/index.html',
    ]);
    expect(seen.sort()).toEqual(['app.js', 'app.js.map', 'index.html']);
  });

  it('awaits an async predicate', async () => {
    await using fixture = await Fixture.create({
      src: {
        'index.html': '<h1>Hello</h1>',
        'app.js': 'console.log("app");',
        'app.js.map': '{"version":3}',
      },
    });

    const { bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      ignores: [async file => file.endsWith('.map')],
    });

    expect(Object.keys(bundle.descriptor().index().entries()).sort()).toEqual([
      '/app.js',
      '/index.html',
    ]);
  });

  it('applies every pattern config in the list', async () => {
    await using fixture = await Fixture.create({
      src: {
        'index.html': '<h1>Hello</h1>',
        'app.js': 'console.log("app");',
        'app.js.map': '{"version":3}',
      },
    });

    const { bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      ignores: [['**/*.map'], ['**/*.js']],
    });

    expect(Object.keys(bundle.descriptor().index().entries())).toEqual(['/index.html']);
  });

  it('keeps every file when the ignore list is empty', async () => {
    await using fixture = await Fixture.create({
      src: {
        'index.html': '<h1>Hello</h1>',
        'app.js': 'console.log("app");',
        'app.js.map': '{"version":3}',
      },
    });

    const { bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      ignores: [],
    });

    expect(Object.keys(bundle.descriptor().index().entries()).sort()).toEqual([
      '/app.js',
      '/app.js.map',
      '/index.html',
    ]);
  });
});

describe('pack headers', () => {
  it('assigns no headers when no header config is given', async () => {
    await using fixture = await Fixture.create({
      src: { 'index.html': '<h1>Hello</h1>' },
    });

    const { bundle } = await pack({ srcDir: './src', outFile: './app', cwd: fixture.root });

    expect(bundle.descriptor().index().getEntry('/index.html')?.headers).toEqual({});
  });

  it('assigns headers from a pattern-keyed record', async () => {
    await using fixture = await Fixture.create({
      src: { 'index.html': '<h1>Hello</h1>', 'app.js': 'console.log("app");' },
    });

    const { bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      headers: [
        {
          '*.html': { 'cache-control': 'max-age=0' },
          '*.js': { 'cache-control': 'max-age=31536000' },
        },
      ],
    });

    expect(bundle.descriptor().index().getEntry('/index.html')?.headers).toEqual({
      'cache-control': 'max-age=0',
    });
    expect(bundle.descriptor().index().getEntry('/app.js')?.headers).toEqual({
      'cache-control': 'max-age=31536000',
    });
  });

  it('assigns headers from an array of pattern/headers tuples', async () => {
    await using fixture = await Fixture.create({
      src: { 'index.html': '<h1>Hello</h1>', 'app.js': 'console.log("app");' },
    });

    const { bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      headers: [[['*.html', [['x-frame-options', 'DENY']]]]],
    });

    expect(bundle.descriptor().index().getEntry('/index.html')?.headers).toEqual({
      'x-frame-options': 'DENY',
    });
    expect(bundle.descriptor().index().getEntry('/app.js')?.headers).toEqual({});
  });

  it('lowercases header names', async () => {
    await using fixture = await Fixture.create({
      src: { 'index.html': '<h1>Hello</h1>' },
    });

    const { bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      headers: [{ '*.html': { 'Cache-Control': 'no-store' } }],
    });

    expect(bundle.descriptor().index().getEntry('/index.html')?.headers).toEqual({
      'cache-control': 'no-store',
    });
  });

  it('assigns headers returned from a function that receives the srcDir-relative path', async () => {
    await using fixture = await Fixture.create({
      src: { 'index.html': '<h1>Hello</h1>', 'app.js': 'console.log("app");' },
    });

    const { bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      headers: [file => (file === 'index.html' ? { 'x-source': file } : null)],
    });

    expect(bundle.descriptor().index().getEntry('/index.html')?.headers).toEqual({
      'x-source': 'index.html',
    });
    expect(bundle.descriptor().index().getEntry('/app.js')?.headers).toEqual({});
  });

  it('lets a later config override the same header name', async () => {
    await using fixture = await Fixture.create({
      src: { 'index.html': '<h1>Hello</h1>' },
    });

    const { bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      headers: [
        { '*.html': { 'cache-control': 'max-age=0' } },
        { '*': { 'cache-control': 'no-store' } },
      ],
    });

    expect(bundle.descriptor().index().getEntry('/index.html')?.headers).toEqual({
      'cache-control': 'no-store',
    });
  });

  it('merges headers from configs matching different patterns', async () => {
    await using fixture = await Fixture.create({
      src: { 'index.html': '<h1>Hello</h1>' },
    });

    const { bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      headers: [{ '*.html': { 'x-a': '1' } }, { '*': { 'x-b': '2' } }],
    });

    expect(bundle.descriptor().index().getEntry('/index.html')?.headers).toEqual({
      'x-a': '1',
      'x-b': '2',
    });
  });
});

describe('pack compression', () => {
  it('compresses every entry with lz4 when no compression config is given', async () => {
    await using fixture = await Fixture.create({
      src: { 'index.html': '<h1>Hello</h1>', 'logo.png': 'png' },
    });

    const { bundle } = await pack({ srcDir: './src', outFile: './app', cwd: fixture.root });

    expect(bundle.descriptor().index().getEntry('/index.html')?.compression).toBe('lz4');
    expect(bundle.descriptor().index().getEntry('/logo.png')?.compression).toBe('lz4');
  });

  it('applies a single compression value to every entry', async () => {
    await using fixture = await Fixture.create({
      src: { 'index.html': '<h1>Hello</h1>', assets: { 'app.js': 'console.log("app");' } },
    });

    const { bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      compression: ['no'],
    });

    expect(bundle.descriptor().index().getEntry('/index.html')?.compression).toBe('no');
    expect(bundle.descriptor().index().getEntry('/assets/app.js')?.compression).toBe('no');
  });

  it('assigns compression from a pattern-keyed record', async () => {
    await using fixture = await Fixture.create({
      src: { 'index.html': '<h1>Hello</h1>', 'video.mp4': 'mp4' },
    });

    const { bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      compression: [{ '*.mp4': 'no', '*.html': 'lz4' }],
    });

    expect(bundle.descriptor().index().getEntry('/video.mp4')?.compression).toBe('no');
    expect(bundle.descriptor().index().getEntry('/index.html')?.compression).toBe('lz4');
  });

  it('falls back to lz4 for files no record pattern matches', async () => {
    await using fixture = await Fixture.create({
      src: { 'index.html': '<h1>Hello</h1>', 'video.mp4': 'mp4' },
    });

    const { bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      compression: [{ '*.mp4': 'no' }],
    });

    expect(bundle.descriptor().index().getEntry('/index.html')?.compression).toBe('lz4');
  });

  it('assigns compression from tuples with glob and regular expression patterns', async () => {
    await using fixture = await Fixture.create({
      src: {
        'index.html': '<h1>Hello</h1>',
        'video.mp4': 'mp4',
        media: { 'song.mp3': 'mp3' },
      },
    });
    const compression: CompressionConfig = [
      ['*.mp4', 'no'],
      [/\.mp3$/, 'no'],
    ];

    const { bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      compression: [compression],
    });

    expect(bundle.descriptor().index().getEntry('/video.mp4')?.compression).toBe('no');
    expect(bundle.descriptor().index().getEntry('/media/song.mp3')?.compression).toBe('no');
    expect(bundle.descriptor().index().getEntry('/index.html')?.compression).toBe('lz4');
  });

  it('uses the last matching tuple when several patterns match', async () => {
    await using fixture = await Fixture.create({
      src: { 'video.mp4': 'mp4' },
    });
    const compression: CompressionConfig = [
      ['*', 'lz4'],
      ['*.mp4', 'no'],
    ];

    const { bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      compression: [compression],
    });

    expect(bundle.descriptor().index().getEntry('/video.mp4')?.compression).toBe('no');
  });

  it('matches patterns against the srcDir-relative path', async () => {
    await using fixture = await Fixture.create({
      src: { media: { 'video.mp4': 'mp4' }, 'video.mp4': 'mp4' },
    });

    const { bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      compression: [{ 'media/**': 'no' }],
    });

    expect(bundle.descriptor().index().getEntry('/media/video.mp4')?.compression).toBe('no');
    expect(bundle.descriptor().index().getEntry('/video.mp4')?.compression).toBe('lz4');
  });

  it('assigns compression returned from a function that receives the srcDir-relative path', async () => {
    await using fixture = await Fixture.create({
      src: { 'index.html': '<h1>Hello</h1>', media: { 'video.mp4': 'mp4' } },
    });
    const seen: string[] = [];

    const { bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      compression: [
        file => {
          seen.push(file);
          return file.endsWith('.mp4') ? 'no' : 'lz4';
        },
      ],
    });

    expect(bundle.descriptor().index().getEntry('/media/video.mp4')?.compression).toBe('no');
    expect(bundle.descriptor().index().getEntry('/index.html')?.compression).toBe('lz4');
    expect(seen.sort()).toEqual(['index.html', 'media/video.mp4']);
  });

  it('awaits an async compression function', async () => {
    await using fixture = await Fixture.create({
      src: { 'video.mp4': 'mp4' },
    });

    const { bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      compression: [async (): Promise<Compression> => 'no'],
    });

    expect(bundle.descriptor().index().getEntry('/video.mp4')?.compression).toBe('no');
  });

  it('keeps entry data intact for each compression in the written archive', async () => {
    await using fixture = await Fixture.create({
      src: { 'index.html': '<h1>Hello</h1>'.repeat(100), 'video.mp4': 'raw video bytes' },
    });

    const { outFilePath } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      compression: [{ '*': 'lz4', '*.mp4': 'no' }],
    });
    const written = await readBundle(outFilePath);

    expect(written.descriptor().index().getEntry('/video.mp4')?.compression).toBe('no');
    expect(written.descriptor().index().getEntry('/index.html')?.compression).toBe('lz4');
    expect(written.getData('/video.mp4')?.toString('utf8')).toBe('raw video bytes');
    expect(written.getData('/index.html')?.toString('utf8')).toBe('<h1>Hello</h1>'.repeat(100));
  });

  it('uses the last matching key of a pattern-keyed record', async () => {
    await using fixture = await Fixture.create({
      src: { 'video.mp4': 'mp4' },
    });

    const { bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      compression: [{ '*.mp4': 'no', '*': 'lz4' }],
    });

    expect(bundle.descriptor().index().getEntry('/video.mp4')?.compression).toBe('lz4');
  });

  it('lets a later config take precedence over an earlier one', async () => {
    await using fixture = await Fixture.create({
      src: { 'video.mp4': 'mp4' },
    });

    const { bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      compression: [{ '*.mp4': 'no' }, { '*.mp4': 'lz4' }],
    });

    expect(bundle.descriptor().index().getEntry('/video.mp4')?.compression).toBe('lz4');
  });

  it('falls back to an earlier config when a later one does not match', async () => {
    await using fixture = await Fixture.create({
      src: { 'index.html': '<h1>Hello</h1>', 'video.mp4': 'mp4' },
    });

    const { bundle } = await pack({
      srcDir: './src',
      outFile: './app',
      cwd: fixture.root,
      compression: ['no', { '*.html': 'lz4' }],
    });

    expect(bundle.descriptor().index().getEntry('/index.html')?.compression).toBe('lz4');
    expect(bundle.descriptor().index().getEntry('/video.mp4')?.compression).toBe('no');
  });
});
