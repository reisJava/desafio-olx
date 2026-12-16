# Serviço de Anúncios com Moderação

Solução da **trilha de Backend** do Code Challenge do Grupo OLX (enunciado original em [`CHALLENGE.md`](./CHALLENGE.md) e [`backend/README.md`](./backend/README.md)).

É uma API REST para **criar**, **listar** (com paginação e filtro por categoria) e **detalhar** anúncios. Antes de ser publicado, cada anúncio passa pela **API de moderação** fornecida, que é instável de propósito: tem limite de 5 req/s, cerca de 20% de erros 500 e latência de até 2 s.

- **Swagger (contrato interativo): http://localhost:3000/docs** (com a API rodando). JSON OpenAPI em `/docs-json`.
- Contrato em texto: [`backend/ads-service/API.md`](./backend/ads-service/API.md)
- Cenários prontos para testar: [`backend/ads-service/scenarios.http`](./backend/ads-service/scenarios.http)
- Decisões e trade-offs: [`DECISIONS.md`](./DECISIONS.md)
- Uso de IA: [`AI_USAGE.md`](./AI_USAGE.md)

## Como rodar

Pré-requisito: Docker com Compose.

```bash
cd backend/ads-service
docker compose up -d --build     # API (:3000) + Postgres (:5433) + mock de moderação (:8787)
docker compose run --rm seed     # opcional: carrega os 57 anúncios do seed
```

Em cerca de 30 s o worker modera os anúncios do seed e eles aparecem na listagem:

```bash
curl "http://localhost:3000/v1/ads?category=veiculos&pageSize=5"

# Um anúncio que será reprovado (contato no texto):
# Publicar exige o token Bearer (no compose, o padrão é dev-token; troque com API_TOKEN):
curl -X POST http://localhost:3000/v1/ads -H 'Authorization: Bearer dev-token' -H 'Content-Type: application/json' -d '{
  "title": "Celular usado, chama no whatsapp",
  "description": "Bom estado", "price": 500, "category": "eletronicos",
  "images": ["https://picsum.photos/seed/cel/600/400"]}'
# -> 201 {"id": "…", "status": "pending", …}

curl http://localhost:3000/v1/ads/<id>
# -> {"status": "rejected", "rejectionReason": "contact_info_not_allowed", …}
```

Também dá para testar pelo **Swagger**, em http://localhost:3000/docs ("Try it out" em cada rota), ou pelos 22 cenários de [`scenarios.http`](./backend/ads-service/scenarios.http) (VS Code com REST Client, ou IntelliJ).

Para parar: `docker compose down`. Para apagar também os dados: `docker compose down -v`.

## Testes

Os testes de integração usam um Postgres real (o banco `ads_test`, criado pelo compose):

```bash
cd backend/ads-service
docker compose up -d db
npm install
npm test
```

O código foi escrito em **TDD**: cada regra de negócio começou como um teste falhando. Os nomes dos testes descrevem as regras em português (ex.: "429: adia sem gastar tentativa (a moderação nem avaliou) e segura todas as chamadas").

| Arquivo | Regras cobertas |
| --- | --- |
| `test/ad-validation.test.ts` | Título de 10 a 100 caracteres (sem os espaços das pontas), preço > 0 com no máximo 2 casas, categoria aceita pela moderação, ao menos 1 imagem http(s) e todos os erros de uma vez. Teste unitário, sem banco. |
| `test/ads-service.test.ts` | Anúncio novo nasce pendente, o público só vê aprovados, total de páginas, detalhe em qualquer status e `NotFound`. |
| `test/moderation-client.test.ts` | Cada resposta da moderação vira uma decisão: aprovado, reprovado (`reason` ou `rejection_reason`), 429 com `Retry-After`, 5xx, 4xx, timeout e falha de rede. Nunca lança exceção. |
| `test/rate-limiter.test.ts` | Nunca passar do limite de chamadas por segundo, mesmo com vários workers, e pausar todos após um 429. Usa relógio falso. |
| `test/moderation-service.test.ts` | O destino do anúncio em cada caso (publicado, reprovado com motivo, retry com backoff, `failed`), um worker por anúncio, reserva que expira e decisão atrasada que não sobrescreve. Usa Postgres real. |
| `test/moderation-worker.test.ts` | O loop em segundo plano esvazia a fila (inclusive o que chega depois) e, depois de parado, não pega mais nada. |
| `test/openapi.test.ts` | O Swagger documenta as três rotas, com as **mesmas regras** da validação (gerado dos schemas Zod), e os códigos de resposta. |
| `test/ads-api.test.ts` | O contrato HTTP com o `AppModule` real: criar (201 `pending`), validação (400/415), listagem (paginação, categoria, só publicados por padrão), detalhe com o motivo e 404. |

## Desenvolvimento local (sem Docker para a API)

```bash
cd backend/ads-service
docker compose up -d db moderation
npm install        # também gera o Prisma Client
npm run migrate    # aplica as migrations (prisma migrate deploy)
API_TOKEN=dev-token npm run dev   # nest start --watch; sem API_TOKEN a API não sobe
npm run seed       # opcional
```

## Arquitetura

**Nest.js** (sobre Fastify) + **Prisma** (Postgres) + **Zod**. Cada domínio é um módulo Nest com as camadas **controller → service → repository**.

```
              ┌───────────────────────────── ads-service ─────────────────────────────┐
 cliente ───► │ AdsController ─► AdsService ─► AdsRepository ─► Prisma ─► Postgres    │
  (HTTP)      │   (HTTP)          (regras)       (dados)                    ▲          │
              │                                                             │          │
              │ ModerationWorker ─► ModerationService ─► AdsRepository ─────┘          │
              │  (loop, ciclo de     (política: o que fazer   claim com SKIP LOCKED     │
              │   vida do Nest)       com cada resposta)                                │
              │                        ├► RateLimiter (4 req/s, pausa em 429)           │
              │                        └► ModerationClient ─ HTTP ─► moderação (:8787)  │
              └────────────────────────────────────────────────────────────────────────┘
```

| Caminho | Responsabilidade |
| --- | --- |
| `src/ads/ads.controller.ts` | Só HTTP: rotas, validação de entrada (pipe), header `Location`. |
| `src/ads/ads.service.ts` | Regras dos anúncios: nasce pendente, o público vê só aprovados, `NotFound`. |
| `src/ads/ads.repository.ts` | Acesso a dados com Prisma, incluindo a fila de moderação (claim/lease em SQL, retry, resolução). |
| `src/ads/validation.ts` | Regras de entrada (Zod) da criação e da listagem. |
| `src/moderation/moderation.service.ts` | A política: publicar, reprovar, tentar de novo com backoff, desistir. |
| `src/moderation/moderation.worker.ts` | O mecanismo: loops em segundo plano, iniciados e parados pelo ciclo de vida do Nest. |
| `src/moderation/moderation.client.ts` | Fala com o serviço externo e traduz cada resposta em um resultado tipado (`approved`, `rejected`, `rate_limited`, `transient`, `permanent`). |
| `src/moderation/rate-limiter.ts` | Espaça as chamadas ao provedor entre todos os loops. |
| `src/common/` | Pipe de validação e filtro de erros (formato `{ "error": ... }`). |
| `src/ads/ads.openapi.ts`, `src/openapi.ts` | Swagger em `/docs`. Os schemas de entrada são gerados das regras Zod. |
| `prisma/` | `schema.prisma` e migrations, aplicadas com `prisma migrate deploy` ao subir o container. |

Guia completo de organização e convenções: [`AGENTS.md`](./AGENTS.md).

## Configuração

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `PORT` | `3000` | Porta HTTP. |
| `API_TOKEN` | (obrigatória; `dev-token` no compose) | Token Bearer exigido para publicar (`POST /v1/ads`). Sem ela a API não sobe. |
| `DATABASE_URL` | `postgres://ads:ads@localhost:5433/ads` | Postgres. |
| `MODERATION_URL` | `http://localhost:8787` | Serviço de moderação. |
| `MODERATION_TIMEOUT_MS` | `5000` | Timeout por chamada. |
| `MODERATION_MAX_RPS` | `4` | Teto de chamadas por segundo (o provedor aceita 5). |
| `MODERATION_CONCURRENCY` | `4` | Chamadas em paralelo. |
| `MODERATION_MAX_ATTEMPTS` | `10` | Tentativas antes de marcar o anúncio como `failed`. |
| `MODERATION_POLL_INTERVAL_MS` | `500` | Intervalo de consulta da fila quando ela está vazia. |
| `SEED_FILE` | `../api-mock/seed/ads.json` | Arquivo usado por `npm run seed`. |
| `TEST_DATABASE_URL` | `postgres://ads:ads@localhost:5433/ads_test` | Banco dos testes. |
