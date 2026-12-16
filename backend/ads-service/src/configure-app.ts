import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { HttpExceptionFilter } from './common/http-exception.filter';
import { setupOpenApi } from './openapi';

export function configureApp(app: NestFastifyApplication): void {
  app.useGlobalFilters(new HttpExceptionFilter());
  app.getHttpAdapter().getInstance().removeContentTypeParser('text/plain');
  setupOpenApi(app);
}
