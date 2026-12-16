# AGENTS.md

Guia de organização do código para quem (pessoa ou agente de IA) for alterar este repositório.
Visão geral e como rodar: [`README.md`](./README.md). Por que as coisas são assim: [`DECISIONS.md`](./DECISIONS.md).

## Escopo do repositório

- `backend/ads-service/`: **o nosso serviço**. Todo código novo fica aqui.
- `backend/api-mock/` e `frontend/`: material do desafio. **Não alterar** (o mock deve ser tratado como serviço externo).
- `CHALLENGE.md`: enunciado original. Não editar.

## Comandos (em `backend/ads-service/`)

| Comando | Uso |
| --- | --- |
| `docker compose up -d db moderation` | Dependências para dev e testes |
| `npm install` | Instala e gera o Prisma Client (`postinstall`) |
| `npm run migrate` | Aplica as migrations (`prisma migrate deploy`) |
| `npm run dev` | API com reload (`nest start --watch`) |
| `npm test` | Vitest; aplica as migrations no `ads_test` sozinho (precisa do `db` rodando) |
| `npm run typecheck` | `tsc --noEmit`; deve passar antes de qualquer entrega |
| `npm run seed` | Carrega o seed num banco vazio |
| `npx prisma migrate dev --name <nome>` | Cria uma migration nova depois de mudar o `schema.prisma` |

## Stack

**Nest.js 12** (sobre Fastify), **Prisma 7** (adapter `pg`), **Zod 4**, **Vitest + SWC**. O SWC é necessário porque a injeção de dependência do Nest usa metadados de decorator, que o esbuild não gera. O projeto é **CommonJS**, o padrão do Nest.

## Organização do código

```
src/
  main.ts                 # bootstrap: cria a app Nest, chama configureApp, liga shutdown hooks
  app.module.ts           # módulo raiz: Prisma + Ads + Moderation + HealthController
  configure-app.ts        # filtro de erro global + só JSON + Swagger. Usado pelo main.ts E pelos testes
  openapi.ts              # monta o Swagger (/docs, /docs-json)
  config.ts               # única leitura de process.env (fora scripts/ e prisma.config.ts)
  health.controller.ts
  auth/
    auth.module.ts        # fornece o API_TOKEN (do config) e o guard; falha ao subir se o token estiver vazio
    bearer-auth.guard.ts  # Authorization: Bearer <token>, comparado em tempo constante; 401 unauthorized
  common/
    validation.pipe.ts    # roda um validate*() e devolve 400 validation_error
    http-exception.filter.ts  # todo erro sai como { "error": "<codigo>" }
  prisma/
    prisma.module.ts      # @Global: PrismaService disponível em todo módulo
    prisma.service.ts     # PrismaClient com adapter pg
  ads/
    ads.module.ts
    ads.controller.ts     # só HTTP: rota, pipe, header Location, converte para o response
    ads.dto.ts            # objetos de request e response + conversão (allowlist) do registro interno
    ads.service.ts        # regras dos anúncios: nasce pendente, público vê só aprovados, 404
    ads.repository.ts     # todo acesso a dados dos anúncios, incluindo a fila de moderação
    validation.ts         # regras de entrada (Zod): validateNewAd, validateListQuery
    ads.openapi.ts        # decorators do Swagger; schemas de entrada gerados do Zod
  moderation/
    moderation.module.ts  # monta client, limiter e opções a partir do config
    moderation.service.ts # a POLÍTICA: o que acontece com o anúncio a cada resposta
    moderation.worker.ts  # o MECANISMO: loops em segundo plano, no ciclo de vida do Nest
    moderation.client.ts  # HTTP com o provedor -> ModerationResult (nunca lança erro)
    rate-limiter.ts       # limite de chamadas/s compartilhado por todos os loops
  scripts/seed.ts
  generated/prisma/       # gerado pelo `prisma generate`. NÃO editar, não versionar
prisma/
  schema.prisma           # modelo de dados
  migrations/             # geradas pelo Prisma + SQL à mão no que ele não expressa
test/                     # um arquivo por grupo de regras
```

### Camadas

```
Controller  ->  Service  ->  Repository  ->  Prisma/Postgres
 (HTTP)        (regras)      (dados)
```

### Fronteiras (respeitar)

- **Controller só faz HTTP**: valida com o `ValidationPipe`, chama o service e devolve. Nada de regra de negócio nem acesso a dados.
- **Regra de negócio fica no service** (`AdsService`, `ModerationService`). Se você está escrevendo um `if` sobre status, preço ou moderação fora de um service ou de `validation.ts`, está no lugar errado.
- **Request/response só em `ads.dto.ts`.** O controller nunca devolve o registro do repositório: passa por `toAdResponse`, que copia campo a campo. Campo novo na tabela fica interno até alguém incluí-lo ali de propósito. Dados de controle e log da moderação (`moderation_attempts`, `next_attempt_at`, `last_error`) **nunca** vão para a resposta.
- **Dois ids.** `id` (bigserial) é interno: chave primária, consultas, ordenação, fila de moderação. `external_id` (UUID) é o único que entra e sai da API, sempre com o nome `id` no JSON. Nunca aceite nem devolva o id interno. Logs usam o `external_id`, que é o que um usuário reportaria.
- **Acesso a dados só no repository.** Prefira a API do Prisma. Use `$queryRaw`/`$executeRaw` (com template literal, que parametriza) só quando o Prisma não expressa a query, como o `FOR UPDATE SKIP LOCKED`. **Nunca `$queryRawUnsafe` com entrada do usuário.**
- **Mudanças de status do anúncio** passam pelo repositório, com a guarda `status = 'pending'`.
- **O `ModerationClient` não lança erro** para problemas do provedor: tudo vira um `ModerationResult`. Um novo tipo de resposta exige um novo `kind` e o tratamento dele no `switch` do `ModerationService` (o compilador obriga).
- **Política × mecanismo:** `ModerationService` decide, `ModerationWorker` só repete. Regra nova de moderação vai no service, nunca no worker.
- **Injeção pelo construtor** (Nest DI). Valores de configuração entram por tokens (`MODERATION_OPTIONS`, `WORKER_OPTIONS`), não por import direto dentro das classes. Assim os testes conseguem construir as classes com `new` e fakes.
- **Swagger nunca repete regra à mão:** os schemas de entrada vêm de `z.toJSONSchema()` sobre os schemas de `validation.ts`. Rota nova ganha um decorator em `<dominio>.openapi.ts` e um caso em `test/openapi.test.ts`.
- `process.env` só em `config.ts`, `prisma.config.ts` e nos scripts.

### Banco e migrations

- Mudou o modelo? Edite o `schema.prisma` e rode `npx prisma migrate dev --name <descricao>`. Nunca edite uma migration já aplicada.
- O que o Prisma não expressa (CHECKs, o índice parcial da fila) é escrito à mão no `migration.sql`, numa seção marcada. O Prisma ignora esses objetos ao comparar o schema, então eles não somem em migrations futuras.

## Convenções

- TypeScript `strict`, CommonJS, imports relativos **sem extensão**.
- Arquivos no padrão Nest: `<dominio>.<papel>.ts` (`ads.service.ts`, `moderation.worker.ts`).
- Código e identificadores em **inglês**. Documentação (`*.md`), nomes de teste e documentação de classe em **português**.
- **Sem comentários no código** (`//`, `/* */`, nem JSDoc em métodos, funções, interfaces ou campos). A única exceção é a **documentação de classe** (JSDoc logo acima da classe, ou `///` acima do `model` no `schema.prisma`), em português, explicando o papel da classe e o **porquê** das decisões dela. O que não cabe ali vai para o `DECISIONS.md`.
- As migrations já aplicadas mantêm os comentários que têm: migration aplicada não se edita.
- JSON da API em `camelCase`; colunas do banco em `snake_case` (via `@map` no schema).
- Erros da API: `{ "error": "<codigo_snake_case>", "details"?: [...] }`. Validação sempre `400 validation_error`, com um item por campo.
- Sem dependência nova sem justificativa no `DECISIONS.md`. A solução deve ser proporcional ao problema.

## Testes: TDD obrigatório

Todo código novo (regra de negócio, endpoint, correção de bug) segue **red → green → refactor**:

1. **Red:** escreva primeiro o teste que descreve a regra de negócio, na linguagem do domínio (ex.: "anúncio reprovado expõe o motivo"). Rode e **veja falhar pelo motivo certo**, não por erro de import ou de digitação.
2. **Green:** escreva o mínimo de código para o teste passar.
3. **Refactor:** limpe com a suíte verde.

Em commits, o teste vem antes ou junto da implementação, nunca depois.

- Testam **comportamento**, não implementação: o estado do anúncio no banco ou a resposta HTTP.
- Integração usa **Postgres real** (`ads_test`, truncado antes de cada teste via `useTestDatabase()`). Não mockar o banco.
- A moderação é substituída por fakes (`{ check: async () => result }`) nos testes de service, worker e API. O `moderation.client.ts` é testado com `fetch` falso.
- Testes de API sobem o `AppModule` real com `Test.createTestingModule`, trocando só o `ModerationWorker` (o teste conduz a moderação na mão, com `moderateNext()`).
- Services e repositories são testados com `new` + Postgres real, sem módulo Nest.
- Ao corrigir um bug, primeiro um teste que falha. Ao mudar uma regra, confira se algum teste quebra; se nenhum quebrar, falta teste.

## Ao terminar uma alteração

1. `npm run typecheck && npm test`
2. `npm run build && node dist/main.js`: confirme que o código **compilado** sobe. Os testes rodam o TypeScript direto e não pegam problemas de build (já aconteceu com o client gerado do Prisma).
3. Mudou o contrato da API? Confira o Swagger (`/docs`) e o `test/openapi.test.ts`, e atualize o `backend/ads-service/API.md` se mudou o fluxo.
4. Tomou uma decisão ou resolveu uma ambiguidade? Registre no `DECISIONS.md`.
5. Usou IA de forma relevante? Registre no `AI_USAGE.md`.
