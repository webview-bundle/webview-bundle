import { defineConfig, type UserConfig } from 'tsdown';

const config: UserConfig = defineConfig({
  entry: ['./src/index.ts', './src/remote/index.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node22.12',
  dts: true,
  clean: true,
  deps: {
    onlyBundle: false,
  },
});

export { config as default };
