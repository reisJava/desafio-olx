import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AdsRepository } from '../src/ads/ads.repository';
import { AppModule } from '../src/app.module';
import { config } from '../src/config';
import { configureApp } from '../src/configure-app';
import type { ModerationClient, ModerationResult } from '../src/moderation/moderation.client';
import { ModerationService } from '../src/moderation/moderation.service';
import { ModerationWorker } from '../src/moderation/moderation.worker';
import { RateLimiter } from '../src/moderation/rate-limiter';
import { useTestDatabase, validAd } from './helpers';

const prisma = useTestDatabase();
let app: NestFastifyApplication;
let repo: AdsRepository;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ModerationWorker)
    .useValue({})
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  configureApp(app);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  repo = app.get(AdsRepository);
});
afterAll(() => app.close());

const AUTH = `Bearer ${config.apiToken}`;
const post = (payload: object | string, contentType = 'application/json', authorization: string | null = AUTH) =>
  app.inject({
    method: 'POST',
    url: '/v1/ads',
    headers: { 'content-type': contentType, ...(authorization === null ? {} : { authorization }) },
    payload,
  });
const get = (url: string) => app.inject({ method: 'GET', url });
const titles = (res: { json(): { data: { title: string }[] } }) => res.json().data.map((a) => a.title);

async function moderateAll(answers: Record<string, ModerationResult> = {}) {
  const client = {
    check: async ({ title }: { title: string }) => answers[title] ?? { kind: 'approved' },
  } as unknown as ModerationClient;
  const moderation = new ModerationService(repo, client, new RateLimiter(1000), { maxAttempts: 3, leaseMs: 30_000 });
  while (await moderation.moderateNext());
}

async function publish(n: number, category = 'esportes') {
  for (let i = 0; i < n; i++) {
    await repo.create({ ...validAd, title: `${category} anuncio ${i}`, category: category as 'esportes', createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)) });
  }
  await moderateAll();
}

describe('POST /v1/ads: publicar um anúncio', () => {
  it('aceita o anúncio, informa que está pendente de moderação e onde consultá-lo', async () => {
    const res = await post(validAd);
    expect(res.statusCode).toBe(201);
    const ad = res.json();
    expect(ad).toMatchObject({ ...validAd, status: 'pending', rejectionReason: null });
    expect(res.headers.location).toBe(`/v1/ads/${ad.id}`);
  });

  it('anúncio ainda não moderado não aparece na listagem', async () => {
    await post(validAd);
    expect((await get('/v1/ads')).json().data).toEqual([]);
  });

  it('dados inválidos: 400 com cada campo problemático', async () => {
    const res = await post({ ...validAd, title: 'curto', price: 0 });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error: 'validation_error',
      details: [
        { field: 'title', message: expect.any(String) },
        { field: 'price', message: expect.any(String) },
      ],
    });
  });

  it('JSON malformado: 400', async () => {
    expect((await post('{not json')).statusCode).toBe(400);
  });

  it('corpo que não é JSON: 415', async () => {
    const res = await post('hello', 'text/plain');
    expect(res.statusCode).toBe(415);
    expect(res.json().error).toBe('unsupported_media_type');
  });
});

describe('Autenticação Bearer: só quem tem o token publica', () => {
  async function expectUnauthorized(authorization: string | null) {
    const res = await post(validAd, 'application/json', authorization);
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'unauthorized' });
    expect(res.headers['www-authenticate']).toBe('Bearer');
    expect(await prisma.ad.count()).toBe(0);
  }

  it('sem o header Authorization: 401 e nada é gravado', () => expectUnauthorized(null));

  it('token errado: 401', () => expectUnauthorized('Bearer token-errado'));

  it('token certo com outro esquema (Basic): 401', () => expectUnauthorized(`Basic ${config.apiToken}`));

  it('"Bearer" sem token: 401', () => expectUnauthorized('Bearer '));

  it('o esquema não diferencia maiúsculas (RFC 7235)', async () => {
    expect((await post(validAd, 'application/json', `bearer ${config.apiToken}`)).statusCode).toBe(201);
  });

  it('a autenticação vem antes da validação: sem token, dados inválidos também dão 401', async () => {
    expect((await post({ title: 'curto' }, 'application/json', null)).statusCode).toBe(401);
  });

  it('listagem, detalhe e health continuam públicos', async () => {
    const { id } = (await post(validAd)).json();
    expect((await get('/v1/ads')).statusCode).toBe(200);
    expect((await get(`/v1/ads/${id}`)).statusCode).toBe(200);
    expect((await get('/health')).statusCode).toBe(200);
  });
});

describe('GET /v1/ads: listar anúncios', () => {
  it('pagina do mais recente para o mais antigo', async () => {
    await publish(5);
    const page1 = await get('/v1/ads?pageSize=2');
    expect(titles(page1)).toEqual(['esportes anuncio 4', 'esportes anuncio 3']);
    expect(page1.json().pagination).toEqual({ page: 1, pageSize: 2, totalItems: 5, totalPages: 3 });
    expect(titles(await get('/v1/ads?pageSize=2&page=3'))).toEqual(['esportes anuncio 0']);
  });

  it('página além da última: lista vazia, com o total real', async () => {
    await publish(1);
    const res = await get('/v1/ads?page=9');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ data: [], pagination: { totalItems: 1, totalPages: 1 } });
  });

  it('filtra por categoria', async () => {
    await publish(2, 'esportes');
    await publish(3, 'veiculos');
    const res = await get('/v1/ads?category=veiculos');
    expect(res.json().pagination.totalItems).toBe(3);
    expect(res.json().data.every((a: { category: string }) => a.category === 'veiculos')).toBe(true);
  });

  it('mostra só os publicados por padrão; os reprovados, com o motivo, quando pedidos', async () => {
    await post({ ...validAd, title: 'Anuncio aprovado ok' });
    await post({ ...validAd, title: 'Chama no whatsapp' });
    await moderateAll({ 'Chama no whatsapp': { kind: 'rejected', reason: 'contact_info_not_allowed' } });

    expect(titles(await get('/v1/ads'))).toEqual(['Anuncio aprovado ok']);
    const rejected = (await get('/v1/ads?status=rejected')).json().data;
    expect(rejected).toEqual([
      expect.objectContaining({ title: 'Chama no whatsapp', rejectionReason: 'contact_info_not_allowed' }),
    ]);
  });

  it('parâmetros inválidos: 400 com cada um', async () => {
    const res = await get('/v1/ads?page=0&pageSize=500&category=moda&status=x');
    expect(res.statusCode).toBe(400);
    expect(res.json().details.map((d: { field: string }) => d.field).sort()).toEqual(['category', 'page', 'pageSize', 'status']);
  });
});

describe('GET /v1/ads/:id: detalhe do anúncio', () => {
  it('mostra os dados, o status e o motivo da reprovação', async () => {
    const { id } = (await post(validAd)).json();
    await moderateAll({ [validAd.title]: { kind: 'rejected', reason: 'prohibited_item' } });
    const res = await get(`/v1/ads/${id}`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ...validAd, id, status: 'rejected', rejectionReason: 'prohibited_item' });
  });

  it('anúncio inexistente ou id malformado: 404', async () => {
    expect((await get('/v1/ads/00000000-0000-0000-0000-000000000000')).statusCode).toBe(404);
    expect((await get('/v1/ads/nao-e-uuid')).statusCode).toBe(404);
  });
});

describe('Contrato: só o id externo entra e sai, e nada interno é exposto', () => {
  const PUBLIC_FIELDS = ['category', 'description', 'id', 'images', 'price', 'rejectionReason', 'status', 'title'];
  const fieldsOf = (ad: object) => Object.keys(ad).sort();

  it('o id do anúncio na API é o id externo (UUID), nunca o id interno', async () => {
    const { id } = (await post(validAd)).json();
    const [row] = await prisma.$queryRaw<{ external_id: string }[]>`SELECT external_id::text FROM ads`;
    expect(id).toBe(row?.external_id);
  });

  it('o id interno não serve para consultar um anúncio', async () => {
    await post(validAd);
    const [row] = await prisma.$queryRaw<{ id: bigint }[]>`SELECT id FROM ads`;
    expect((await get(`/v1/ads/${row?.id}`)).statusCode).toBe(404);
  });

  it('com a moderação falhando, nem o erro nem as tentativas aparecem na criação, no detalhe ou na listagem', async () => {
    const created = await post(validAd);
    await moderateAll({ [validAd.title]: { kind: 'transient', error: 'HTTP 500: stack trace interno' } });
    const [row] = await prisma.$queryRaw<{ last_error: string }[]>`SELECT last_error FROM ads`;
    expect(row?.last_error).toBe('HTTP 500: stack trace interno');

    const detail = await get(`/v1/ads/${created.json().id}`);
    const listed = (await get('/v1/ads?status=pending')).json().data;
    for (const ad of [created.json(), detail.json(), ...listed]) expect(fieldsOf(ad)).toEqual(PUBLIC_FIELDS);
    expect(detail.body).not.toContain('stack trace interno');
  });
});

it('rota inexistente: 404 no mesmo formato de erro', async () => {
  const res = await get('/v2/nada');
  expect(res.statusCode).toBe(404);
  expect(res.json()).toEqual({ error: 'not_found' });
});
