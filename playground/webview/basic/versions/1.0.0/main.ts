document.getElementById('version')!.textContent = 'version: 1.0.0';

for (const name of ['updater', 'media']) {
  const link = document.getElementById(name) as HTMLAnchorElement;
  link.href = `${location.protocol}//${name}.wvb/`;
}
