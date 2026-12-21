import ky, { type KyInstance, type Options as KyOptions } from "ky";
import { SmsInboxError } from "./errors";
import type {
  ActionResult,
  Balance,
  Country,
  Envelope,
  PriceResponse,
  RentParams,
  Rental,
  RentalPage,
  RentalSms,
  RentResult,
  ResendResult,
  Service,
} from "./types";

export const DEFAULT_BASE_URL = "https://smsinbox.net/api/client/v1";

export interface SmsInboxOptions {
  /** API key from Dashboard -> API Dashboard, prefixed `smsi_`. */
  apiKey: string;
  baseUrl?: string;
  /** Custom fetch, e.g. a proxy-aware or instrumented implementation. */
  fetch?: typeof globalThis.fetch;
  /** Per-request timeout in ms, defaults to 15_000. */
  timeout?: number;
  /** Retries per request, defaults to 2. */
  retry?: number;
  /** Extra headers on every request. */
  headers?: Record<string, string>;
  /** Escape hatch for anything else `ky` accepts. */
  kyOptions?: KyOptions;
}

export interface PollOptions {
  /** Poll interval in ms, defaults to 5_000 (the upstream refresh floor). */
  interval?: number;
  /** Give up after this many ms, defaults to 10 minutes or the rental expiry. */
  timeout?: number;
  signal?: AbortSignal;
  /** Called after every poll with the current state. */
  onPoll?: (sms: RentalSms, attempt: number) => void;
}

const MICROCENTS = 1_000_000;

/** `447529522368` -> `+447529522368`. */
export function toE164(digits: string): string {
  return digits.startsWith("+") ? digits : `+${digits}`;
}

/** `1350000` microcents -> `1.35` USD. */
export function microcentsToUsd(microcents: number): number {
  return microcents / MICROCENTS;
}

export function usdToMicrocents(usd: number): number {
  return Math.round(usd * MICROCENTS);
}

/**
 * Client for the SMSINBOX short-term rental API.
 *
 * ```ts
 * const sms = new SmsInboxClient({ apiKey: process.env.SMSINBOX_KEY! });
 * const rental = await sms.rentAndWait({ service_slug: "wa", country_code: "16" });
 * console.log(rental.sms_code);
 * ```
 */
export class SmsInboxClient {
  readonly #http: KyInstance;

  constructor(options: SmsInboxOptions) {
    if (!options.apiKey) throw new SmsInboxError("AUTH_UNAUTHORIZED", "apiKey is required", 0);

    this.#http = ky.create({
      prefixUrl: (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, ""),
      timeout: options.timeout ?? 15_000,
      throwHttpErrors: false,
      retry: {
        limit: options.retry ?? 2,
        // POSTs carry Idempotency-Key on the only paths where a duplicate costs money.
        methods: ["get", "post"],
        statusCodes: [408, 413, 429, 500, 502, 503, 504],
        // Wait for 429s and 503s, honouring Retry-After.
        afterStatusCodes: [413, 429, 503, 504],
        backoffLimit: 8_000,
      },
      headers: { authorization: `Bearer ${options.apiKey}`, ...options.headers },
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      ...options.kyOptions,
    } as KyOptions);
  }

  async #request<T>(
    path: string,
    options: {
      method?: "get" | "post";
      searchParams?: Record<string, string | number | undefined>;
      json?: unknown;
      idempotencyKey?: string;
    } = {},
  ): Promise<T> {
    const headers: Record<string, string> = {};
    if (options.idempotencyKey !== undefined) headers["idempotency-key"] = options.idempotencyKey;

    const searchParams = Object.entries(options.searchParams ?? {}).reduce<Record<string, string>>(
      (acc, [key, value]) => {
        if (value !== undefined) acc[key] = String(value);
        return acc;
      },
      {},
    );

    let response: Response;
    try {
      response = await this.#http(path, {
        method: (options.method ?? "get").toUpperCase(),
        headers,
        ...(Object.keys(searchParams).length === 0 ? {} : { searchParams }),
        ...(options.json === undefined ? {} : { json: options.json }),
      });
    } catch (cause) {
      throw new SmsInboxError("TRANSPORT_ERROR", (cause as Error).message, 0, { cause });
    }

    let body: Envelope<T>;
    try {
      body = (await response.json()) as Envelope<T>;
    } catch (cause) {
      throw new SmsInboxError("MALFORMED_RESPONSE", "response was not JSON", response.status, { cause });
    }

    if (body.error !== null && body.error !== undefined) {
      const retryAfter = Number(response.headers.get("retry-after")) || undefined;
      throw SmsInboxError.fromPayload(body.error, response.status, retryAfter);
    }
    return body.data;
  }

  #post<T>(path: string, init: { json?: unknown; idempotencyKey?: string } = {}): Promise<T> {
    return this.#request<T>(path, { method: "post", ...init });
  }

  /** Seller-facing services with inventory. */
  services(): Promise<Service[]> {
    return this.#request<Service[]>("catalog/services");
  }

  /** Countries with inventory for a service, best success rate first. */
  countries(serviceSlug: string): Promise<Country[]> {
    return this.#request<Country[]>("catalog/countries", {
      searchParams: { service_slug: serviceSlug },
    });
  }

  /**
   * Price options. Pass `quote: true` to also receive a short-lived
   * `price_quote_id` / `quote_expires_at` for a price-locked purchase.
   */
  price(params: { serviceSlug: string; countryCode: string; quote?: boolean }): Promise<PriceResponse> {
    return this.#request<PriceResponse>("catalog/price", {
      searchParams: {
        service_slug: params.serviceSlug,
        country_code: params.countryCode,
        quote: params.quote === true ? 1 : undefined,
      },
    });
  }

  balance(): Promise<Balance> {
    return this.#request<Balance>("account/balance");
  }

  rent(params: RentParams): Promise<RentResult> {
    const { idempotencyKey, ...body } = params;
    return this.#post<RentResult>("rentals", {
      json: body,
      idempotencyKey: idempotencyKey ?? crypto.randomUUID(),
    });
  }

  rentals(params: { page?: number; pageSize?: number } = {}): Promise<RentalPage> {
    return this.#request<RentalPage>("rentals", {
      searchParams: { page: params.page, page_size: params.pageSize },
    });
  }

  rental(id: string): Promise<Rental> {
    return this.#request<Rental>(`rentals/${id}`);
  }

  sms(id: string): Promise<RentalSms> {
    return this.#request<RentalSms>(`rentals/${id}/sms`);
  }

  cancel(id: string): Promise<ActionResult> {
    return this.#post<ActionResult>(`rentals/${id}/cancel`);
  }

  resend(id: string): Promise<ResendResult> {
    return this.#post<ResendResult>(`rentals/${id}/resend`);
  }

  finish(id: string): Promise<ActionResult> {
    return this.#post<ActionResult>(`rentals/${id}/finish`);
  }

  replace(id: string, idempotencyKey = crypto.randomUUID()): Promise<Rental> {
    return this.#post<Rental>(`rentals/${id}/replace`, { idempotencyKey });
  }

  /**
   * Poll until an SMS lands or the rental goes terminal.
   *
   * Resolves with the rental SMS once `sms_code` is set. Rejects with a plain
   * `Error` on timeout/abort, or when the rental ends without an SMS.
   */
  async waitForSms(id: string, options: PollOptions = {}): Promise<RentalSms> {
    const interval = options.interval ?? 5_000;
    const deadline =
      options.timeout === undefined && options.signal === undefined
        ? Date.now() + (await this.#remainingBudget(id))
        : Date.now() + (options.timeout ?? 600_000);

    for (let attempt = 1; ; attempt++) {
      if (options.signal?.aborted) throw options.signal.reason ?? new Error("aborted");

      const sms = await this.sms(id);
      options.onPoll?.(sms, attempt);
      if (sms.sms_code !== null) return sms;

      if (sms.status === "cancelled" || sms.status === "finished" || sms.status === "expired") {
        throw new Error(`rental ${id} ended (${sms.status}) without an SMS`);
      }
      if (Date.now() + interval > deadline) {
        throw new Error(`timed out waiting for SMS on rental ${id}`);
      }
      await sleep(interval, options.signal);
    }
  }

  /** Milliseconds until rental expiry, clamped to 0..10 minutes. */
  async #remainingBudget(id: string): Promise<number> {
    const rental = await this.rental(id);
    const remaining = new Date(rental.expires_at).getTime() - Date.now();
    return Math.min(Math.max(remaining, 0), 600_000);
  }

  /**
   * Buy one number, wait for the SMS, then finish the rental.
   *
   * This is the whole bot loop in one call. The rental is returned with
   * `sms_code` populated even if `finish` fails. If the wait fails and the
   * rental never received an SMS, it is cancelled for a refund unless
   * `cancel === false`.
   */
  async rentAndWait(
    params: Omit<RentParams, "quantity">,
    options: PollOptions & { finish?: boolean; cancel?: boolean } = {},
  ): Promise<Rental> {
    const { rentals } = await this.rent({ ...params, quantity: 1 });
    const rental = rentals[0];
    if (rental === undefined) throw new Error("rental was not created");

    const { finish = true, cancel = true, ...pollOptions } = options;
    let sms: RentalSms;
    try {
      sms = await this.waitForSms(rental.id, pollOptions);
    } catch (cause) {
      if (cancel) await this.cancelUnused(rental).catch(() => undefined);
      throw cause;
    }
    if (finish) await this.finish(rental.id).catch(() => undefined);
    return { ...rental, ...sms };
  }

  /**
   * Cancel a rental that never received an SMS, waiting out `can_cancel_after`
   * first. Returns `true` when the refund landed.
   */
  async cancelUnused(rental: Rental, signal?: AbortSignal): Promise<boolean> {
    const wait = new Date(rental.can_cancel_after).getTime() - Date.now();
    if (wait > 0) await sleep(wait, signal);
    await this.cancel(rental.id);
    return true;
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(signal?.reason);
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
