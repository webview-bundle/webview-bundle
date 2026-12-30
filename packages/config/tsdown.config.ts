import { defineConfig, type UserConfig } from 'tsdown';

const config: UserConfig = defineConfig({
  entry: ['./src/index.ts', './src/remote/index.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node22.12',
  dts: true,
  attw: { enabled: 'ci-only', profile: 'esm-only', level: 'error' },
  clean: true,
  deps: {
    onlyBundle: false,
  },
});

export { config as default };
