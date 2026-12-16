import { Injectable, NotFoundException } from '@nestjs/common';
import type { CreateAdRequest, ListAdsRequest } from './ads.dto';
import { AdsRepository, type Ad } from './ads.repository';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AdPage {
  items: Ad[];
  pagination: { page: number; pageSize: number; totalItems: number; totalPages: number };
}

/**
 * Regras dos anúncios: todo anúncio nasce `pending`; a listagem pública (sem status) mostra só
 * os `approved`; o detalhe mostra qualquer status, para o autor ver o motivo da reprovação.
 * Só aceita o id externo (UUID) como identificador; o id interno nunca vem de fora.
 */
@Injectable()
export class AdsService {
  constructor(private readonly repo: AdsRepository) {}

  create(input: CreateAdRequest): Promise<Ad> {
    return this.repo.create(input);
  }

  async list({ status, category, page, pageSize }: ListAdsRequest): Promise<AdPage> {
    const { items, totalItems } = await this.repo.list({ status: status ?? 'approved', category, page, pageSize });
    return { items, pagination: { page, pageSize, totalItems, totalPages: Math.ceil(totalItems / pageSize) } };
  }

  async findByExternalId(externalId: string): Promise<Ad> {
    const ad = UUID.test(externalId) ? await this.repo.findByExternalId(externalId) : null;
    if (!ad) throw new NotFoundException();
    return ad;
  }
}
