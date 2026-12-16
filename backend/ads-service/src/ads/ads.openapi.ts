import { applyDecorators } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiParam, ApiQuery, ApiResponse } from '@nestjs/swagger';
import { z } from 'zod';
import { listQuerySchema, newAdSchema } from './validation';

type JsonSchema = Record<string, unknown> & { properties?: Record<string, JsonSchema> };

function fromZod(schema: z.ZodType): JsonSchema {
  const { $schema: _ignored, ...json } = z.toJSONSchema(schema, { io: 'input' }) as JsonSchema;
  for (const prop of Object.values(json.properties ?? {})) {
    if (prop.maximum === Number.MAX_SAFE_INTEGER) delete prop.maximum;
  }
  return json;
}

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

export const AD_SCHEMAS: Record<string, JsonSchema> = {
  Ad: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid', description: 'Id externo do anúncio: o único que a API aceita e devolve.' },
      title: { type: 'string' },
      description: { type: 'string' },
      price: { type: 'number', description: 'Em reais.', example: 1250.5 },
      category: { type: 'string', example: 'esportes' },
      images: { type: 'array', items: { type: 'string', format: 'uri' } },
      status: {
        type: 'string',
        enum: ['pending', 'approved', 'rejected', 'failed'],
        description:
          '`pending`: aguardando moderação. `approved`: publicado. `rejected`: reprovado (ver `rejectionReason`). ' +
          '`failed`: a moderação não pôde ser concluída.',
      },
      rejectionReason: {
        type: 'string',
        nullable: true,
        description: 'Preenchido quando `rejected`.',
        example: 'contact_info_not_allowed',
      },
    },
  },
  AdPage: {
    type: 'object',
    properties: {
      data: { type: 'array', items: ref('Ad') },
      pagination: {
        type: 'object',
        properties: {
          page: { type: 'integer', example: 1 },
          pageSize: { type: 'integer', example: 20 },
          totalItems: { type: 'integer', example: 57 },
          totalPages: { type: 'integer', example: 3 },
        },
      },
    },
  },
  ValidationError: {
    type: 'object',
    properties: {
      error: { type: 'string', example: 'validation_error' },
      details: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            field: { type: 'string', example: 'title' },
            message: { type: 'string', example: 'must have between 10 and 100 characters' },
          },
        },
      },
    },
  },
  Error: {
    type: 'object',
    properties: { error: { type: 'string', example: 'not_found' } },
  },
};

const QUERY_DESCRIPTIONS: Record<string, string> = {
  status: 'Padrão: `approved` (a listagem pública). Use outro status para ver pendentes, reprovados ou com falha.',
  category: 'Filtra por categoria.',
  page: 'Página, a partir de 1.',
  pageSize: 'Itens por página (1 a 100).',
};

export const ApiCreateAd = () =>
  applyDecorators(
    ApiOperation({
      summary: 'Publica um anúncio',
      description:
        'O anúncio é gravado como `pending` e moderado de forma assíncrona (normalmente em poucos segundos). ' +
        'Acompanhe o resultado em `GET /v1/ads/{id}`.',
    }),
    ApiBody({
      schema: {
        ...fromZod(newAdSchema),
        example: {
          title: 'Bicicleta aro 29 Shimano',
          description: 'Freio a disco, 21 marchas.',
          price: 1250.5,
          category: 'esportes',
          images: ['https://picsum.photos/seed/bike/600/400'],
        },
      },
    }),
    ApiResponse({
      status: 201,
      description: 'Criado, pendente de moderação.',
      schema: ref('Ad'),
      headers: { Location: { description: 'URL do anúncio criado.', schema: { type: 'string' } } },
    }),
    ApiBearerAuth('bearer'),
    ApiResponse({ status: 400, description: 'Dados inválidos: um item em `details` por campo.', schema: ref('ValidationError') }),
    ApiResponse({ status: 401, description: 'Token ausente ou inválido (`Authorization: Bearer <token>`).', schema: ref('Error') }),
    ApiResponse({ status: 415, description: 'O corpo não é JSON.', schema: ref('Error') }),
  );

export const ApiListAds = () =>
  applyDecorators(
    ApiOperation({ summary: 'Lista anúncios, do mais recente para o mais antigo' }),
    ...Object.entries(fromZod(listQuerySchema).properties ?? {}).map(([name, schema]) =>
      ApiQuery({ name, required: false, schema, description: QUERY_DESCRIPTIONS[name] }),
    ),
    ApiResponse({ status: 200, description: 'Página de anúncios.', schema: ref('AdPage') }),
    ApiResponse({ status: 400, description: 'Parâmetro inválido.', schema: ref('ValidationError') }),
  );

export const ApiGetAd = () =>
  applyDecorators(
    ApiOperation({ summary: 'Detalhe de um anúncio, em qualquer status (inclui o motivo da reprovação)' }),
    ApiParam({ name: 'id', description: 'Id externo (UUID) devolvido na criação.', schema: { type: 'string', format: 'uuid' } }),
    ApiResponse({ status: 200, description: 'O anúncio.', schema: ref('Ad') }),
    ApiResponse({ status: 404, description: 'Anúncio inexistente ou id malformado.', schema: ref('Error') }),
  );
