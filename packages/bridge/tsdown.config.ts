import { defineConfig, type UserConfig } from 'tsdown';

const config: UserConfig = defineConfig({
  entry: ['./src/index.ts', './src/testing/index.ts'],
  format: ['esm', 'cjs'],
  platform: 'neutral',
  target: ['node20', 'es2020'],
  dts: true,
  attw: { enabled: 'ci-only', profile: 'node16', level: 'error' },
  clean: true,
  deps: {
    onlyBundle: false,
  },
});

export { config as default };
