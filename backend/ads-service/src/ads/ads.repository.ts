import { Injectable } from '@nestjs/common';
import type { AdStatus } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateAdRequest } from './ads.dto';
import type { Category } from './validation';

export type { AdStatus };

export interface Ad {
  id: bigint;
  externalId: string;
  title: string;
  description: string;
  price: number;
  category: Category;
  images: string[];
  status: AdStatus;
  rejectionReason: string | null;
}

export interface ClaimedAd extends Ad {
  moderationAttempts: number;
}

export interface AdFilter {
  status: AdStatus;
  category?: Category;
  page: number;
  pageSize: number;
}

const AD_FIELDS = {
  id: true,
  externalId: true,
  title: true,
  description: true,
  price: true,
  category: true,
  images: true,
  status: true,
  rejectionReason: true,
} as const;

type AdRow = Omit<Ad, 'price' | 'category'> & { price: { toNumber(): number }; category: string };

function toAd(row: AdRow): Ad {
  return { ...row, price: row.price.toNumber(), category: row.category as Category };
}

/**
 * Todo acesso a dados dos anúncios, incluindo a fila de moderação.
 *
 * Cada anúncio tem dois ids: `id` (bigserial), interno, usado em consultas, ordenação e na
 * fila; e `externalId` (UUID), o único que a API aceita e devolve. Os dados de controle da
 * moderação (`moderationAttempts`, `nextAttemptAt`, `lastError`) não são carregados no `Ad`.
 *
 * A própria tabela é a fila: o worker reserva um anúncio pendente com `FOR UPDATE SKIP LOCKED`
 * (SQL puro, porque a API do Prisma não expressa isso) e empurra o `next_attempt_at` para a
 * frente. Se o worker morrer, o anúncio volta a ficar disponível quando a reserva expira.
 * Toda mudança de status exige `status = 'pending'`, para uma decisão atrasada não
 * sobrescrever outra.
 */
@Injectable()
export class AdsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(input: CreateAdRequest & { createdAt?: Date }): Promise<Ad> {
    return toAd(await this.prisma.ad.create({ data: input, select: AD_FIELDS }));
  }

  async findByExternalId(externalId: string): Promise<Ad | null> {
    const row = await this.prisma.ad.findUnique({ where: { externalId }, select: AD_FIELDS });
    return row ? toAd(row) : null;
  }

  async list(filter: AdFilter): Promise<{ items: Ad[]; totalItems: number }> {
    const where = { status: filter.status, category: filter.category };
    const [rows, totalItems] = await this.prisma.$transaction([
      this.prisma.ad.findMany({
        where,
        select: AD_FIELDS,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (filter.page - 1) * filter.pageSize,
        take: filter.pageSize,
      }),
      this.prisma.ad.count({ where }),
    ]);
    return { items: rows.map(toAd), totalItems };
  }

  async isEmpty(): Promise<boolean> {
    return (await this.prisma.ad.findFirst({ select: { id: true } })) === null;
  }

  async claimNextForModeration(leaseMs: number): Promise<ClaimedAd | null> {
    const claimed = await this.prisma.$queryRaw<{ id: bigint; moderation_attempts: number }[]>`
      UPDATE ads SET next_attempt_at = now() + make_interval(secs => ${leaseMs} / 1000.0)
      WHERE id = (
        SELECT id FROM ads
        WHERE status = 'pending' AND next_attempt_at <= now()
        ORDER BY next_attempt_at
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, moderation_attempts`;
    const row = claimed[0];
    if (!row) return null;
    const ad = await this.prisma.ad.findUnique({ where: { id: row.id }, select: AD_FIELDS });
    return ad && { ...toAd(ad), moderationAttempts: row.moderation_attempts };
  }

  async resolveModeration(
    id: bigint,
    outcome: { status: Exclude<AdStatus, 'pending'>; rejectionReason?: string; error?: string },
  ): Promise<void> {
    await this.prisma.ad.updateMany({
      where: { id, status: 'pending' },
      data: {
        status: outcome.status,
        rejectionReason: outcome.rejectionReason ?? null,
        lastError: outcome.error ?? null,
        moderationAttempts: { increment: 1 },
      },
    });
  }

  async scheduleRetry(id: bigint, delayMs: number, error: string, countsAsAttempt: boolean): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE ads SET next_attempt_at = now() + make_interval(secs => ${delayMs} / 1000.0),
        last_error = ${error},
        moderation_attempts = moderation_attempts + ${countsAsAttempt ? 1 : 0}::int,
        updated_at = now()
      WHERE id = ${id} AND status = 'pending'`;
  }
}
