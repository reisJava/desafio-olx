import { Inject, Injectable, Logger } from '@nestjs/common';
import { AdsRepository, type ClaimedAd } from '../ads/ads.repository';
import { ModerationClient } from './moderation.client';
import { RateLimiter } from './rate-limiter';

export const MODERATION_OPTIONS = Symbol('MODERATION_OPTIONS');

export interface ModerationOptions {
  maxAttempts: number;
  leaseMs: number;
}

const BACKOFF_BASE_MS = 1000;
const BACKOFF_MAX_MS = 5 * 60 * 1000;

export function backoffDelay(attempt: number, random: () => number = Math.random): number {
  const exp = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** attempt);
  return exp / 2 + random() * (exp / 2);
}

/**
 * A política de moderação: pega o próximo anúncio pendente, consulta o provedor e decide o
 * que acontece com o anúncio para cada resposta possível. Não sabe nada de loops nem de tempo.
 *
 * Falha transitória volta para a fila com backoff exponencial e jitter, até `maxAttempts`;
 * 429 adia sem contar tentativa (o provedor nem avaliou o anúncio) e pausa o RateLimiter;
 * erro permanente vira `failed` na hora. Os logs usam o id externo do anúncio.
 */
@Injectable()
export class ModerationService {
  private readonly log = new Logger(ModerationService.name);

  constructor(
    private readonly repo: AdsRepository,
    private readonly client: ModerationClient,
    private readonly limiter: RateLimiter,
    @Inject(MODERATION_OPTIONS) private readonly options: ModerationOptions,
  ) {}

  async moderateNext(): Promise<boolean> {
    await this.limiter.acquire();
    const ad = await this.repo.claimNextForModeration(this.options.leaseMs);
    if (!ad) return false;
    await this.moderate(ad);
    return true;
  }

  private async moderate(ad: ClaimedAd): Promise<void> {
    const result = await this.client.check(ad);

    switch (result.kind) {
      case 'approved':
        return this.repo.resolveModeration(ad.id, { status: 'approved' });

      case 'rejected':
        return this.repo.resolveModeration(ad.id, { status: 'rejected', rejectionReason: result.reason });

      case 'rate_limited':
        this.limiter.pauseFor(result.retryAfterMs);
        return this.repo.scheduleRetry(ad.id, result.retryAfterMs, 'rate limited (429)', false);

      case 'permanent':
        this.log.error({ adId: ad.externalId, error: result.error }, 'moderation refused the request; giving up');
        return this.repo.resolveModeration(ad.id, { status: 'failed', error: result.error });

      case 'transient': {
        const attempts = ad.moderationAttempts + 1;
        if (attempts >= this.options.maxAttempts) {
          this.log.error({ adId: ad.externalId, attempts, error: result.error }, 'moderation retries exhausted');
          return this.repo.resolveModeration(ad.id, { status: 'failed', error: result.error });
        }
        const delayMs = backoffDelay(ad.moderationAttempts);
        this.log.warn({ adId: ad.externalId, attempts, delayMs: Math.round(delayMs), error: result.error }, 'moderation failed; will retry');
        return this.repo.scheduleRetry(ad.id, delayMs, result.error, true);
      }
    }
  }
}
