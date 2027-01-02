import { defineConfig, devices } from '@playwright/test';

// Browser smoke tests run against the production build, in the Chrome that is already installed
// on the machine (and on GitHub's runners), so no browser download is needed.
const chrome = { channel: 'chrome', launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'] } };
const { defaultBrowserType: _w, ...iPhone } = devices['iPhone 15 Pro'];
export default defineConfig({
  testDir: 'e2e',
  timeout: 120_000,
  retries: process.env.CI ? 1 : 0,
  // One test at a time on the build machine: two of the tests measure speed (canvas frame rate, an optimizer run)
  // and fail when another test, such as the path-traced render, is using the processor at the same time.
  workers: process.env.CI ? 1 : undefined,
  use: { baseURL: 'http://localhost:4173' },
  projects: [
    { name: 'desktop', testIgnore: ['phone.spec.ts', 'blind-import.spec.ts'], use: { ...chrome, viewport: { width: 1440, height: 900 } } },
    // The phone interface at the size of an iPhone, with touch. WEBKIT=1 also runs it in WebKit, the engine of
    // Safari and of every browser on iPhones ("npx playwright install webkit" first).
    { name: 'phone', testMatch: 'phone.spec.ts', use: { ...iPhone, ...chrome } },
    ...(process.env.WEBKIT ? [{ name: 'phone-webkit', testMatch: 'phone.spec.ts', use: { ...iPhone, browserName: 'webkit' as const } }] : []),
  ],
  webServer: { command: 'npx vite preview --port 4173 --strictPort', url: 'http://localhost:4173', reuseExistingServer: true, timeout: 60_000 },
});
