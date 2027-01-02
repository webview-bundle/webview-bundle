import { expect } from 'e2e';
import { deploy } from '../deploy.ts';
import { test } from '../fixtures.ts';

test.describe('updater', () => {
  test.beforeEach(async ({ screen }) => {
    await deploy('updater', '1.0.0');
    await screen.getByRole('link', 'Open updater').tap();
    await expect(screen.getByText('version: 1.0.0')).toBeVisible();
    await expect(screen.getByRole('button', 'Update')).toBeVisible();
  });

  test('stays on the builtin version when nothing new is deployed', async ({ screen }) => {
    await screen.getByRole('button', 'Update').tap();

    await expect(screen.getByText('Already up to date')).toBeVisible();
    await expect(screen.getByText('version: 1.0.0')).toBeVisible();
  });

  test('serves the new version after it is deployed', async ({ app, screen }) => {
    await deploy('updater', '1.1.0');
    await screen.getByRole('button', 'Update').tap();
    await expect(screen.getByText('version: 1.1.0')).toBeVisible();

    await app.restart();
    await screen.getByRole('link', 'Open updater').tap();
    await expect(screen.getByText('version: 1.1.0')).toBeVisible();
  });
});
