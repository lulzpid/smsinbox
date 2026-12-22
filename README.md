<img src="assets/hero.jpg" alt="A phone displaying a six-digit verification code" width="100%">

# smsinbox

SMS Verification for the masses ™️

Tiny TypeScript client for the [SMSINBOX client API](./docs/api.md) — buy a
short-term number, get the code, move on. Built on `ky` (fetch), so it runs on
Node 18+, Bun, Deno and workers without native deps.

Inspired by [sms-number-verifier](https://github.com/transitive-bullshit/sms-number-verifier).

```ts
import { SmsInboxClient } from "smsinbox";

const sms = new SmsInboxClient({ apiKey: process.env.SMSINBOX_KEY! });

const rental = await sms.rentAndWait({ service_slug: "wa", country_code: "16" });
console.log(rental.phone_number, rental.sms_code); // 15551234567 123456
```

## Install

```sh
aube add smsinbox
```

Keys are `smsi_`-prefixed, one active per account, revocable, and rate limited
account-wide across all keys — keep them server-side, one shared limiter.

## Behaviour

- Unwraps `{ data, error }` and throws `SmsInboxError` (`code`, `status`,
  `details`, `retryAfter`).
- `rentAndWait` cancels and refunds the rental if the wait fails (pass
  `cancel: false` to keep it).
- Fresh `Idempotency-Key` per purchase and replace, so a retried timeout cannot
  double-charge.
- Retries 408/429/5xx honouring `Retry-After`.
- Money stays integer microcents; convert at the edge.
- `waitForSms` polls at the 5 s upstream floor, stops on terminal states,
  respects `AbortSignal`.

## Methods

| Method | Endpoint |
| --- | --- |
| `services()` | `GET /catalog/services` |
| `countries(serviceSlug)` | `GET /catalog/countries` |
| `price({ serviceSlug, countryCode, quote })` | `GET /catalog/price` |
| `balance()` | `GET /account/balance` |
| `rent(params)` | `POST /rentals` |
| `rentals({ page, pageSize })` | `GET /rentals` |
| `rental(id)` | `GET /rentals/{id}` |
| `sms(id)` | `GET /rentals/{id}/sms` |
| `cancel(id)` | `POST /rentals/{id}/cancel` |
| `resend(id)` | `POST /rentals/{id}/resend` |
| `finish(id)` | `POST /rentals/{id}/finish` |
| `replace(id)` | `POST /rentals/{id}/replace` |
| `cancelUnused(rental)` | wait out `can_cancel_after`, then cancel |
| `waitForSms(id, opts)` | poll `.../sms` |
| `rentAndWait(params, opts)` | rent → wait → finish |

## Choosing a country

Prefer inventory with a success rate over the cheapest price:

```ts
const countries = await sms.countries("wa");
const best = countries.find((c) => (c.success_rate ?? 0) > 60) ?? countries[0];
```

## Price-locked purchase

```ts
const quote = await sms.price({ serviceSlug: "wa", countryCode: "16", quote: true });
const { rentals } = await sms.rent({
  service_slug: "wa",
  country_code: "16",
  price_quote_id: quote.price_quote_id!,
  max_price: quote.default_price.charged_price,
});
```

## Catching errors

```ts
import { SmsInboxError } from "smsinbox";

try {
  await sms.rent({ service_slug: "wa", country_code: "16" });
} catch (error) {
  if (error instanceof SmsInboxError && error.isBalanceError) {
    // top up, then retry with the same idempotencyKey
  }
}
```

`429` on cancel/replace is not a failure: those paths are idempotent and the
rental state is authoritative. Read `(await sms.rental(id)).status` instead.

## Cancelling an unused rental

```ts
const { rentals } = await sms.rent({ service_slug: "wa", country_code: "16", quantity: 2 });
await Promise.all(rentals.map((r) => sms.cancel(r.id).catch(() => undefined)));
```

Cancels refund only while `can_cancel_after` has passed and the rental is still
`active`, so `cancelUnused(rental)` waits that cooldown out for you.

## Development

```sh
mise install
mise run test
mise run build
```

`mise.toml` pins Node 22 + aube and loads `.env` into every task, so the key
never gets typed. `aube`/`aubr` work directly too, on the pinned toolchain.

Live checks (gitignored `SMSINBOX_KEY` from `.env`):

```sh
mise run smoke          # balance, catalog, price quote — free
mise run rent           # buys one number, waits, cancels on timeout — costs one rental
aubr rent tg 39         # explicit service/country
```

A bare rental only receives an SMS once something actually triggers one (a
signup, a "resend"), so `mise run rent` usually ends on the timeout path.

## License

[PolyForm Noncommercial License 1.0.0](LICENSE.md)
