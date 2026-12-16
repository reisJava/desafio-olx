import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AD_SCHEMAS } from './ads/ads.openapi';

export function setupOpenApi(app: NestFastifyApplication): void {
  const config = new DocumentBuilder()
    .setTitle('API de Anúncios')
    .setDescription(
      'Criação, listagem e detalhe de anúncios de um marketplace. Todo anúncio passa por moderação ' +
        'automática antes de ser publicado: `pending` → `approved` | `rejected` | `failed`.',
    )
    .setVersion('1.0')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: undefined, description: 'Exigido só para publicar anúncios.' }, 'bearer')
    .build();

  const document = SwaggerModule.createDocument(app, config);
  document.components = { ...document.components, schemas: { ...document.components?.schemas, ...AD_SCHEMAS } };
  SwaggerModule.setup('docs', app, document, { jsonDocumentUrl: 'docs-json' });
}
