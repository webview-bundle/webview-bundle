import { expect } from 'e2e';
import { test } from '../fixtures.ts';

test.describe('basic', () => {
  test('opens the builtin bundle', async ({ screen }) => {
    await expect(screen.getByText('version: 1.0.0')).toBeVisible();
  });

  test('navigates to another page and back', async ({ screen }) => {
    await screen.getByRole('link', 'Open about').tap();
    await expect(screen.getByText('About page')).toBeVisible();

    await screen.getByRole('button', 'Back').tap();
    await expect(screen.getByText('version: 1.0.0')).toBeVisible();
  });

  test('navigates to another bundle', async ({ screen }) => {
    await screen.getByRole('link', 'Open updater').tap();

    await expect(screen.getByRole('button', 'Update')).toBeVisible();
  });
});
