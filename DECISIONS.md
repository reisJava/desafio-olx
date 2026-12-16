# Decisões técnicas

## 1. Moderação assíncrona, com a fila no próprio Postgres

**Decisão.** O `POST /v1/ads` valida, grava o anúncio como `pending` e responde `201` na hora. Um worker, no mesmo processo, busca os anúncios pendentes e chama a moderação.

**Por quê.** A moderação tem latência de até 2 s, falha em cerca de 20% das chamadas e limita a 5 req/s. Moderar dentro do `POST` (síncrono) teria três consequências:
- o tempo de resposta do `POST` passaria a depender de um terceiro: até 2 s, ou muito mais com retries;
- um erro 500 da moderação viraria erro para quem publica, ou exigiria retry com o cliente esperando;
- com 5 req/s, um pico de publicações viraria uma fila de requisições HTTP penduradas.

Com a fila, o `POST` é sempre rápido e as falhas da moderação só atrasam a publicação, sem que nenhum anúncio se perca.

**Por que no Postgres e não em RabbitMQ, SQS ou Redis.** O volume é pequeno e o banco já existe. A fila é a própria tabela `ads` (`status = 'pending'` mais `next_attempt_at`). Assim, gravar o anúncio e enfileirá-lo é **uma única escrita atômica**, sem o problema de "gravei no banco mas falhou ao publicar na fila" (que pediria um outbox). O claim usa `SELECT … FOR UPDATE SKIP LOCKED`, que permite vários workers sem disputa.

**Lease em vez de flag "processando".** Ao pegar um anúncio, o worker empurra `next_attempt_at` para o futuro (timeout + 10 s). Se o processo morrer no meio da chamada, o anúncio volta a ficar disponível sozinho quando o lease expira, sem job de limpeza. Como contrapartida, um anúncio pode ser moderado duas vezes nesse cenário. A moderação é idempotente (mesma entrada, mesma resposta) e as escritas finais só valem se o anúncio ainda estiver `pending`, então isso não causa problema.

**Alternativa descartada:** moderação síncrona com retry curto. É mais simples, mas faz a experiência de quem publica depender de um serviço externo instável, e por um motivo que não é dela.

## 2. Tratamento de cada falha da moderação

| Resposta | Classificação | Ação |
| --- | --- | --- |
| `200 approved` / `rejected` | decisão | `approved` ou `rejected` com o motivo |
| `429` | `rate_limited` | pausa **todas** as chamadas pelo `Retry-After`; o anúncio volta para a fila **sem gastar tentativa** (o provedor nem chegou a avaliá-lo) |
| `5xx`, timeout, erro de rede, corpo inesperado | `transient` | retry com backoff exponencial e jitter (1 s, 2 s, 4 s… até 5 min); depois de 10 tentativas, `failed` |
| outros `4xx` | `permanent` | `failed` na hora: repetir o mesmo payload falharia igual |

- **Rate limit preventivo:** um `RateLimiter` compartilhado entre os loops espaça as chamadas para 4 req/s, abaixo das 5 permitidas, deixando folga para a diferença de relógio. Isso importa porque no mock **o próprio 429 conta na janela**: reagir ao 429 com retry imediato só piora. No teste com o seed (57 anúncios, cerca de 70 chamadas), não houve nenhum 429.
- **Pausa também para chamadas aguardando:** cada aquisição reavalia o prazo compartilhado depois de esperar, em vez de reservar antecipadamente um horário definitivo. Assim, um 429 adia também chamadas que já estavam na fila, e a retomada preserva o espaçamento. Pausas consecutivas mantêm o maior prazo. Dois testes de regressão cobrem esses cenários; requisições já enviadas não são canceladas.
- **Jitter** evita que muitos anúncios que falharam juntos voltem todos no mesmo instante.
- **`failed` como status explícito**, e não retry infinito: deixa o problema visível (é fácil consultar `?status=failed`) em vez de esconder um anúncio que nunca sai de `pending`. A contrapartida é que, numa queda longa da moderação, os anúncios precisam ser reprocessados. Hoje isso seria um `UPDATE … SET status='pending'`; com mais tempo, eu faria um endpoint administrativo.

## 3. Stack e organização

- **Nest.js 12 sobre Fastify.** Começou com Fastify puro. Migrei para Nest porque é o padrão de mercado para APIs Node e impõe uma organização conhecida (módulos, controller → service → repository, injeção de dependência), o que ajuda quem for ler ou alterar o código. Usei o adapter Fastify do Nest para manter o `inject()` nos testes e o desempenho.
  - *Custo:* mais arquivos e boilerplate para três endpoints, e build/testes com **SWC**, porque a injeção do Nest depende de metadados de decorator que o esbuild não gera.
- **Camada de service.** Na versão Fastify não havia service: a rota chamava o repositório direto, e a única lógica real (a moderação) ficava no worker. Mas uma regra de negócio ("o público só vê aprovados") estava escondida como valor padrão de um schema de validação. Agora:
  - `AdsService` concentra as regras dos anúncios;
  - `ModerationService` concentra a **política** de moderação;
  - `ModerationWorker` ficou só com o **mecanismo** (loops, start/stop no ciclo de vida do Nest).

  Uma regra nova de moderação tem um lugar óbvio, e a política é testável sem timers.
- **Prisma 7** (com `@prisma/adapter-pg`) para acesso a dados e migrations. Começou com `pg` e SQL à mão. O Prisma dá tipos gerados a partir do schema, um modelo de dados legível (`schema.prisma`) e `migrate` pronto, o que eliminou o runner de migrations caseiro.
  - **Onde o Prisma não alcança, SQL explícito:** o claim da fila usa `FOR UPDATE SKIP LOCKED`, que a API do Prisma não tem, então é um `$queryRaw` (parametrizado). O `scheduleRetry` também é SQL, para usar o relógio do banco, como o claim, e não o da aplicação. Assim a diferença de relógio entre app e banco não bagunça a fila.
  - **CHECKs e o índice parcial da fila** não são expressáveis no `schema.prisma`. Foram escritos à mão na migration, e confirmei com `prisma migrate diff` que o Prisma não tenta removê-los.
- **Zod** para validação: uma única fonte para as regras e os tipos (`z.infer`). Retorna todos os campos inválidos de uma vez, no formato `details`, igual ao dos mocks fornecidos. No Nest, entra por um `ValidationPipe` próprio de 15 linhas, em vez de `class-validator`, para não ter as regras duplicadas em classes DTO.
- **Swagger (`@nestjs/swagger`) gerado do Zod.** A interface fica em `/docs`. Os schemas de entrada vêm de `z.toJSONSchema()` sobre os mesmos schemas que a validação usa, então a documentação não diverge das regras. Há teste para isso: mudar o limite do título quebra o teste da documentação junto com o da validação. Descartei DTOs com `class-validator`, o caminho padrão do Nest, porque as regras ficariam em dois lugares. Os schemas de **resposta** são escritos à mão, já que não há schema Zod para a saída. Isso é uma limitação conhecida, coberta pelo teste da documentação.
- **Postgres 17 via Docker Compose.** Um comando sobe tudo, inclusive o mock, a partir do Dockerfile original e sem alterações. O container da API aplica as migrations (`prisma migrate deploy`) antes de subir e roda com `init: true` (tini como PID 1). Sem isso, o desligamento ordenado do Nest não encerra o processo e o container só morre por SIGKILL depois do timeout.

## 4. Modelagem e API

- **Dois ids: `id` bigserial interno e `external_id` UUID externo.** O UUID é o único id que a API aceita e devolve (com o nome `id` no JSON): é aleatório, então não expõe volume nem permite enumerar anúncios. O bigserial é a chave primária e serve só a consultas e controles internos (ordenação, desempate da paginação, fila de moderação): é menor e cresce em ordem, o que deixa os índices B-tree compactos, sem as inserções espalhadas de um UUID aleatório. `GET /v1/ads/{id interno}` responde 404. A migration que trocou o `id` UUID pelo bigserial foi escrita à mão: a gerada pelo Prisma apagaria a coluna e perderia os UUIDs já entregues aos clientes; a escrita à mão renomeia a coluna para `external_id` e numera as linhas existentes por ordem de criação.
- **Objetos de request e response separados do registro do banco** (`ads.dto.ts`). A resposta é montada campo a campo (allowlist) a partir do registro interno, então coluna nova não vaza por acidente. Ficam de fora o id interno, as datas de criação e atualização (continuam no banco, para ordenar a listagem e auditar) e os dados de controle e log da moderação (`moderation_attempts`, `next_attempt_at`, `last_error`): o erro do provedor pode conter detalhes internos e não interessa a quem consome a API, que vê só `status` e `rejectionReason`. Há teste que confere a lista exata de campos com a moderação falhando.
- **`price NUMERIC(12,2)`.** Evita erro de ponto flutuante em dinheiro. A API recusa mais de 2 casas decimais em vez de arredondar sem avisar.
- **`images TEXT[]`.** O enunciado pede "ao menos 1 imagem (pode ser uma URL)". Um array no próprio registro basta, porque não há metadados por imagem. Se houvesse upload, ordenação ou dimensões, viraria uma tabela `ad_images`.
- **Paginação por offset** (`page`/`pageSize`, com `totalItems`/`totalPages`), no mesmo formato da API do desafio de frontend. Usa índices compostos `(status, category, created_at DESC, id DESC)`, e o `id` como desempate garante uma ordem estável entre páginas. **Gargalo conhecido:** `OFFSET` alto e o `count(*)` ficam caros com milhões de linhas. A evolução seria paginação por cursor (keyset em `created_at, id`) e contagem estimada.
- **Autenticação simples no POST, por segurança.** O enunciado não pede autenticação, mas sem ela qualquer um que alcance a API pode criar anúncios à vontade: encher a fila de moderação, gastar a cota do provedor (5 req/s) e poluir o marketplace. Por isso adicionei uma autenticação Bearer com token fixo, só na escrita: `POST /v1/ads` exige `Authorization: Bearer <API_TOKEN>`; listagem, detalhe, `/health` e `/docs` continuam públicos, como as páginas de um marketplace. É um `CanActivate` do Nest (`src/auth/bearer-auth.guard.ts`) aplicado só na rota, sem dependência nova. O token é comparado pelo SHA-256 com `timingSafeEqual` (tempo constante, e o hash iguala os tamanhos). A resposta é `401 { "error": "unauthorized" }` com `WWW-Authenticate: Bearer` (RFC 6750). Sem `API_TOKEN` a API **não sobe**, em vez de cair num padrão inseguro; só o `docker-compose.yml` define `dev-token`, para o fluxo do README funcionar de primeira. O guard roda antes do pipe, então sem token nem a validação é revelada. **Alternativa descartada:** JWT com `sub` gravado como dono do anúncio, que permitiria mostrar os reprovados só ao dono, mas exige migration, dependência e emissão de tokens, desproporcional sem um cadastro de usuários. Seria a evolução natural, junto com rotação de token (aceitar dois tokens durante a troca) e limite de requisições por cliente. Testado nos testes de API e no Docker (`docker compose up --build`): sem token, token errado e esquema `Basic` dão 401, com token dá 201, e sem `API_TOKEN` o container não sobe.
- **`201` (e não `202`) no POST.** O recurso já existe e pode ser consultado no `Location`. O campo `status: "pending"` deixa claro que ainda não foi publicado.

## 5. Ambiguidades e como interpretei

| Ambiguidade | Interpretação |
| --- | --- |
| **A documentação da moderação diz `reason`, mas o serviço envia `rejection_reason`.** | Aceito os dois (`reason ?? rejection_reason`) e uso `"unspecified"` se nenhum vier. É o que eu faria com um fornecedor real enquanto pedia a correção da documentação. Há teste para os dois formatos. |
| A documentação não fala em erros 500, mas o mock tem `ERROR_RATE=0.2`. | Tratado como falha transitória com retry (seção 2). |
| O seed não tem imagens, que são obrigatórias, nem status. | Cada anúncio do seed recebe uma imagem placeholder determinística (`picsum.photos/seed/ad-{id}`) e entra como `pending`, passando pela moderação como qualquer outro. Não publico nada que não foi moderado. |
| Quem pode ver anúncios reprovados? "O motivo deve ficar visível." | Não há usuários no escopo (só um token de serviço para publicar, seção 4). O detalhe (`GET /v1/ads/{id}`) mostra sempre o status e o motivo. A listagem mostra só os `approved` por padrão e aceita `?status=rejected`. Num produto real, os reprovados ficariam visíveis só para o dono do anúncio. |
| Categorias | Uso exatamente as 6 categorias da moderação: um anúncio em outra categoria nunca poderia ser moderado (a moderação devolve 400). |
| Limite da descrição | O enunciado não define. Usei de 1 a 5000 caracteres. |
| Anúncio `failed` | Estado terminal próprio, não publicado (seção 2). |

## 6. Limitações conhecidas e o que eu faria com mais tempo

- **Rate limit por processo.** Com várias instâncias, cada uma faria 4 req/s. Eu moveria o limitador para o Redis ou dedicaria um único worker à moderação.
- **Reprocessamento de `failed`:** um endpoint administrativo e métricas (tamanho da fila, idade do `pending` mais antigo, taxa de falha) com alerta.
- **Circuit breaker:** hoje, numa queda total, cada anúncio faz suas tentativas com backoff. Um breaker pouparia chamadas inúteis, mas o rate limit e o backoff já impedem que o provedor seja sobrecarregado.
- **Notificação ao anunciante** quando o anúncio é aprovado ou reprovado (hoje é preciso consultar o detalhe).
- Paginação por cursor e busca textual, se o volume justificar.
- Schemas Zod também para as respostas, para gerar a parte de saída do Swagger e validá-la em teste.

## Tempo gasto

Aproximadamente 4 horas.
