import { expect } from 'e2e';
import { test } from '../fixtures.ts';

test.describe('media', () => {
  test.beforeEach(async ({ screen }) => {
    await screen.getByRole('link', 'Open media').tap();
  });

  for (const compression of ['stored', 'lz4']) {
    test(`serves ranges of a ${compression} video`, async ({ screen }) => {
      await screen.getByRole('button', `Check ${compression} video`).tap();

      await expect(screen.getByText('range: passed')).toBeVisible();
    });

    test(`plays and seeks a ${compression} video`, async ({ platform, screen }) => {
      test.skip(
        platform === 'tauri' && process.platform === 'linux',
        'WebKitGTK needs a GStreamer H.264 decoder'
      );
      await screen.getByRole('button', `Check ${compression} video`).tap();

      await expect(screen.getByText('playback: passed')).toBeVisible();
    });
  }
});
