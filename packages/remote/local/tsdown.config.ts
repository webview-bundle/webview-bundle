import { defineConfig, type UserConfig } from 'tsdown';

const config: UserConfig = defineConfig({
  entry: ['./src/index.ts', './src/api/index.ts', './src/server/index.ts'],
  format: ['esm', 'cjs'],
  platform: 'node',
  target: 'node20',
  dts: true,
  attw: { enabled: 'ci-only', profile: 'node16', level: 'error' },
  clean: true,
});

export { config as default };
