import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RateLimiter } from '../src/moderation/rate-limiter';

beforeEach(() => vi.useFakeTimers({ now: 0 }));
afterEach(() => vi.useRealTimers());

async function releaseTimes(limiter: RateLimiter, n: number): Promise<number[]> {
  const times: number[] = [];
  const all = Promise.all(Array.from({ length: n }, () => limiter.acquire().then(() => times.push(Date.now()))));
  await vi.runAllTimersAsync();
  await all;
  return times;
}

describe('Regra: nunca passar do limite de chamadas por segundo do provedor', () => {
  it('espaça chamadas simultâneas de vários workers', async () => {
    expect(await releaseTimes(new RateLimiter(4), 5)).toEqual([0, 250, 500, 750, 1000]);
  });

  it('não atrasa quem chega depois de o intervalo já ter passado', async () => {
    const limiter = new RateLimiter(4);
    await releaseTimes(limiter, 1);
    vi.setSystemTime(10_000);
    expect(await releaseTimes(limiter, 1)).toEqual([10_000]);
  });

  it('após um 429, segura todas as chamadas até o fim da pausa', async () => {
    const limiter = new RateLimiter(4);
    limiter.pauseFor(3000);
    expect(await releaseTimes(limiter, 2)).toEqual([3000, 3250]);
  });

  it('429 pausa também as chamadas que já aguardavam e mantém o espaçamento ao retomar', async () => {
    const limiter = new RateLimiter(4);
    const times: number[] = [];
    const pending = Promise.all(Array.from({ length: 4 }, () =>
      limiter.acquire().then(() => times.push(Date.now())),
    ));

    await vi.advanceTimersByTimeAsync(100);
    expect(times).toEqual([0]);
    limiter.pauseFor(3000);

    await vi.runAllTimersAsync();
    await pending;

    expect(times).toEqual([0, 3100, 3350, 3600]);
  });

  it('429 consecutivos prolongam a pausa das chamadas aguardando sem encurtar o prazo vigente', async () => {
    const limiter = new RateLimiter(4);
    const times: number[] = [];
    const pending = Promise.all(Array.from({ length: 3 }, () =>
      limiter.acquire().then(() => times.push(Date.now())),
    ));

    await vi.advanceTimersByTimeAsync(100);
    limiter.pauseFor(1000);
    await vi.advanceTimersByTimeAsync(100);
    limiter.pauseFor(3000);
    await vi.advanceTimersByTimeAsync(100);
    limiter.pauseFor(100);

    await vi.runAllTimersAsync();
    await pending;

    expect(times).toEqual([0, 3200, 3450]);
  });
});
