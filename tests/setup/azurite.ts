/**
 * Vitest globalSetup: start an in-memory Azurite blob server on a free port
 * (see tests/support/azurite-server.ts) and provide its connection string.
 */
import type { TestProject } from 'vitest/node';
import { startAzurite } from '../support/azurite-server';

declare module 'vitest' {
  export interface ProvidedContext {
    azuriteConnectionString: string;
  }
}

export default async function setup(project: TestProject) {
  const azurite = await startAzurite();
  project.provide('azuriteConnectionString', azurite.connectionString);
  return async () => azurite.stop();
}
