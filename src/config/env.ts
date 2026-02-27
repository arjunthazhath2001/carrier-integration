/**
 * Environment configuration.
 *
 * Loads .env via dotenv and validates that all required variables are present.
 * Throws a descriptive error at startup if anything is missing — fail-fast
 * is much friendlier than a cryptic "undefined" error deep in carrier code.
 *
 * Usage:
 *   import { config } from './config/env';
 *   console.log(config.ups.clientId);
 */

import dotenv from 'dotenv';
import path from 'path';

// Load .env from the project root (two levels up from src/config/)
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

// ---------------------------------------------------------------------------
// Config shape
// ---------------------------------------------------------------------------

export interface AppConfig {
  ups: {
    clientId: string;
    clientSecret: string;
    baseUrl: string;
  };
}

// ---------------------------------------------------------------------------
// Helper: read required env var or throw
// ---------------------------------------------------------------------------

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value || value.trim() === '') {
    throw new Error(
      `Missing required environment variable: ${name}\n` +
        `Copy .env.example to .env and set the value.`,
    );
  }
  return value.trim();
}

// ---------------------------------------------------------------------------
// Singleton config — evaluated once at module load time
// ---------------------------------------------------------------------------

export const config: AppConfig = {
  ups: {
    clientId: requireEnv('UPS_CLIENT_ID'),
    clientSecret: requireEnv('UPS_CLIENT_SECRET'),
    baseUrl: requireEnv('UPS_BASE_URL'),
  },
};
