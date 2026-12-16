import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/configure-app';
import { ModerationWorker } from '../src/moderation/moderation.worker';

let app: NestFastifyApplication;
let spec: any;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ModerationWorker)
    .useValue({})
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  configureApp(app);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  spec = (await app.inject({ method: 'GET', url: '/docs-json' })).json();
});
afterAll(() => app.close());

describe('Documentação OpenAPI (Swagger)', () => {
  it('serve a interface em /docs', async () => {
    const res = await app.inject({ method: 'GET', url: '/docs' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
  });

  it('documenta as três rotas de anúncios', () => {
    expect(Object.keys(spec.paths['/v1/ads'])).toEqual(expect.arrayContaining(['post', 'get']));
    expect(Object.keys(spec.paths['/v1/ads/{id}'])).toEqual(['get']);
  });

  describe('POST /v1/ads documenta as mesmas regras que a validação aplica', () => {
    const body = () => spec.paths['/v1/ads'].post.requestBody.content['application/json'].schema;

    it('campos obrigatórios', () => {
      expect(body().required.sort()).toEqual(['category', 'description', 'images', 'price', 'title']);
    });

    it('título de 10 a 100 caracteres', () => {
      expect(body().properties.title).toMatchObject({ type: 'string', minLength: 10, maxLength: 100 });
    });

    it('preço maior que zero, com centavos', () => {
      expect(body().properties.price).toMatchObject({ type: 'number', exclusiveMinimum: 0, multipleOf: 0.01 });
    });

    it('categorias aceitas', () => {
      expect(body().properties.category.enum).toEqual(
        ['eletronicos', 'moveis', 'veiculos', 'imoveis', 'esportes', 'colecionaveis'],
      );
    });

    it('ao menos 1 imagem', () => {
      expect(body().properties.images).toMatchObject({ type: 'array', minItems: 1 });
    });

    it('respostas: 201, 400, 401 e 415', () => {
      expect(Object.keys(spec.paths['/v1/ads'].post.responses).sort()).toEqual(['201', '400', '401', '415']);
    });

    it('exige token Bearer', () => {
      expect(spec.components.securitySchemes.bearer).toMatchObject({ type: 'http', scheme: 'bearer' });
      expect(spec.components.securitySchemes.bearer.bearerFormat).toBeUndefined();
      expect(spec.paths['/v1/ads'].post.security).toEqual([{ bearer: [] }]);
    });
  });

  it('leituras não pedem token', () => {
    expect(spec.paths['/v1/ads'].get.security).toBeUndefined();
    expect(spec.paths['/v1/ads/{id}'].get.security).toBeUndefined();
  });

  it('GET /v1/ads documenta os filtros, com status padrão "approved" explicado', () => {
    const params = spec.paths['/v1/ads'].get.parameters;
    expect(params.map((p: { name: string }) => p.name).sort()).toEqual(['category', 'page', 'pageSize', 'status']);
    expect(params.every((p: { in: string; required: boolean }) => p.in === 'query' && !p.required)).toBe(true);
    expect(params.find((p: { name: string }) => p.name === 'status').description).toMatch(/approved/);
  });

  it('GET /v1/ads/{id} documenta o 404', () => {
    expect(Object.keys(spec.paths['/v1/ads/{id}'].get.responses).sort()).toEqual(['200', '404']);
  });

  it('o anúncio devolvido documenta status e motivo da reprovação', () => {
    const ad = spec.components.schemas.Ad;
    expect(ad.properties.status.enum).toEqual(['pending', 'approved', 'rejected', 'failed']);
    expect(ad.properties.rejectionReason).toBeDefined();
  });

  it('o anúncio documentado tem só os campos públicos: sem datas, id interno ou dados da moderação', () => {
    expect(Object.keys(spec.components.schemas.Ad.properties).sort()).toEqual(
      ['category', 'description', 'id', 'images', 'price', 'rejectionReason', 'status', 'title'],
    );
  });
});
