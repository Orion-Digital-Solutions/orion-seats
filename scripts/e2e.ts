/**
 * Runs the Playwright acceptance suite against a production build:
 *   npm run test:e2e            (builds first)
 *   npm run test:e2e -- --grep booking     (extra args go to playwright)
 *
 * Starts its own in-memory Azurite (random key) and the app on free ports,
 * seeds the sample data, runs the tests, then stops everything. Never touches
 * your local Azurite or Azure.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { freePort, startAzurite, waitForPort } from '../tests/support/azurite-server';

async function main() {
  const azurite = await startAzurite();
  const port = await freePort();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'production' as const,
    STORAGE_EMULATOR: 'true',
    AZURITE_CONNECTION_STRING: azurite.connectionString,
    STORAGE_CONTAINER: 'seats',
    DEV_LOGIN: 'true',
    AUTH_TRUST_HOST: 'true',
    AUTH_URL: `http://localhost:${port}`,
    AUTH_SECRET: randomBytes(32).toString('base64'),
    APP_TIMEZONE: 'Africa/Cairo',
    PORT: String(port),
  };
  // Run node CLIs directly (no shell), so arguments such as --grep patterns are passed as is.
  const run = (cli: string, args: string[], extra: Record<string, string> = {}) =>
    spawnSync(process.execPath, [cli, ...args], { stdio: 'inherit', env: { ...env, ...extra } });

  let code = 1;
  const app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', String(port)], {
    env, stdio: ['ignore', 'ignore', 'inherit'],
  });
  try {
    if (run('node_modules/tsx/dist/cli.mjs', ['--conditions', 'react-server', 'scripts/seed-dev.ts', '--reset']).status !== 0) throw new Error('seed failed');
    await waitForPort(port, app);
    code = run('node_modules/@playwright/test/cli.js', ['test', ...process.argv.slice(2)], { E2E_BASE_URL: `http://localhost:${port}` }).status ?? 1;
  } finally {
    app.kill();
    azurite.stop();
  }
  process.exit(code);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
