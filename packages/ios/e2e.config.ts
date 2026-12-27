import path from 'node:path';
import { mobile } from '@e2e-dev/mobile';
import type { E2EConfig } from 'e2e';

export default {
  tests: ['e2e-tests/**/*.e2e.ts'],
  targets: [
    {
      name: 'ios',
      engine: mobile({
        platform: 'ios',
      }),
      app: {
        bundleId: 'dev.wvb.ios.testapp',
        appPath: path.join(
          import.meta.dirname,
          'TestApp',
          '.build-xc',
          'Build',
          'Products',
          'Debug-iphonesimulator',
          'TestApp.app'
        ),
      },
    },
  ],
  workers: 1,
} satisfies E2EConfig;
