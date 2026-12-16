import { describe, expect, it } from 'vitest';
import { AdsRepository } from '../src/ads/ads.repository';
import type { ModerationClient, ModerationResult } from '../src/moderation/moderation.client';
import { backoffDelay, ModerationService } from '../src/moderation/moderation.service';
import { RateLimiter } from '../src/moderation/rate-limiter';
import { useTestDatabase, validAd } from './helpers';

const prisma = useTestDatabase();
const repo = new AdsRepository(prisma);

function serviceWhereProviderAnswers(result: ModerationResult, maxAttempts = 3) {
  const client = { check: async () => result } as unknown as ModerationClient;
  const limiter = new RateLimiter(1000);
  const service = new ModerationService(repo, client, limiter, { maxAttempts, leaseMs: 30_000 });
  return { service, limiter };
}

async function stateOf(id: bigint) {
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT status::text, rejection_reason, moderation_attempts, last_error,
           next_attempt_at > now() AS deferred
    FROM ads WHERE id = ${id}`;
  return rows[0];
}

const timePasses = () => prisma.$executeRaw`UPDATE ads SET next_attempt_at = now()`;

describe('Regra: todo anúncio passa pela moderação antes de ser publicado', () => {
  it('anúncio novo começa pendente', async () => {
    const ad = await repo.create(validAd);
    expect(await stateOf(ad.id)).toMatchObject({ status: 'pending', moderation_attempts: 0 });
  });

  it('aprovado pela moderação: publicado', async () => {
    const ad = await repo.create(validAd);
    expect(await serviceWhereProviderAnswers({ kind: 'approved' }).service.moderateNext()).toBe(true);
    expect(await stateOf(ad.id)).toMatchObject({ status: 'approved' });
  });

  it('reprovado: fica rejected e o motivo é guardado', async () => {
    const ad = await repo.create(validAd);
    await serviceWhereProviderAnswers({ kind: 'rejected', reason: 'prohibited_item' }).service.moderateNext();
    expect(await stateOf(ad.id)).toMatchObject({ status: 'rejected', rejection_reason: 'prohibited_item' });
  });

  it('sem nada pendente, o worker não faz nada', async () => {
    expect(await serviceWhereProviderAnswers({ kind: 'approved' }).service.moderateNext()).toBe(false);
  });
});

describe('Regra: instabilidade da moderação atrasa a publicação, mas nunca perde o anúncio', () => {
  it('falha transitória: continua pendente, adiado, e a tentativa é contada', async () => {
    const ad = await repo.create(validAd);
    await serviceWhereProviderAnswers({ kind: 'transient', error: 'HTTP 500' }).service.moderateNext();
    expect(await stateOf(ad.id)).toMatchObject({
      status: 'pending',
      moderation_attempts: 1,
      last_error: 'HTTP 500',
      deferred: true,
    });
  });

  it('anúncio adiado não é retentado antes da hora', async () => {
    await repo.create(validAd);
    const { service } = serviceWhereProviderAnswers({ kind: 'transient', error: 'HTTP 500' });
    await service.moderateNext();
    expect(await service.moderateNext()).toBe(false);
  });

  it('esgotadas as tentativas, fica failed (não publicado, e visível como problema)', async () => {
    const ad = await repo.create(validAd);
    const { service } = serviceWhereProviderAnswers({ kind: 'transient', error: 'HTTP 500' }, 2);
    await service.moderateNext();
    await timePasses();
    await service.moderateNext();
    expect(await stateOf(ad.id)).toMatchObject({ status: 'failed', moderation_attempts: 2 });
  });

  it('429: adia sem gastar tentativa (a moderação nem avaliou) e segura todas as chamadas', async () => {
    const ad = await repo.create(validAd);
    const { service, limiter } = serviceWhereProviderAnswers({ kind: 'rate_limited', retryAfterMs: 60_000 });
    const pauses: number[] = [];
    limiter.pauseFor = (ms) => void pauses.push(ms);

    await service.moderateNext();
    expect(await stateOf(ad.id)).toMatchObject({ status: 'pending', moderation_attempts: 0, deferred: true });
    expect(pauses).toEqual([60_000]);
  });

  it('erro permanente (o provedor recusa o pedido): failed na hora, sem retry inútil', async () => {
    const ad = await repo.create(validAd);
    await serviceWhereProviderAnswers({ kind: 'permanent', error: 'HTTP 400' }).service.moderateNext();
    expect(await stateOf(ad.id)).toMatchObject({ status: 'failed', moderation_attempts: 1 });
  });
});

describe('Regra: vários workers em paralelo não moderam o mesmo anúncio', () => {
  it('cada anúncio pendente é entregue a um único worker', async () => {
    await Promise.all(Array.from({ length: 5 }, () => repo.create(validAd)));
    const claims = await Promise.all(Array.from({ length: 8 }, () => repo.claimNextForModeration(30_000)));
    const ids = claims.filter((c) => c !== null).map((c) => c.id);
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);
  });

  it('se o worker morre no meio, o anúncio volta para a fila quando a reserva expira', async () => {
    await repo.create(validAd);
    expect(await repo.claimNextForModeration(30_000)).not.toBeNull();
    expect(await repo.claimNextForModeration(30_000)).toBeNull();
    await timePasses();
    expect(await repo.claimNextForModeration(30_000)).not.toBeNull();
  });

  it('uma decisão atrasada não sobrescreve um anúncio já decidido', async () => {
    const ad = await repo.create(validAd);
    await repo.resolveModeration(ad.id, { status: 'approved' });
    await repo.resolveModeration(ad.id, { status: 'rejected', rejectionReason: 'prohibited_item' });
    expect(await stateOf(ad.id)).toMatchObject({ status: 'approved', rejection_reason: null });
  });
});

describe('Espera entre tentativas (backoff)', () => {
  it('dobra a cada tentativa, com jitter entre metade e o total, até no máximo 5 min', () => {
    expect(backoffDelay(0, () => 0)).toBe(500);
    expect(backoffDelay(0, () => 1)).toBe(1000);
    expect(backoffDelay(3, () => 1)).toBe(8000);
    expect(backoffDelay(20, () => 1)).toBe(300_000);
  });
});
