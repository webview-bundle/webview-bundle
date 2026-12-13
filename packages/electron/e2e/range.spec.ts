import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { type ElectronApplication, _electron as electron } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

const appMain = path.join(import.meta.dirname, 'fixtures', 'app', 'main.cjs');
const VIDEO_LEN = 1401164;

interface RangeTestResult {
  fetch: { status: number; contentRange: string | null; size: number; sameBytes: boolean } & {
    error?: string;
  };
  video: { duration: number; currentTime: number; readyState: number } & { error?: string };
}

describe('range requests', () => {
  let app: ElectronApplication | undefined;
  let tmpdir: string | undefined;
  let results: Record<string, RangeTestResult>;

  beforeAll(async () => {
    tmpdir = await mkdtemp(path.join(os.tmpdir(), 'wvb-electron-e2e-range-'));
    app = await electron.launch({
      args: [appMain, `--user-data-dir=${path.join(tmpdir, 'user-data')}`],
      env: {
        ...process.env,
        WVB_E2E_REMOTE_DIR: path.join(tmpdir, 'remote'),
        WVB_E2E_START_URL: 'app://media.wvb/',
      },
    });
    const page = await app.firstWindow();
    await page.waitForFunction(() => '__wvbRangeTest' in window);
    results = await page.evaluate(() => (window as any).__wvbRangeTest);
  });

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      if (tmpdir != null) {
        await rm(tmpdir, { recursive: true, force: true });
      }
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
