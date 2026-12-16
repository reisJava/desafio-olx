import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { ModerationService } from './moderation.service';

export const WORKER_OPTIONS = Symbol('WORKER_OPTIONS');

export interface WorkerOptions {
  concurrency: number;
  pollIntervalMs: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Só o mecanismo: mantém `concurrency` loops chamando o ModerationService enquanto a
 * aplicação está no ar. Os loops compartilham o RateLimiter do ModerationService, então o
 * provedor recebe um ritmo constante de chamadas, qualquer que seja o número de loops.
 * Um erro no loop (ex.: banco fora do ar) é logado e o loop continua; a reserva (lease)
 * devolve o anúncio para a fila.
 */
@Injectable()
export class ModerationWorker implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly log = new Logger(ModerationWorker.name);
  private running = false;
  private loops: Promise<void>[] = [];

  constructor(
    private readonly moderation: ModerationService,
    @Inject(WORKER_OPTIONS) private readonly options: WorkerOptions,
  ) {}

  onApplicationBootstrap(): void {
    if (this.running) return;
    this.running = true;
    this.loops = Array.from({ length: this.options.concurrency }, () => this.loop());
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.running = false;
    await Promise.all(this.loops);
  }

  private async loop(): Promise<void> {
    while (this.running) {
      try {
        if (!(await this.moderation.moderateNext())) await sleep(this.options.pollIntervalMs);
      } catch (err) {
        this.log.error(err, 'moderation loop error');
        await sleep(this.options.pollIntervalMs);
      }
    }
  }
}
