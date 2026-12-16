const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Espaça o início das chamadas para que no máximo `maxPerSecond` comecem em qualquer janela
 * de um segundo, somando todos os loops do worker que compartilham esta instância.
 * `pauseFor` segura todos os chamadores; é usado quando o provedor responde 429.
 *
 * Vale só dentro do processo: várias instâncias do serviço precisariam de um limite
 * compartilhado (ex.: Redis).
 */
export class RateLimiter {
  private nextSlotAt = 0;
  private readonly intervalMs: number;

  constructor(maxPerSecond: number) {
    this.intervalMs = 1000 / maxPerSecond;
  }

  async acquire(): Promise<void> {
    while (true) {
      const now = Date.now();
      if (now >= this.nextSlotAt) {
        this.nextSlotAt = now + this.intervalMs;
        return;
      }
      await sleep(this.nextSlotAt - now);
    }
  }

  pauseFor(ms: number): void {
    this.nextSlotAt = Math.max(this.nextSlotAt, Date.now() + ms);
  }
}
