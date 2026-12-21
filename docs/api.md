# SMSINBOX Client API v1

Source: <https://smsinbox.net/api-docs> (pulled 2026-12-21)

REST JSON endpoints for short-term SMS verification rentals, authenticated with
user-generated SMSINBOX API keys.

| Property | Value |
| --- | --- |
| Base URL | `https://smsinbox.net/api/client/v1` |
| Auth | `Authorization: Bearer <api_key>` |
| Scope | Short-term rentals only |
| Envelope | `{ data, error }` on every response |
| Content type | `application/json` |

Every response — success or failure — carries the envelope. `data` is `null`
on failure, `error` is `null` on success.

## API key

Requests use a user-generated key from a SMSINBOX account, sent as
`Authorization: Bearer smsi_your_key`.

1. Sign in, open the API Dashboard (`https://smsinbox.net/dashboard/api`), and
   generate a client API key from Key management.
2. Copy the new key. The full key is shown **once**; afterwards the dashboard
   only masks it.
3. Rotate when needed.

| Subject | Behaviour |
| --- | --- |
| Where | Dashboard → API Dashboard |
| Active keys | One active key per account |
| Regeneration | Generating a new key immediately revokes the current one |
| Expiry | Optional; if set, must be at least 30 days out |
| Revocation | Revoke in the API Dashboard |
| History | Creation, last use, expiry and revocation events are recorded |

## Safe retries

Send `Idempotency-Key` on POST requests that **buy or replace** a rental. If the
first request reaches SMSINBOX but the client times out, retrying with the same
key makes the API treat it as the same operation instead of creating a duplicate.

| Subject | Behaviour |
| --- | --- |
| Source | Client-generated, usually a UUID. Not the API key, not copied from the dashboard |
| New operation | New key per new purchase or replacement attempt |
| Retry after timeout | Reuse the same key with the same request body |
| GET requests | Do not send it; GETs create/replace nothing |
| Limit | ≤ 128 characters |

```
Idempotency-Key: 550e8400-e29b-41d4-a716-446655440000
```

## Rate limits

Limits are **per account**, not per key or per IP — more keys do not raise them.
Each request is checked against both the account-wide umbrella and the
per-endpoint limit; the stricter applies.

| Bucket | Limit |
| --- | --- |
| All endpoints (umbrella) | 1200 requests / min |
| Catalog (services, countries) | 120 requests / min |
| Price quote | 60 requests / min |
| Purchase a number | 30 requests / min |
| Rental status (list & detail) | 600 requests / min |
| Fetch SMS | 600 requests / min |
| Actions (finish, cancel, resend, replace) | 30 requests / min |
| Live status/SMS refresh | At most one upstream refresh per rental every 5 s |

Every response includes:

| Header | Meaning |
| --- | --- |
| `X-RateLimit-Limit` | Max requests in the current window for the primary limiter |
| `X-RateLimit-Remaining` | Requests left in the window; throttle proactively |
| `X-RateLimit-Reset` | Seconds until the window resets |
| `Retry-After` | Present only on `429 RATE_LIMITED`; seconds to wait |

Other limiters (per-rental cancel-like budgets, idempotency replay) are not
surfaced. Size clients by aggregate request rate, not thread count: one shared
limiter in front of all workers, read the headers on every response, sleep for
`Retry-After` on a 429. Status and SMS reads are served from SMSINBOX, so
polling every few seconds per rental is fine. Cancel and replace also enforce a
per-rental guard, so rapid repeats on the same rental get limited separately.

## Field conventions

| Field | Convention |
| --- | --- |
| Timestamps | ISO 8601 UTC strings, e.g. `2026-05-16T20:38:00.000Z` |
| Prices | Integer **microcents** (1 USD = 1,000,000) unless named `min_price` (USD float) |
| Phone numbers | Digits only, no leading `+`, e.g. `447529522368`. E.164 minus the plus; prepend `+` client-side |
| SMS text | `sms_text` and `sms_messages[].text` are decoded UTF-8; HTML entities such as `&#39;` are decoded to `'` |
| IDs | All identifiers (rentals, SMS messages, quotes) are UUIDv4 |
| Error envelope | `{ "data": null, "error": { "code", "message" } }`; some errors add optional `error.details` with machine-readable fields — treat it as optional |

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/catalog/services` | List visible services available for short-term rentals |
| GET | `/catalog/countries` | List countries where a service currently has visible inventory |
| GET | `/catalog/price` | Get price options and optionally create a short-lived quote |
| GET | `/account/balance` | Read the account's available balance |
| POST | `/rentals` | Buy one or more short-term numbers |
| GET | `/rentals` | List the caller's rentals |
| GET | `/rentals/{id}` | Get stored status and details for one rental |
| GET | `/rentals/{id}/sms` | Read SMS code, text, all messages, and rental status |
| POST | `/rentals/{id}/cancel` | Cancel an unused rental and refund when still allowed |
| POST | `/rentals/{id}/resend` | Request another SMS after an SMS already arrived |
| POST | `/rentals/{id}/finish` | Mark a rental finished after SMS arrived |
| POST | `/rentals/{id}/replace` | Replace a still-unused active rental when allowed |

---

## GET /catalog/services

List visible services available for short-term rentals.

**Auth** `Authorization: Bearer smsi_your_key` · **Body** none

**Success** `200 OK` — services with display name, minimum price in USD and
total available count. `min_price` and `total_count` are always present; either
can be `null` when upstream stats are unavailable. `min_price` is an approximate
lowest upstream price and may differ slightly from the cheapest offer from
`/catalog/price`.

**Errors** `401 AUTH_UNAUTHORIZED` · `429 RATE_LIMITED` · `500 INTERNAL_ERROR`

```bash
curl \
  -H "Authorization: Bearer smsi_your_key" \
  "https://smsinbox.net/api/client/v1/catalog/services"
```

```json
{
  "data": [
    { "slug": "wa", "name": "WhatsApp", "min_price": 0.135, "total_count": 42 }
  ],
  "error": null
}
```

## GET /catalog/countries

List countries where a service currently has visible inventory.

**Auth** bearer · **Query** `service_slug` (required) · **Body** none

**Success** `200 OK` — countries for the service with minimum price in USD and
total available count, best quality first. `min_price`/`total_count` always
present, either may be `null`. `success_rate` (0–100) is the percentage of
recent numbers in that country that received an SMS; present only where recent
volume is sufficient. Countries with a `success_rate` come first, highest
first.

**Errors** `400 VALIDATION_ERROR` · `401 AUTH_UNAUTHORIZED` · `429 RATE_LIMITED`
· `500 INTERNAL_ERROR`

```bash
curl \
  -H "Authorization: Bearer smsi_your_key" \
  "https://smsinbox.net/api/client/v1/catalog/countries?service_slug=wa"
```

```json
{
  "data": [
    {
      "code": "16",
      "name": "United Kingdom",
      "min_price": 0.135,
      "total_count": 18,
      "success_rate": 71.5
    }
  ],
  "error": null
}
```

## GET /catalog/price

Get price options and optionally create a short-lived quote for purchase.

**Auth** bearer · **Query** `service_slug`, `country_code` (required),
`quote=1` (optional) · **Body** none

With `quote=1` the response adds `price_quote_id` and `quote_expires_at`;
without it those fields are omitted.

**Success** `200 OK` — current price options. Price fields are integer
microcents unless named `min_price`. `operators[].name` is `any` for the
aggregate option, or a carrier slug from upstream (e.g. `o2`, `ee`, `vodafone`);
the carrier set varies per country/service.

**Errors** `400 VALIDATION_ERROR` · `400 RENTAL_OUT_OF_STOCK` ·
`401 AUTH_UNAUTHORIZED` · `429 RATE_LIMITED` · `500 INTERNAL_ERROR`

```bash
curl \
  -H "Authorization: Bearer smsi_your_key" \
  "https://smsinbox.net/api/client/v1/catalog/price?service_slug=wa&country_code=16&quote=1"
```

```json
{
  "data": {
    "as_of": "2026-05-16T20:30:00.000Z",
    "is_stale": false,
    "rental_purchase_enabled": true,
    "price_quote_id": "00000000-0000-4000-8000-000000000000",
    "quote_expires_at": "2026-05-16T20:31:15.000Z",
    "default_price": { "charged_price": 1350000, "count": 18 },
    "operators": [
      { "name": "any", "charged_price": 1350000, "count": 18 },
      { "name": "o2", "charged_price": 1350000, "count": 6 },
      { "name": "vodafone", "charged_price": 1400000, "count": 5 }
    ],
    "rentals": [ { "hours": 2, "charged_price": 1350000, "count": 18 } ],
    "operator_rentals": {
      "any": [ { "hours": 2, "charged_price": 1350000, "count": 18 } ]
    },
    "offers": [ { "charged_price": 1350000, "count": 18 } ]
  },
  "error": null
}
```

## GET /account/balance

Read the authenticated account's current available balance.

**Auth** bearer · **Body** none

**Success** `200 OK` — `available_microcents` is the exact integer microcents
(divide by 1,000,000 for USD). `currency` is always `USD`.

**Errors** `401 AUTH_UNAUTHORIZED` · `429 RATE_LIMITED` · `500 INTERNAL_ERROR`

```bash
curl \
  -H "Authorization: Bearer smsi_your_key" \
  "https://smsinbox.net/api/client/v1/account/balance"
```

```json
{ "data": { "available_microcents": 1350000, "currency": "USD" }, "error": null }
```

## POST /rentals

Buy one or more short-term numbers.

**Auth** bearer · **Headers** `Content-Type: application/json`, optional
recommended `Idempotency-Key`

**Body**

| Field | Rules |
| --- | --- |
| `service_slug` | Required |
| `country_code` | Required |
| `quantity` | 1..10, defaults to 1 |
| `duration_minutes` | ≥ 20, defaults to 20; must match a duration returned by `/catalog/price` |
| `operator` | Optional |
| `max_price` | Optional, integer microcents; must fall within currently stocked offer prices |
| `price_quote_id` | Optional |

Unknown body fields are rejected (strict schema). An out-of-range `max_price`
returns `400 VALIDATION_ERROR "selected max price is out of allowed range"` with
`error.details.min_allowed_price` / `error.details.max_allowed_price`.

**Success** `201 Created` — purchased rental records plus requested quantity.
`charged_price` and `selected_max_price` are integer microcents.

**Errors** `400 VALIDATION_ERROR` · `400 INVALID_OPERATOR` ·
`400 RENTAL_OUT_OF_STOCK` · `401 AUTH_UNAUTHORIZED` · `402 BALANCE_INSUFFICIENT`
· `403 FEATURE_DISABLED_BY_ADMIN` · `409 IDEMPOTENCY_KEY_CONFLICT` ·
`409 PRICE_CHANGED` · `409 QUOTE_NOT_FOUND` · `429 RATE_LIMITED` ·
`500 INTERNAL_ERROR`

```bash
curl -X POST "https://smsinbox.net/api/client/v1/rentals" \
  -H "Authorization: Bearer smsi_your_key" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: 550e8400-e29b-41d4-a716-446655440000" \
  -d '{
    "service_slug": "wa",
    "country_code": "16",
    "quantity": 1,
    "duration_minutes": 20,
    "price_quote_id": "00000000-0000-4000-8000-000000000000"
  }'
```

```json
{
  "data": {
    "rentals": [
      {
        "id": "00000000-0000-4000-8000-000000000000",
        "phone_number": "15551234567",
        "service_slug": "wa",
        "service_name": "WhatsApp",
        "country_code": "16",
        "country_name": "United Kingdom",
        "charged_price": 1350000,
        "status": "active",
        "sms_code": null,
        "sms_text": null,
        "sms_messages": [],
        "selected_operator": null,
        "selected_duration_min": 20,
        "selected_max_price": null,
        "replaced_from_rental_id": null,
        "can_cancel_after": "2026-05-16T20:35:00.000Z",
        "sms_resend_available_at": null,
        "expires_at": "2026-05-16T20:55:00.000Z",
        "created_at": "2026-05-16T20:30:00.000Z",
        "updated_at": "2026-05-16T20:30:00.000Z"
      }
    ],
    "quantity": 1
  },
  "error": null
}
```

## GET /rentals

List the caller's short-term rentals.

**Auth** bearer · **Query** `page` (defaults 1), `page_size` (1..100, defaults 20)
· **Body** none

**Success** `200 OK` — rentals with pagination metadata.

**Errors** `400 VALIDATION_ERROR` · `401 AUTH_UNAUTHORIZED` · `429 RATE_LIMITED`
· `500 INTERNAL_ERROR`

```bash
curl \
  -H "Authorization: Bearer smsi_your_key" \
  "https://smsinbox.net/api/client/v1/rentals?page=1&page_size=20"
```

```json
{
  "data": {
    "rentals": [ { "id": "00000000-0000-4000-8000-000000000000", "status": "active" } ],
    "total": 1,
    "page": 1,
    "page_size": 20
  },
  "error": null
}
```

## GET /rentals/{id}

Get current stored status and details for one rental.

**Auth** bearer · **Path** `id` — rental UUID owned by the key's user · **Body** none

**Success** `200 OK` — one rental object, client-safe fields only.

**Errors** `400 VALIDATION_ERROR` · `401 AUTH_UNAUTHORIZED` ·
`404 RENTAL_NOT_FOUND` · `429 RATE_LIMITED` · `500 INTERNAL_ERROR`

```bash
curl \
  -H "Authorization: Bearer smsi_your_key" \
  "https://smsinbox.net/api/client/v1/rentals/00000000-0000-4000-8000-000000000000"
```

## GET /rentals/{id}/sms

Read SMS code, text, all SMS messages, and rental status.

**Auth** bearer · **Path** `id` · **Body** none

**Success** `200 OK` — latest SMS fields, all stored messages, current status.

**Errors** `400 VALIDATION_ERROR` · `401 AUTH_UNAUTHORIZED` ·
`404 RENTAL_NOT_FOUND` · `429 RATE_LIMITED` · `500 INTERNAL_ERROR`

```bash
curl \
  -H "Authorization: Bearer smsi_your_key" \
  "https://smsinbox.net/api/client/v1/rentals/00000000-0000-4000-8000-000000000000/sms"
```

```json
{
  "data": {
    "sms_code": "123456",
    "sms_text": "Your verification code is 123456.",
    "sms_messages": [
      {
        "id": "22222222-2222-4222-8222-222222222222",
        "code": "123456",
        "text": "Your verification code is 123456.",
        "received_at": "2026-05-16T20:38:00.000Z"
      }
    ],
    "status": "sms_received"
  },
  "error": null
}
```

## POST /rentals/{id}/cancel

Cancel an unused rental and refund when cancellation is still allowed.

**Auth** bearer · **Path** `id` · **Body** none

**Success** `200 OK` — confirms cancellation and refund. Repeated cancels on the
same rental within a short window may return `429 RATE_LIMITED` (with
`Retry-After`) before the per-rental status check runs; do not retry on 429 —
the prior cancel either already succeeded (idempotent) or the rental is no
longer active.

**Errors** `400 VALIDATION_ERROR` · `401 AUTH_UNAUTHORIZED` ·
`403 RENTAL_CANCEL_LOCKED` · `404 RENTAL_NOT_FOUND` ·
`409 RENTAL_ACTION_UNAVAILABLE` · `409 RENTAL_CANCEL_NOT_ALLOWED` ·
`409 RENTAL_NOT_ACTIVE` · `429 RATE_LIMITED` · `502 RENTAL_CANCEL_FAILED`

```bash
curl -X POST \
  -H "Authorization: Bearer smsi_your_key" \
  "https://smsinbox.net/api/client/v1/rentals/00000000-0000-4000-8000-000000000000/cancel"
```

```json
{ "data": { "message": "rental cancelled and refunded" }, "error": null }
```

## POST /rentals/{id}/resend

Request another SMS for a rental after an SMS has already arrived.

**Auth** bearer · **Path** `id` · **Body** none

**Success** `200 OK` — confirms the resend and returns the next availability
timestamp.

**Errors** `400 VALIDATION_ERROR` · `401 AUTH_UNAUTHORIZED` ·
`404 RENTAL_NOT_FOUND` · `409 RENTAL_ACTION_UNAVAILABLE` ·
`409 RENTAL_NOT_ACTIVE` · `409 RENTAL_SMS_CODE_REQUIRED` ·
`429 RENTAL_RESEND_LOCKED` · `429 RATE_LIMITED` · `500 INTERNAL_ERROR`

```bash
curl -X POST \
  -H "Authorization: Bearer smsi_your_key" \
  "https://smsinbox.net/api/client/v1/rentals/00000000-0000-4000-8000-000000000000/resend"
```

```json
{
  "data": {
    "message": "sms resend requested",
    "resend_available_at": "2026-05-16T20:40:00.000Z"
  },
  "error": null
}
```

## POST /rentals/{id}/finish

Mark a rental finished after SMS has arrived.

**Auth** bearer · **Path** `id` · **Body** none

**Success** `200 OK` — confirms the rental was finished.

**Errors** `400 VALIDATION_ERROR` · `401 AUTH_UNAUTHORIZED` ·
`404 RENTAL_NOT_FOUND` · `409 RENTAL_NOT_ACTIVE` ·
`409 RENTAL_SMS_CODE_REQUIRED` · `429 RATE_LIMITED` · `500 INTERNAL_ERROR`

```bash
curl -X POST \
  -H "Authorization: Bearer smsi_your_key" \
  "https://smsinbox.net/api/client/v1/rentals/00000000-0000-4000-8000-000000000000/finish"
```

```json
{ "data": { "message": "rental finished" }, "error": null }
```

## POST /rentals/{id}/replace

Replace a still-unused active rental when replacement is allowed.

**Auth** bearer · **Path** `id` · **Headers** optional recommended
`Idempotency-Key` · **Body** none

**Success** `200 OK` — the newly purchased replacement rental. The source
rental's status becomes `cancelled` (there is no separate `replaced` state);
distinguish replace from user cancel by reading the new rental's
`replaced_from_rental_id`. Repeated replaces within a short window may return
`429 RATE_LIMITED` (with `Retry-After`) before the status check runs.

**Errors** `400 VALIDATION_ERROR` · `400 RENTAL_OUT_OF_STOCK` ·
`401 AUTH_UNAUTHORIZED` · `403 FEATURE_DISABLED_BY_ADMIN` ·
`404 RENTAL_NOT_FOUND` · `409 IDEMPOTENCY_KEY_CONFLICT` ·
`409 RENTAL_ACTION_UNAVAILABLE` · `409 RENTAL_NOT_ACTIVE` ·
`409 RENTAL_REPLACE_NOT_ALLOWED` · `429 RENTAL_REPLACE_LOCKED` ·
`429 RATE_LIMITED` · `500 RENTAL_REPLACE_FAILED` · `502 RENTAL_REPLACE_FAILED`

```bash
curl -X POST \
  -H "Authorization: Bearer smsi_your_key" \
  -H "Idempotency-Key: 9b3a2c0d-6d7f-4a11-9c6a-2a4f1d9e5c21" \
  "https://smsinbox.net/api/client/v1/rentals/00000000-0000-4000-8000-000000000000/replace"
```

---

## Schemas

### Rental

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string (uuid) | Rental identifier |
| `phone_number` | string | Digits only, no `+` |
| `service_slug` | string | e.g. `wa` |
| `service_name` | string | e.g. `WhatsApp` |
| `country_code` | string | Numeric country id as string, e.g. `16` |
| `country_name` | string | e.g. `United Kingdom` |
| `charged_price` | integer | Microcents |
| `status` | string | `active`, `sms_received`, `cancelled`, plus terminal states (e.g. `finished`, `expired`) |
| `sms_code` | string \| null | Extracted code |
| `sms_text` | string \| null | Latest decoded SMS text |
| `sms_messages` | SmsMessage[] | All stored messages |
| `selected_operator` | string \| null | Carrier slug |
| `selected_duration_min` | integer | Purchased duration |
| `selected_max_price` | integer \| null | Microcents |
| `replaced_from_rental_id` | string (uuid) \| null | Set on replacement rentals |
| `can_cancel_after` | string (ISO) | Earliest cancel time |
| `sms_resend_available_at` | string (ISO) \| null | Next allowed resend |
| `expires_at` | string (ISO) | Rental expiry |
| `created_at` | string (ISO) | |
| `updated_at` | string (ISO) | |

### SmsMessage

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string (uuid) | |
| `code` | string \| null | Extracted code |
| `text` | string | Decoded UTF-8 |
| `received_at` | string (ISO) | |

### Envelope

```ts
type Envelope<T> = { data: T; error: null } | { data: null; error: ApiError };
type ApiError = { code: string; message: string; details?: Record<string, unknown> };
```

## Error codes

| Code | Typical status | Meaning |
| --- | --- | --- |
| `VALIDATION_ERROR` | 400 | Bad/missing/unknown field, out-of-range value |
| `INVALID_OPERATOR` | 400 | Unknown carrier slug |
| `RENTAL_OUT_OF_STOCK` | 400 | No inventory for service/country |
| `AUTH_UNAUTHORIZED` | 401 | Missing/revoked/expired key |
| `BALANCE_INSUFFICIENT` | 402 | Not enough account credit |
| `FEATURE_DISABLED_BY_ADMIN` | 403 | Purchases or replaces switched off |
| `RENTAL_CANCEL_LOCKED` | 403 | Too soon to cancel |
| `RENTAL_NOT_FOUND` | 404 | Unknown id, or not owned by the key's user |
| `IDEMPOTENCY_KEY_CONFLICT` | 409 | Key reused with a different body |
| `PRICE_CHANGED` | 409 | Price moved past `max_price`/quote |
| `QUOTE_NOT_FOUND` | 409 | `price_quote_id` expired or unknown |
| `RENTAL_ACTION_UNAVAILABLE` | 409 | Action not valid in current state |
| `RENTAL_CANCEL_NOT_ALLOWED` | 409 | Cancel window closed |
| `RENTAL_NOT_ACTIVE` | 409 | Rental already terminal |
| `RENTAL_REPLACE_NOT_ALLOWED` | 409 | Replacement window closed |
| `RENTAL_SMS_CODE_REQUIRED` | 409 | Finish/resend needs an SMS first |
| `RENTAL_RESEND_LOCKED` | 429 | Resend cooldown active |
| `RENTAL_REPLACE_LOCKED` | 429 | Replace cooldown active |
| `RATE_LIMITED` | 429 | Limiter tripped; read `Retry-After` |
| `INTERNAL_ERROR` | 500 | Server-side failure |
| `RENTAL_CANCEL_FAILED` | 502 | Upstream cancel failed |
| `RENTAL_REPLACE_FAILED` | 500/502 | Upstream replace failed |

## Notes for client design

- Money never comes back as a float except `min_price`; keep microcents as
  integers and only format at the edge.
- `can_cancel_after` and `sms_resend_available_at` are server-set cooldowns —
  schedule against them rather than optimistic retries.
- `429` on cancel/replace is informational, not a failure signal: cancel is
  idempotent and the rental state is authoritative.
- Poll `/rentals/{id}/sms` for the code; it is cheaper than full status and it
  returns status alongside, so a single poll loop covers both.
- Every purchase path that may be retried needs a stable `Idempotency-Key`
  (UUIDv4, reused only for the identical body).
