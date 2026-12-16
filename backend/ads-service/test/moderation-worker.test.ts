import { describe, expect, it } from 'vitest';
import { AdsRepository } from '../src/ads/ads.repository';
import type { ModerationClient } from '../src/moderation/moderation.client';
import { ModerationService } from '../src/moderation/moderation.service';
import { ModerationWorker } from '../src/moderation/moderation.worker';
import { RateLimiter } from '../src/moderation/rate-limiter';
import { useTestDatabase, validAd } from './helpers';

const prisma = useTestDatabase();
const repo = new AdsRepository(prisma);

const approvingClient = { check: async () => ({ kind: 'approved' }) } as unknown as ModerationClient;
const service = new ModerationService(repo, approvingClient, new RateLimiter(1000), { maxAttempts: 3, leaseMs: 30_000 });

const countByStatus = async (status: 'pending' | 'approved') => prisma.ad.count({ where: { status } });

async function eventually(check: () => Promise<boolean>, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe('ModerationWorker', () => {
  it('modera a fila em segundo plano, inclusive anúncios que chegam depois de iniciado', async () => {
    const worker = new ModerationWorker(service, { concurrency: 2, pollIntervalMs: 10 });
    await Promise.all([repo.create(validAd), repo.create(validAd)]);
    worker.onApplicationBootstrap();
    await repo.create(validAd);

    await eventually(async () => (await countByStatus('approved')) === 3);
    await worker.beforeApplicationShutdown();
  });

  it('depois de parado, não pega mais nada da fila', async () => {
    const worker = new ModerationWorker(service, { concurrency: 2, pollIntervalMs: 10 });
    worker.onApplicationBootstrap();
    await worker.beforeApplicationShutdown();

    await repo.create(validAd);
    await new Promise((r) => setTimeout(r, 100));
    expect(await countByStatus('pending')).toBe(1);
  });
});
