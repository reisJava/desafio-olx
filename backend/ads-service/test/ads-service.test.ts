import { NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { AdsRepository } from '../src/ads/ads.repository';
import { AdsService } from '../src/ads/ads.service';
import { useTestDatabase, validAd } from './helpers';

const prisma = useTestDatabase();
const repo = new AdsRepository(prisma);
const service = new AdsService(repo);

const setStatus = (id: bigint, status: 'approved' | 'rejected') =>
  prisma.ad.update({ where: { id }, data: { status } });

describe('AdsService', () => {
  describe('criar', () => {
    it('todo anúncio novo entra pendente de moderação, sem motivo de reprovação', async () => {
      const ad = await service.create(validAd);
      expect(ad).toMatchObject({ ...validAd, status: 'pending', rejectionReason: null });
    });
  });

  describe('listar', () => {
    it('sem status informado, mostra só os aprovados (o que o público pode ver)', async () => {
      const approved = await service.create({ ...validAd, title: 'Anuncio aprovado' });
      await service.create({ ...validAd, title: 'Anuncio pendente' });
      await setStatus(approved.id, 'approved');

      const { items } = await service.list({ page: 1, pageSize: 20 });
      expect(items.map((a) => a.title)).toEqual(['Anuncio aprovado']);
    });

    it('com status informado, mostra os daquele status', async () => {
      const ad = await service.create(validAd);
      await setStatus(ad.id, 'rejected');
      const { items } = await service.list({ status: 'rejected', page: 1, pageSize: 20 });
      expect(items.map((a) => a.id)).toEqual([ad.id]);
    });

    it('calcula o total de páginas a partir do total de itens', async () => {
      for (let i = 0; i < 5; i++) await setStatus((await service.create(validAd)).id, 'approved');
      const { pagination } = await service.list({ page: 2, pageSize: 2 });
      expect(pagination).toEqual({ page: 2, pageSize: 2, totalItems: 5, totalPages: 3 });
    });

    it('sem nenhum anúncio, zero páginas', async () => {
      const { pagination } = await service.list({ page: 1, pageSize: 20 });
      expect(pagination).toMatchObject({ totalItems: 0, totalPages: 0 });
    });
  });

  describe('detalhar', () => {
    it('pelo id externo, em qualquer status', async () => {
      const ad = await service.create(validAd);
      expect(await service.findByExternalId(ad.externalId)).toMatchObject({ id: ad.id, status: 'pending' });
    });

    it('o id interno não é aceito como identificador', async () => {
      const ad = await service.create(validAd);
      await expect(service.findByExternalId(String(ad.id))).rejects.toBeInstanceOf(NotFoundException);
    });

    it.each([
      ['inexistente', '00000000-0000-0000-0000-000000000000'],
      ['com id malformado', 'nao-e-uuid'],
    ])('anúncio %s: NotFound', async (_name, id) => {
      await expect(service.findByExternalId(id)).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
