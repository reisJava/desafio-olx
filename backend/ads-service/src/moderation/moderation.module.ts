import { Module } from '@nestjs/common';
import { AdsModule } from '../ads/ads.module';
import { config } from '../config';
import { ModerationClient } from './moderation.client';
import { MODERATION_OPTIONS, ModerationService } from './moderation.service';
import { ModerationWorker, WORKER_OPTIONS } from './moderation.worker';
import { RateLimiter } from './rate-limiter';

const m = config.moderation;

@Module({
  imports: [AdsModule],
  providers: [
    ModerationService,
    ModerationWorker,
    { provide: ModerationClient, useFactory: () => new ModerationClient(m.baseUrl, m.timeoutMs) },
    { provide: RateLimiter, useFactory: () => new RateLimiter(m.maxRequestsPerSecond) },
    { provide: MODERATION_OPTIONS, useValue: { maxAttempts: m.maxAttempts, leaseMs: m.timeoutMs + 10_000 } },
    { provide: WORKER_OPTIONS, useValue: { concurrency: m.concurrency, pollIntervalMs: m.pollIntervalMs } },
  ],
})
export class ModerationModule {}
