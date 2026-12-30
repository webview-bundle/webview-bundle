import { defineConfig, type UserConfig } from 'tsdown';

const config: UserConfig = defineConfig({
  entry: ['./src/index.ts', './src/remote/index.ts'],
  format: ['esm', 'cjs'],
  platform: 'node',
  target: 'node20',
  dts: true,
  attw: { enabled: 'ci-only', profile: 'node16', level: 'error' },
  clean: true,
  deps: {
    onlyBundle: false,
  },
});

export { config as default };
