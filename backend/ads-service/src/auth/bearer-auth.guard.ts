import { type CanActivate, type ExecutionContext, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';

export const API_TOKEN = Symbol('API_TOKEN');

/**
 * Libera a rota só para quem envia `Authorization: Bearer <API_TOKEN>`. O token é um segredo
 * único, compartilhado com quem publica anúncios: não há usuários no escopo do desafio.
 * A comparação é feita sobre o SHA-256 dos dois lados com `timingSafeEqual`, para que o tempo
 * de resposta não revele quantos caracteres do token estão certos (e o hash iguala os tamanhos,
 * que o `timingSafeEqual` exige). Responde 401 com `WWW-Authenticate: Bearer` (RFC 6750).
 */
@Injectable()
export class BearerAuthGuard implements CanActivate {
  private readonly expected: Buffer;

  constructor(@Inject(API_TOKEN) token: string) {
    this.expected = sha256(token);
  }

  canActivate(context: ExecutionContext): boolean {
    const http = context.switchToHttp();
    const [scheme, token] = (http.getRequest<FastifyRequest>().headers.authorization ?? '').split(' ');
    if (scheme?.toLowerCase() === 'bearer' && token && timingSafeEqual(sha256(token), this.expected)) return true;
    void http.getResponse<FastifyReply>().header('WWW-Authenticate', 'Bearer');
    throw new UnauthorizedException({ error: 'unauthorized' });
  }
}

function sha256(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}
