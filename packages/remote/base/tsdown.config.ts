import { defineConfig, type UserConfig } from 'tsdown';

const config: UserConfig = defineConfig({
  entry: ['./src/index.ts', './src/server/index.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node22.12',
  deps: {
    onlyBundle: false,
  },
  dts: true,
  attw: { enabled: 'ci-only', profile: 'esm-only', level: 'error' },
  clean: true,
});

export { config as default };
