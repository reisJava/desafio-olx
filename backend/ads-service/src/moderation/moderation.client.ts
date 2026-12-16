export interface ModerationRequest {
  title: string;
  description: string;
  price: number;
  category: string;
}

export type ModerationResult =
  | { kind: 'approved' }
  | { kind: 'rejected'; reason: string }
  | { kind: 'rate_limited'; retryAfterMs: number }
  | { kind: 'transient'; error: string }
  | { kind: 'permanent'; error: string };

const DEFAULT_RETRY_AFTER_MS = 1000;

/**
 * Cliente HTTP do provedor de moderação. Nunca lança erro por problema do provedor ou da
 * rede: toda resposta vira um `ModerationResult` já classificado pelo que fazer a seguir
 * (aprovar, reprovar, esperar o 429, tentar de novo ou desistir). Aceita o motivo tanto em
 * `reason` (como diz a documentação) quanto em `rejection_reason` (o que o serviço envia).
 */
export class ModerationClient {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs: number,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async check({ title, description, price, category }: ModerationRequest): Promise<ModerationResult> {
    let response: Response;
    try {
      response = await this.fetchFn(new URL('/v1/moderation/check', this.baseUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, description, price, category }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const isTimeout = err instanceof DOMException && err.name === 'TimeoutError';
      return { kind: 'transient', error: isTimeout ? `timeout after ${this.timeoutMs}ms` : `network error: ${String(err)}` };
    }

    if (response.status === 429) {
      return { kind: 'rate_limited', retryAfterMs: parseRetryAfter(response.headers.get('retry-after')) };
    }
    if (response.status >= 500) {
      return { kind: 'transient', error: `HTTP ${response.status}` };
    }
    const body: unknown = await response.json().catch(() => null);
    if (response.status !== 200) {
      return { kind: 'permanent', error: `HTTP ${response.status}: ${JSON.stringify(body)}` };
    }
    return parseDecision(body);
  }
}

function parseDecision(body: unknown): ModerationResult {
  if (typeof body !== 'object' || body === null) {
    return { kind: 'transient', error: 'unexpected response body' };
  }
  const { status, reason, rejection_reason } = body as Record<string, unknown>;
  if (status === 'approved') return { kind: 'approved' };
  if (status === 'rejected') {
    const value = reason ?? rejection_reason;
    return { kind: 'rejected', reason: typeof value === 'string' && value !== '' ? value : 'unspecified' };
  }
  return { kind: 'transient', error: `unexpected moderation status: ${JSON.stringify(status)}` };
}

export function parseRetryAfter(header: string | null, now = Date.now()): number {
  if (!header) return DEFAULT_RETRY_AFTER_MS;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(header);
  if (!Number.isNaN(date)) return Math.max(0, date - now);
  return DEFAULT_RETRY_AFTER_MS;
}
