# Contrato da API de Anúncios

Base URL local: `http://localhost:3000`. Corpos e respostas em JSON.

**Autenticação:** publicar (`POST /v1/ads`) exige `Authorization: Bearer <API_TOKEN>`. No `docker compose`, o token padrão é `dev-token` (troque com a variável `API_TOKEN`). Listagem, detalhe e `/health` são públicos.

> **Swagger:** http://localhost:3000/docs (OpenAPI em `/docs-json`). Ele é gerado das mesmas regras Zod que a API aplica, então é a referência mais confiável para os campos. Este arquivo explica o fluxo e as decisões em prosa.

## Ciclo de vida de um anúncio

```
POST /v1/ads ──► pending ──(moderação)──► approved   (aparece na listagem pública)
                                     ├──► rejected   (rejectionReason preenchido)
                                     └──► failed     (moderação impossível; ver abaixo)
```

A moderação é **assíncrona**: o `POST` responde na hora com `status: "pending"` e um worker consulta o serviço de moderação em segundo plano, normalmente em poucos segundos. Para acompanhar, consulte `GET /v1/ads/{id}`.

`failed` significa que o serviço de moderação recusou a requisição (4xx diferente de 429) ou continuou falhando depois de `MODERATION_MAX_ATTEMPTS` tentativas. Um anúncio `failed` não é publicado.

## Objeto `Ad`

| Campo | Tipo | Descrição |
| --- | --- | --- |
| `id` | string (UUID) | Id externo, gerado pelo servidor. É o único id que a API aceita e devolve. |
| `title` | string | 10 a 100 caracteres, sem os espaços das pontas. |
| `description` | string | 1 a 5000 caracteres. |
| `price` | number | Em reais, maior que zero, no máximo 2 casas decimais. |
| `category` | string | `eletronicos`, `moveis`, `veiculos`, `imoveis`, `esportes` ou `colecionaveis`. |
| `images` | string[] | 1 a 10 URLs `http`/`https`. |
| `status` | string | `pending`, `approved`, `rejected` ou `failed`. |
| `rejectionReason` | string \| null | Quando `rejected`: `contact_info_not_allowed`, `prohibited_item`, `price_out_of_range` ou outro motivo vindo da moderação. |

## `POST /v1/ads`

Cria um anúncio e o coloca na fila de moderação.

```bash
curl -X POST http://localhost:3000/v1/ads -H 'Authorization: Bearer dev-token' -H 'Content-Type: application/json' -d '{
  "title": "Bicicleta aro 29 Shimano",
  "description": "Freio a disco, 21 marchas.",
  "price": 1250,
  "category": "esportes",
  "images": ["https://picsum.photos/seed/bike/600/400"]
}'
```

**`201 Created`**: o `Ad` criado (`status: "pending"`), com o header `Location: /v1/ads/{id}`.

**`400`**: `validation_error`, com um item em `details` por campo inválido:

```json
{
  "error": "validation_error",
  "details": [
    { "field": "title", "message": "must have between 10 and 100 characters" },
    { "field": "images.0", "message": "must be an http(s) URL" }
  ]
}
```

ou `invalid_request` para um corpo que não é JSON válido.

**`401`**: `{ "error": "unauthorized" }`, com o header `WWW-Authenticate: Bearer`, quando o token falta, está errado ou vem em outro esquema. A autenticação é checada antes da validação.

## `GET /v1/ads`

Lista anúncios do mais recente para o mais antigo.

| Query | Padrão | Descrição |
| --- | --- | --- |
| `category` | (todas) | Filtra por categoria. |
| `status` | `approved` | Por padrão só os publicados. Use `pending`, `rejected` ou `failed` para ver os outros. |
| `page` | `1` | Inteiro ≥ 1. |
| `pageSize` | `20` | Inteiro de 1 a 100. |

```bash
curl "http://localhost:3000/v1/ads?category=veiculos&page=1&pageSize=10"
```

**`200`**:

```json
{
  "data": [ { "id": "…", "title": "…", "status": "approved", "…": "…" } ],
  "pagination": { "page": 1, "pageSize": 10, "totalItems": 10, "totalPages": 1 }
}
```

Uma página além da última responde `200` com `data: []`. Um parâmetro inválido responde `400 validation_error`.

## `GET /v1/ads/{id}`

**`200`**: o `Ad`, em qualquer status (inclusive com o `rejectionReason`).
**`404`**: `{"error": "not_found"}` para um id inexistente ou malformado.

## `GET /health`

`200 {"status":"ok"}` quando a API consegue falar com o banco.

## Erros

| Status | `error` | Quando |
| --- | --- | --- |
| 400 | `validation_error` / `invalid_request` | Corpo ou parâmetros inválidos. |
| 404 | `not_found` | Anúncio ou rota inexistente. |
| 413 | `payload_too_large` | Corpo maior que 1 MB. |
| 415 | `unsupported_media_type` | `Content-Type` diferente de JSON. |
| 500 | `internal_error` | Erro inesperado (detalhes só no log). |
