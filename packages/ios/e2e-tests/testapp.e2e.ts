import { test as base } from '@e2e-dev/mobile';
import { expect } from 'e2e';

const test = base.extend<Record<never, never>, { installed: void }>({
  installed: [
    async ({ device }, use) => {
      await device.installApp();
      await use();
    },
    { scope: 'worker', auto: true },
  ],
});

test.describe('TestApp', () => {
  test.beforeEach(async ({ app }) => {
    await app.restart();
  });

  test('opens the index page from the builtin bundle', async ({ screen }) => {
    await expect(screen.getByText('Index Page')).toBeVisible();
  });

  test('navigates to the about page', async ({ screen }) => {
    await screen.getByRole('button', 'Navigate to About Page').tap();

    await expect(screen.getByText('About Page', { exact: true })).toBeVisible();
  });

  test('goes back to the index page', async ({ screen }) => {
    await screen.getByRole('button', 'Navigate to About Page').tap();
    await screen.getByRole('button', 'Back').tap();

    await expect(screen.getByText('Index Page')).toBeVisible();
  });
});
