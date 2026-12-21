import { describe, expect, it, vi } from "vitest";
import { SmsInboxClient, SmsInboxError, toE164, usdToMicrocents } from "../src/index";

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function client(fetchImpl: typeof fetch, retry = 0) {
  return new SmsInboxClient({ apiKey: "smsi_test", fetch: fetchImpl, retry });
}

const rental = {
  id: "00000000-0000-4000-8000-000000000000",
  phone_number: "15551234567",
  service_slug: "wa",
  service_name: "WhatsApp",
  country_code: "16",
  country_name: "United Kingdom",
  charged_price: 1350000,
  status: "active",
  sms_code: null,
  sms_text: null,
  sms_messages: [],
  selected_operator: null,
  selected_duration_min: 20,
  selected_max_price: null,
  replaced_from_rental_id: null,
  can_cancel_after: "2026-05-16T20:35:00.000Z",
  sms_resend_available_at: null,
  expires_at: new Date(Date.now() + 60_000).toISOString(),
  created_at: "2026-05-16T20:30:00.000Z",
  updated_at: "2026-05-16T20:30:00.000Z",
};

describe("requests", () => {
  it("unwraps the envelope and sends auth + query", async () => {
    const fetchImpl = vi.fn<(request: Request) => Promise<Response>>(async () =>
      json(200, { data: [{ slug: "wa", name: "WhatsApp", min_price: 0.135, total_count: 1 }], error: null }),
    );
    const services = await client(fetchImpl as unknown as typeof fetch).services();

    expect(services[0]?.slug).toBe("wa");
    const request = fetchImpl.mock.calls[0]?.[0] as unknown as Request;
    expect(request.url).toBe("https://smsinbox.net/api/client/v1/catalog/services");
    expect(request.headers.get("authorization")).toBe("Bearer smsi_test");
  });

  it("maps error envelopes to SmsInboxError", async () => {
    const fetchImpl = vi.fn<(request: Request) => Promise<Response>>(async () =>
      json(402, { data: null, error: { code: "BALANCE_INSUFFICIENT", message: "top up" } }),
    );

    await expect(client(fetchImpl as unknown as typeof fetch).rent({ service_slug: "wa", country_code: "16" }))
      .rejects.toMatchObject({ code: "BALANCE_INSUFFICIENT", status: 402 });
  });

  it("sends an idempotency key on purchases and reuses a supplied one", async () => {
    const fetchImpl = vi.fn<(request: Request) => Promise<Response>>(async () => json(201, { data: { rentals: [rental], quantity: 1 }, error: null }));
    const sms = client(fetchImpl as unknown as typeof fetch);

    await sms.rent({ service_slug: "wa", country_code: "16" });
    await sms.rent({ service_slug: "wa", country_code: "16", idempotencyKey: "fixed-key" });

    const requests = fetchImpl.mock.calls.map((call) => call[0] as unknown as Request);
    expect(requests[0]?.headers.get("idempotency-key")).toMatch(/^[0-9a-f-]{36}$/);
    expect(requests[1]?.headers.get("idempotency-key")).toBe("fixed-key");
  });

  it("surfaces Retry-After on 429", async () => {
    const fetchImpl = vi.fn<(request: Request) => Promise<Response>>(async () =>
      json(429, { data: null, error: { code: "RATE_LIMITED", message: "slow down" } }, { "retry-after": "7" }),
    );

    const error = await client(fetchImpl as unknown as typeof fetch)
      .sms("abc")
      .catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(SmsInboxError);
    expect((error as SmsInboxError).retryAfter).toBe(7);
    expect((error as SmsInboxError).isRateLimited).toBe(true);
  });
});

describe("waitForSms", () => {
  it("resolves once a code lands", async () => {
    let calls = 0;
    const fetchImpl = vi.fn<(request: Request) => Promise<Response>>(async () => {
      calls++;
      return calls < 3
        ? json(200, { data: { sms_code: null, sms_text: null, sms_messages: [], status: "active" }, error: null })
        : json(200, {
            data: { sms_code: "123456", sms_text: "Your code is 123456", sms_messages: [], status: "sms_received" },
            error: null,
          });
    });

    const sms = await client(fetchImpl as unknown as typeof fetch).waitForSms("abc", { interval: 1 });
    expect(sms.sms_code).toBe("123456");
  });

  it("fails when the rental ends without an SMS", async () => {
    const fetchImpl = vi.fn<(request: Request) => Promise<Response>>(async () =>
      json(200, { data: { sms_code: null, sms_text: null, sms_messages: [], status: "cancelled" }, error: null }),
    );

    await expect(client(fetchImpl as unknown as typeof fetch).waitForSms("abc")).rejects.toThrow(/cancelled/);
  });
});

describe("helpers", () => {
  it("converts numbers to E.164 and USD to microcents", () => {
    expect(toE164("447529522368")).toBe("+447529522368");
    expect(usdToMicrocents(1.35)).toBe(1350000);
  });
});

describe("rentAndWait", () => {
  it("cancels the rental when the wait times out", async () => {
    const paths: string[] = [];
    const fetchImpl = vi.fn<(request: Request) => Promise<Response>>(async (request) => {
      const path = new URL(request.url).pathname;
      paths.push(path);
      if (path.endsWith("/sms")) {
        return json(200, { data: { sms_code: null, sms_text: null, sms_messages: [], status: "active" }, error: null });
      }
      if (request.method === "POST" && path.endsWith("/rentals")) {
        return json(201, {
          data: { rentals: [{ ...rental, can_cancel_after: "2020-01-01T00:00:00.000Z" }], quantity: 1 },
          error: null,
        });
      }
      return json(200, { data: { message: "rental cancelled and refunded" }, error: null });
    });

    await expect(
      client(fetchImpl as unknown as typeof fetch).rentAndWait({ service_slug: "wa", country_code: "16" }, { timeout: 1, interval: 1 }),
    ).rejects.toThrow(/timed out/);

    expect(paths.filter((path) => path.endsWith("/cancel"))).toHaveLength(1);
  });
});
