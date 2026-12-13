import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

const appDir = path.join(import.meta.dirname, 'fixtures', 'app');
const binaryPath = path.join(appDir, 'src-tauri', 'target', 'release', 'wvb-tauri-e2e-app');
const bundlesDir = path.join(appDir, 'bundles');
const VIDEO_LEN = 1401164;

interface RangeTestResult {
  fetch: { status: number; contentRange: string | null; size: number; sameBytes: boolean } & {
    error?: string;
  };
  video: { duration: number; currentTime: number; readyState: number } & { error?: string };
}

/** Runs the app on the range test page until the page reports its results, which it returns. */
async function runRangeTest(tmpdir: string): Promise<Record<string, RangeTestResult>> {
  const reportFile = path.join(tmpdir, 'report.txt');
  const child = spawn(binaryPath, [], {
    stdio: 'inherit',
    env: {
      ...process.env,
      WVB_E2E_BUNDLES_DIR: bundlesDir,
      WVB_E2E_START_URL: 'bundle://media.wvb/?report',
      WVB_E2E_REPORT_FILE: reportFile,
    },
  });
  const exited = new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', () => resolve());
  });
  const timeout = setTimeout(() => child.kill(), 90_000);
  try {
    await exited;
  } finally {
    clearTimeout(timeout);
  }
  if (!existsSync(reportFile)) {
    throw new Error('the range test page did not report its results');
  }
  return JSON.parse(decodeURIComponent(await readFile(reportFile, 'utf8')));
}

// WebKitGTK needs GStreamer's H.264 decoder to play the video, which CI does not install yet, so
// the suite only runs on macOS (WKWebView).
describe('range requests', { skip: process.platform !== 'darwin' }, () => {
  let tmpdir: string | undefined;
  let results: Record<string, RangeTestResult>;

  beforeAll(async () => {
    if (!existsSync(binaryPath)) {
      throw new Error(`Tauri app binary not found: ${binaryPath}`);
    }
    tmpdir = await mkdtemp(path.join(os.tmpdir(), 'wvb-tauri-e2e-range-'));
    results = await runRangeTest(tmpdir);
  });

  afterAll(async () => {
    if (tmpdir != null) {
      await rm(tmpdir, { recursive: true, force: true });
    }
  });

  for (const src of ['/video.mp4', '/video.lz4.mp4']) {
    test(`fetch serves a byte range of ${src}`, () => {
      const result = results[src]!.fetch;
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(206);
      expect(result.contentRange).toBe(`bytes 1000000-1000999/${VIDEO_LEN}`);
      expect(result.size).toBe(VIDEO_LEN);
      expect(result.sameBytes).toBe(true);
    });

    test(`<video> loads, seeks and plays ${src}`, () => {
      const result = results[src]!.video;
      expect(result.error).toBeUndefined();
      expect(result.duration).toBeCloseTo(5, 0);
      expect(result.currentTime).toBeGreaterThanOrEqual(4);
      expect(result.readyState).toBeGreaterThanOrEqual(2);
    });
  }
});
