import { updater } from '@wvb/bridge';

const BUNDLE_NAME = 'updater';

export function mount(version: string): void {
  const status = document.getElementById('status')!;

  document.getElementById('version')!.textContent = `version: ${version}`;
  document.getElementById('update')!.addEventListener('click', async () => {
    try {
      const updated = await update();
      if (updated) {
        location.reload();
      } else {
        status.textContent = 'Already up to date';
      }
    } catch (e) {
      status.textContent = `Update failed: ${e instanceof Error ? e.message : String(e)}`;
    }
  });
}

async function update(): Promise<boolean> {
  const available = await updater.getUpdate();
  const bundles = available?.bundles.filter(x => x.name === BUNDLE_NAME) ?? [];
  if (bundles.length === 0) {
    return false;
  }

  for (const { result } of await updater.download(bundles)) {
    if (result.type !== 'downloaded') {
      throw new Error(`download ${result.type}`);
    }
  }
  for (const { result } of await updater.install([{ name: BUNDLE_NAME }])) {
    if (result.type !== 'installed') {
      throw new Error(`install ${result.type}`);
    }
  }
  return true;
}
