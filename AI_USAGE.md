# Uso de IA

## Revisão com Codex e regressão do erro 429

Em 15/12/2026, usei o Codex com a skill LLM Council para revisar requisitos, testes, lógica e segurança. A revisão identificou que a pausa após um 429 não alcançava chamadas já aguardando no limitador.

A pedido do usuário, o Codex adicionou dois testes de regressão: pausa com chamadas pendentes e pausas consecutivas que preservam o maior prazo. A execução isolada com Vitest 5.1.2 e Node 22 apresentou **3 testes existentes passando e 2 novos falhando pelas asserções de tempo esperadas**, confirmando o defeito. Após autorização para corrigir, o limitador passou a reavaliar o prazo compartilhado a cada despertar e reservar o próximo intervalo somente ao liberar uma chamada. A nova execução passou nos **5 testes**, completando a correção guiada pelos testes. A suíte de integração não foi executada nesta revisão.

O comando `npm run test:rate-limiter`, em `backend/ads-service`, executa somente os testes do limitador sem migrations nem acesso ao banco, após a instalação das dependências em uma versão compatível do Node.

## Ferramentas

- **Claude Code** (Claude Opus), no terminal, em todas as etapas: leitura do enunciado e do código do mock, desenho da solução, implementação, testes e documentação.

## Como conduzi

1. **Entender antes de codar.** Pedi à IA que lesse o enunciado **e o código-fonte do mock** (`server.js`), não só a documentação. Foi assim que apareceram as divergências entre documentação e comportamento: o campo `rejection_reason` em vez de `reason`, 20% de erros 500 sem menção na documentação e o 429 contando na própria janela de rate limit. Essas divergências viraram decisões explícitas no `DECISIONS.md`.
2. **Eu decidi a stack e o desenho.** A IA propôs opções com prós e contras (linguagem, banco, síncrono ou assíncrono). Eu escolhi Node + TypeScript e **Postgres** (a IA havia sugerido SQLite pela simplicidade; preferi algo mais próximo de produção e com `SKIP LOCKED` para a fila).
3. **Implementação em etapas**, com execução real a cada passo: subir o compose, rodar o seed contra o mock de verdade e conferir no banco o resultado (57/57 aprovados, 12 erros 500 com retry, nenhum 429).

### Exemplos de prompts que funcionaram

- "Entre na pasta e veja o que precisamos fazer": leitura completa e um resumo das duas trilhas antes de qualquer código.
- Pedir para comparar a documentação com o código do mock, em vez de confiar na documentação.

4. **Refazer em TDD.** A primeira versão (fila, worker e endpoints) foi gerada com a implementação antes dos testes. Percebi que assim os testes tendem a confirmar o que o código já faz, e não as regras de negócio. **Mandei apagar o código de domínio e refazer tudo em TDD**, em 5 ciclos red → green, um por grupo de regras: validação, respostas da moderação, rate limiter, fila/worker e API HTTP. Em cada ciclo a IA escrevia os testes, criava um *stub* para o teste falhar **pelo motivo certo** (a regra ausente, não um import quebrado), mostrava a execução vermelha e só então implementava. A regra ficou registrada no [`AGENTS.md`](./AGENTS.md).

   O que a reescrita trouxe de concreto:
   - **De 38 para 70 testes.** O rate limiter, peça central para não tomar 429, **não tinha nenhum teste** antes.
   - **Regras novas, explicitadas como teste:** "uma decisão atrasada não sobrescreve um anúncio já decidido", "o cliente envia ao provedor apenas os campos do contrato dele" e "página além da última traz o total real".
   - **Responsabilidade mais bem dividida:** o worker não precisa mais saber o formato do provedor, porque o cliente escolhe os campos.
   - Testes de validação passaram a ser **unitários** (sem banco nem HTTP), e a API testa só o contrato.

5. **Migração para Nest.js + Prisma, ainda em TDD.** Pedi Nest e Prisma depois da versão em Fastify + `pg`. Questionei a IA sobre a ausência de camada de service. A resposta foi que, para três endpoints, ela seria só repasse; mas uma regra de negócio ("o público só vê aprovados") estava escondida num schema de validação. Na migração:
   - os 70 testes existentes viraram a **especificação** e só a montagem deles mudou (`Test.createTestingModule`, Prisma no lugar de `pg`), sem tocar em nenhuma asserção;
   - as camadas novas (`AdsService`, a separação `ModerationService`/`ModerationWorker`) nasceram de testes escritos antes, vistos falhando;
   - os testes de fila (SKIP LOCKED, reserva, decisão atrasada) passaram de primeira com o repositório em Prisma, o que provou que a troca de `pg` para Prisma manteve o comportamento.

   Resultado: 80 testes.

## O que foi rejeitado ou corrigido

- **Teste que não testava nada.** O caso "título com espaços nas pontas" usava `'   abc   '`, que tem 9 caracteres mesmo com os espaços e falharia de qualquer jeito. Achei isso por **teste de mutação manual**: tirei o `.trim()` do schema e a suíte continuou verde. Troquei para `'     abcde     '` (15 caracteres brutos, 5 sem os espaços), e agora a mutação é detectada.
- **Testes migrando o banco errado.** Na migração para Prisma, o `globalSetup` do Vitest rodava `prisma migrate deploy` **antes** de o Vitest aplicar `test.env`. Sem `DATABASE_URL`, o Prisma caía no valor padrão, que é o **banco de desenvolvimento**. Percebi porque o primeiro teste falhou com "relation ads does not exist" no banco de teste. Agora a URL de teste tem uma única fonte e é passada explicitamente.
- **Build quebrado com testes verdes.** O client gerado pelo Prisma 7 importa os próprios arquivos com extensão `.ts`. O Vitest resolve isso, mas o `node dist/main.js` não. Os 80 testes passavam e o container caía ao subir. Achei rodando o fluxo do README no Docker. Corrigi com `importFileExtension = ""` no generator e adicionei ao `AGENTS.md` o passo "suba o código compilado antes de entregar".
- **Seed rodando build antigo e shutdown que não desligava.** Ainda no Docker, apareceram mais dois problemas:
  - o serviço `seed`, por estar num *profile*, tinha imagem própria que o `up --build` não reconstruía, e rodava a versão anterior do código. Agora ele usa a mesma imagem da API;
  - o `docker compose stop` levava 10 s e terminava com SIGKILL (137): com o Node como PID 1, o sinal que o Nest reenvia a si mesmo ao fim do shutdown é ignorado pelo kernel. Com `init: true`, o stop leva cerca de 1 s e sai com SIGTERM (143).
- **Aviso escondido no Vitest.** Depois da migração para CommonJS, o Vitest avisava que carregava a própria config (ESM) como CJS. O aviso não derrubava nada, mas só apareceu quando filtrei a saída de outra forma, ao adicionar o Swagger. Renomeei a config para `.mts` e eliminei o arquivo auxiliar de URL de teste.
- **Teste que passaria sem verificar nada (na reescrita TDD).** Um teste de API usava `expect(promise).resolves.toEqual(...)` **sem `await`**. Na fase vermelha ele falhava, mas depois de implementado passaria sem conferir o resultado. Achei relendo o teste antes de ir para o verde.
- **Teste de "sem token" que enviava o token (autenticação Bearer, feita com Claude Code).** O helper `post(payload, contentType, authorization = AUTH)` recebia `undefined` para dizer "sem header", mas em JavaScript `undefined` ativa o valor padrão, e o token ia junto. Na fase vermelha o teste falhava pelo motivo certo, mas depois de implementado o guard continuou falhando (201), o que entregou o erro do teste. Troquei para `null` como "sem header". Também conferi por mutação: sem a checagem do esquema `Bearer`, o teste do `Basic <token>` quebra.
- **`text/plain` aceito sem querer.** O Fastify aceita `text/plain` por padrão, então um corpo de texto chegava à validação e virava um `validation_error` com `field: ""`. Apareceu num teste manual. Agora é `415` e há teste para isso.
- **Seed rodando sozinho.** O `docker compose up` subia também o serviço `seed`, contrariando o README ("opcional"). Achei seguindo o README do zero, com o volume apagado. O seed foi movido para um *profile*.
- **Código de erro vazando detalhe interno.** A primeira versão do error handler devolvia `error.name` (que seria `FastifyError`) nos erros 413 e 415. Troquei por códigos estáveis (`payload_too_large`, `unsupported_media_type`) no mesmo padrão do resto da API.
- **Migrations concorrentes.** A primeira versão do runner não tinha lock. Como a API e o seed podem subir juntos, adicionei `pg_advisory_lock`.
- **Migration gerada que perderia dados.** Ao trocar o `id` UUID por bigserial interno + UUID externo, o `prisma migrate` propôs apagar e recriar a coluna `id`, perdendo os UUIDs já entregues aos clientes. A migration foi escrita à mão para renomear a coluna para `external_id` e só então criar o bigserial.
- **Comentários removidos por AST, não por regex.** Ao tirar os comentários do código, uma regex sobre `//` quebraria URLs em strings e regex literais. A remoção usou a árvore sintática do TypeScript, mantendo só a documentação de classe, depois traduzida para o português.

## Como validei

- **Execução contra o mock real** (com erros 500, latência e rate limit ativos), conferindo os status no banco e nos logs.
- **Testes de integração com Postgres real**, não mocks do banco: o comportamento importante (`SKIP LOCKED`, lease) só se prova no banco de verdade.
- **Mutação manual:** depois da reescrita em TDD, introduzi 10 bugs de propósito, um por vez: ignorar `rejection_reason`, tirar o `SKIP LOCKED`, contar o 429 como tentativa, não pausar os demais no 429, tirar o `trim`, deixar uma decisão sobrescrever outra, inverter a ordenação, listar pendentes por padrão, tirar o espaçamento do rate limiter e tratar 500 como permanente. **Todos os 10 quebram pelo menos um teste.** Na versão anterior, 3 deles passariam despercebidos.
- Revisão linha a linha de todo o código gerado, para conseguir explicar e alterar qualquer parte na apresentação.
