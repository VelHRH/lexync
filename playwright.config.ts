import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';
import { unpackedExtensionId } from './tests/support/extension-id';
import { speechHoldFile } from './tests/support/speech-hold';

const fakeMediaDeviceArgs = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'];

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://127.0.0.1:3000',
    screenshot: 'only-on-failure',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'desktop-chromium',
      testMatch: /landing-page\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-authentication',
      testMatch: /web-authentication\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-authentication-mobile',
      testMatch: /web-authentication\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-onboarding',
      testMatch: /web-onboarding\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-onboarding-mobile',
      testMatch: /web-onboarding\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-extension-recommendation',
      testMatch: /web-extension-recommendation\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-extension-recommendation-mobile',
      testMatch: /web-extension-recommendation\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-learning-languages',
      testMatch: /web-learning-languages\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-learning-languages-mobile',
      testMatch: /web-learning-languages\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-multilingual-capture',
      testMatch: /web-multilingual-capture\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-multilingual-capture-mobile',
      testMatch: /web-multilingual-capture\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-vocabulary',
      testMatch: /web-vocabulary-entry\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], launchOptions: { args: fakeMediaDeviceArgs } },
    },
    {
      name: 'web-vocabulary-mobile',
      testMatch: /web-vocabulary-entry\.spec\.ts/,
      use: { ...devices['Pixel 7'], launchOptions: { args: fakeMediaDeviceArgs } },
    },
    {
      name: 'web-shared-examples',
      testMatch: /web-shared-examples\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-shared-examples-mobile',
      testMatch: /web-shared-examples\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-example-reuse',
      testMatch: /web-example-reuse\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-example-reuse-mobile',
      testMatch: /web-example-reuse\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-vocabulary-progress',
      testMatch: /web-vocabulary-progress\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-vocabulary-progress-mobile',
      testMatch: /web-vocabulary-progress\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-vocabulary-progress-surface',
      testMatch: /web-vocabulary-progress-surface\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-vocabulary-progress-surface-mobile',
      testMatch: /web-vocabulary-progress-surface\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-drifting-ground',
      testMatch: /web-drifting-ground\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-drifting-ground-mobile',
      testMatch: /web-drifting-ground\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-fox-loader',
      testMatch: /web-fox-loader\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-fox-loader-mobile',
      testMatch: /web-fox-loader\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-lesson-celebration',
      testMatch: /web-lesson-celebration\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-lesson-celebration-mobile',
      testMatch: /web-lesson-celebration\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-daily-streak',
      testMatch: /web-daily-streak\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-daily-streak-mobile',
      testMatch: /web-daily-streak\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-profile',
      testMatch: /web-profile\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-profile-mobile',
      testMatch: /web-profile\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-collections',
      testMatch: /web-collections\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-collections-mobile',
      testMatch: /web-collections\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-library-catalogue',
      testMatch: /web-library-catalogue\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-reputation',
      testMatch: /web-reputation\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-achievements',
      testMatch: /web-achievements\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-accessory-reveal',
      testMatch: /web-accessory-reveal\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-accessory-reveal-mobile',
      testMatch: /web-accessory-reveal\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-companion',
      testMatch: /web-companion\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-companion-mobile',
      testMatch: /web-companion\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-library-publishing',
      testMatch: /web-library-publishing\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-libraries',
      testMatch: /web-libraries\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-library-moves',
      testMatch: /web-library-moves\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-library-transfer-collections',
      testMatch: /web-library-transfer-collections\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-library-selection',
      testMatch: /web-library-selection\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-library-capture-target',
      testMatch: /web-library-capture-target\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-library-capture-target-mobile',
      testMatch: /web-library-capture-target\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-library-caching',
      testMatch: /web-library-caching\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-library-caching-mobile',
      testMatch: /web-library-caching\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-learning-materials',
      testMatch: /web-learning-materials\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-learning-materials-mobile',
      testMatch: /web-learning-materials\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-lesson-session',
      testMatch: /web-lesson-session\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], launchOptions: { args: fakeMediaDeviceArgs } },
    },
    {
      name: 'web-lesson-session-mobile',
      testMatch: /web-lesson-session\.spec\.ts/,
      use: { ...devices['Pixel 7'], launchOptions: { args: fakeMediaDeviceArgs } },
    },
    {
      name: 'web-listening-question',
      testMatch: /web-listening-question\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], launchOptions: { args: fakeMediaDeviceArgs } },
    },
    {
      name: 'web-listening-question-mobile',
      testMatch: /web-listening-question\.spec\.ts/,
      use: { ...devices['Pixel 7'], launchOptions: { args: fakeMediaDeviceArgs } },
    },
    {
      name: 'web-collection-lesson',
      testMatch: /web-collection-lesson\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-collection-lesson-mobile',
      testMatch: /web-collection-lesson\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-lesson-history',
      testMatch: /web-lesson-history\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-lesson-history-mobile',
      testMatch: /web-lesson-history\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-legacy-dynamic-lesson',
      testMatch: /web-legacy-dynamic-lesson\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-theme',
      testMatch: /web-theme\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-theme-mobile',
      testMatch: /web-theme\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-theme-continue',
      testMatch: /web-theme-continue\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-theme-continue-mobile',
      testMatch: /web-theme-continue\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-theme-words-isolated',
      testMatch: /web-theme-words-isolated\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-theme-words-isolated-mobile',
      testMatch: /web-theme-words-isolated\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-theme-learning-material',
      testMatch: /web-theme-learning-material\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-theme-learning-material-mobile',
      testMatch: /web-theme-learning-material\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-theme-recovery',
      testMatch: /web-theme-recovery\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], baseURL: 'http://127.0.0.1:3001' },
    },
    {
      name: 'web-toasts',
      testMatch: /web-toasts\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-optimistic-mutations',
      testMatch: /web-optimistic-mutations\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], launchOptions: { args: fakeMediaDeviceArgs } },
    },
    {
      name: 'web-library-order',
      testMatch: /web-library-order\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-library-lesson',
      testMatch: /web-library-lesson\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-library-lesson-mobile',
      testMatch: /web-library-lesson\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-include-learned-words',
      testMatch: /web-include-learned-words\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-include-learned-words-mobile',
      testMatch: /web-include-learned-words\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'web-library-pages',
      testMatch: /web-library-pages\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-design-system',
      testMatch: /web-design-system\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'web-design-system-mobile',
      testMatch: /web-design-system\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'mobile-chromium',
      testMatch: /landing-page\.mobile\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'extension-chromium',
      testMatch: /extension\/.*\.spec\.ts/,
      testIgnore: /extension\/study-pair-expression-identity\.spec\.ts/,
    },
    {
      name: 'bundle-security',
      testMatch: /security\/client-bundle\.spec\.ts/,
    },
    {
      name: 'design-system-contract',
      testMatch: /design-system-contract\.spec\.ts/,
    },
    {
      name: 'domain-contract',
      testMatch: /domain\/.*\.spec\.ts/,
    },
    {
      name: 'brand-assets',
      testMatch: /brand-assets\.spec\.ts/,
    },
    {
      name: 'extension-release',
      testMatch: /extension-release(?:-command)?\.spec\.ts/,
    },
    {
      name: 'database-migrations',
      testMatch: /database-migrations\.spec\.ts/,
    },
  ],
  webServer: [
    {
      command: 'pnpm --filter @lexync/web start',
      url: 'http://127.0.0.1:3000',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: { CHROME_EXTENSION_ID: unpackedExtensionId(path.resolve('apps/extension/.output/chrome-mv3')) },
    },
    {
      command: 'pnpm --filter @lexync/web start',
      url: 'http://127.0.0.1:3001',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        CHROME_EXTENSION_ID: unpackedExtensionId(path.resolve('apps/extension/.output/chrome-mv3')),
        LEXYNC_GENERATION_FAULT_FILE: path.resolve('test-results/generation-fault.json'),
        LEXYNC_SPEECH_HOLD_FILE: speechHoldFile,
        PORT: '3001',
      },
    },
  ],
});
