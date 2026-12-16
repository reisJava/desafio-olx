import { describe, expect, it } from 'vitest';
import { ModerationClient, parseRetryAfter } from '../src/moderation/moderation.client';

const ad = { title: 'Bicicleta aro 29', description: 'nova', price: 100, category: 'esportes' };

function providerAnswering(status: number, body: unknown, headers: Record<string, string> = {}) {
  const fetchFn = async () => new Response(JSON.stringify(body), { status, headers });
  return new ModerationClient('http://moderation.test', 1000, fetchFn as typeof fetch);
}

describe('Regra: a resposta da moderação vira uma decisão clara', () => {
  it('aprovado', async () => {
    expect(await providerAnswering(200, { status: 'approved' }).check(ad)).toEqual({ kind: 'approved' });
  });

  it('reprovado, com o motivo em `rejection_reason` (o que o serviço realmente envia)', async () => {
    const result = await providerAnswering(200, { status: 'rejected', rejection_reason: 'prohibited_item' }).check(ad);
    expect(result).toEqual({ kind: 'rejected', reason: 'prohibited_item' });
  });

  it('reprovado, com o motivo em `reason` (o que a documentação diz)', async () => {
    const result = await providerAnswering(200, { status: 'rejected', reason: 'price_out_of_range' }).check(ad);
    expect(result).toEqual({ kind: 'rejected', reason: 'price_out_of_range' });
  });

  it('reprovado sem motivo informado não fica sem motivo', async () => {
    expect(await providerAnswering(200, { status: 'rejected' }).check(ad)).toEqual({
      kind: 'rejected',
      reason: 'unspecified',
    });
  });

  it('envia ao provedor apenas os campos do contrato dele', async () => {
    let sent: unknown;
    const fetchFn = async (_url: unknown, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ status: 'approved' }));
    };
    await new ModerationClient('http://moderation.test', 1000, fetchFn as typeof fetch).check({
      ...ad,
      images: ['https://x.com/a.jpg'],
    } as typeof ad);
    expect(sent).toEqual(ad);
  });
});

describe('Regra: falhas do provedor nunca viram exceção, e sim instrução do que fazer', () => {
  it('429: esperar o tempo do Retry-After', async () => {
    const result = await providerAnswering(429, { error: 'too_many_requests' }, { 'Retry-After': '3' }).check(ad);
    expect(result).toEqual({ kind: 'rate_limited', retryAfterMs: 3000 });
  });

  it('5xx: tentar de novo depois (transitório)', async () => {
    expect(await providerAnswering(500, { error: 'internal_error' }).check(ad)).toMatchObject({ kind: 'transient' });
  });

  it('400: não adianta repetir o mesmo pedido (permanente)', async () => {
    expect(await providerAnswering(400, { error: 'validation_error' }).check(ad)).toMatchObject({ kind: 'permanent' });
  });

  it('status desconhecido num 200: não adivinha, trata como transitório', async () => {
    expect(await providerAnswering(200, { status: 'maybe' }).check(ad)).toMatchObject({ kind: 'transient' });
  });

  it('corpo que não é JSON: transitório', async () => {
    const fetchFn = async () => new Response('<html>oops</html>', { status: 200 });
    const client = new ModerationClient('http://moderation.test', 1000, fetchFn as typeof fetch);
    expect(await client.check(ad)).toMatchObject({ kind: 'transient' });
  });

  it('provedor lento: desiste no timeout', async () => {
    const hangingFetch = (_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
      });
    const client = new ModerationClient('http://moderation.test', 20, hangingFetch as typeof fetch);
    expect(await client.check(ad)).toEqual({ kind: 'transient', error: 'timeout after 20ms' });
  });

  it('falha de rede: transitório', async () => {
    const failingFetch = async () => {
      throw new TypeError('fetch failed');
    };
    const client = new ModerationClient('http://moderation.test', 1000, failingFetch as typeof fetch);
    expect(await client.check(ad)).toMatchObject({ kind: 'transient' });
  });
});

describe('Retry-After', () => {
  const now = Date.parse('2026-01-01T00:00:00Z');
  it('em segundos', () => expect(parseRetryAfter('2', now)).toBe(2000));
  it('como data HTTP', () => expect(parseRetryAfter('Thu, 01 Jan 2026 00:00:05 GMT', now)).toBe(5000));
  it('ausente ou inválido: 1s', () => {
    expect(parseRetryAfter(null, now)).toBe(1000);
    expect(parseRetryAfter('soon', now)).toBe(1000);
  });
});
