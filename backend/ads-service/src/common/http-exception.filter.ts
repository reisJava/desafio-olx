import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { FastifyReply } from 'fastify';

const CODES: Record<number, string> = {
  400: 'invalid_request',
  404: 'not_found',
  413: 'payload_too_large',
  415: 'unsupported_media_type',
};

/**
 * Todo erro sai como `{ "error": "<codigo>", ... }`, inclusive as exceções do próprio Nest e
 * as do Fastify (JSON malformado, corpo grande demais, content-type errado). Erros 5xx nunca
 * expõem detalhes.
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly log = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const reply = host.switchToHttp().getResponse<FastifyReply>();
    const status = statusOf(exception);

    if (status >= 500) {
      this.log.error(exception);
      void reply.code(500).send({ error: 'internal_error' });
      return;
    }
    const body = exception instanceof HttpException ? exception.getResponse() : null;
    if (isApiError(body)) {
      void reply.code(status).send(body);
      return;
    }
    void reply.code(status).send({ error: CODES[status] ?? 'invalid_request' });
  }
}

function statusOf(exception: unknown): number {
  if (exception instanceof HttpException) return exception.getStatus();
  const status = (exception as { statusCode?: unknown } | null)?.statusCode;
  return typeof status === 'number' ? status : 500;
}

function isApiError(body: unknown): body is { error: string } {
  return typeof body === 'object' && body !== null && typeof (body as { error?: unknown }).error === 'string'
    && !('statusCode' in body);
}
