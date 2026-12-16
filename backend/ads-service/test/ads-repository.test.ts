import { describe, expect, it } from 'vitest';
import { AdsRepository } from '../src/ads/ads.repository';
import { useTestDatabase, validAd } from './helpers';

const prisma = useTestDatabase();
const repo = new AdsRepository(prisma);

const column = async (name: string) =>
  (await prisma.$queryRaw<{ data_type: string; column_default: string | null }[]>`
    SELECT data_type, column_default FROM information_schema.columns
    WHERE table_name = 'ads' AND column_name = ${name}`)[0];

describe('Identificação dos anúncios', () => {
  it('id interno: bigserial, gerado pelo banco em sequência', async () => {
    expect(await column('id')).toMatchObject({ data_type: 'bigint', column_default: expect.stringMatching(/^nextval/) });
    const first = await repo.create(validAd);
    const second = await repo.create(validAd);
    expect(typeof first.id).toBe('bigint');
    expect(second.id).toBeGreaterThan(first.id);
  });

  it('id externo: UUID gerado pelo banco, único por anúncio', async () => {
    expect((await column('external_id'))?.data_type).toBe('uuid');
    const a = await repo.create(validAd);
    const b = await repo.create(validAd);
    expect(a.externalId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(a.externalId).not.toBe(b.externalId);
  });

  it('busca pelo id externo', async () => {
    const ad = await repo.create(validAd);
    expect(await repo.findByExternalId(ad.externalId)).toMatchObject({ id: ad.id, externalId: ad.externalId });
  });
});
