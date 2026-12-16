function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`Env var ${name} must be a non-negative integer, got "${raw}"`);
  }
  return value;
}

export const config = {
  port: int('PORT', 3000),
  apiToken: process.env.API_TOKEN ?? '',
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://ads:ads@localhost:5433/ads',
  moderation: {
    baseUrl: process.env.MODERATION_URL ?? 'http://localhost:8787',
    timeoutMs: int('MODERATION_TIMEOUT_MS', 5000),
    maxRequestsPerSecond: int('MODERATION_MAX_RPS', 4),
    concurrency: int('MODERATION_CONCURRENCY', 4),
    maxAttempts: int('MODERATION_MAX_ATTEMPTS', 10),
    pollIntervalMs: int('MODERATION_POLL_INTERVAL_MS', 500),
  },
};
