// Read-only live check: node --env-file=.env scripts/smoke.ts
import { SmsInboxClient, microcentsToUsd } from "../dist/index.mjs";

const key = process.env.SMSINBOX_KEY;
if (!key) throw new Error("SMSINBOX_KEY missing");

const sms = new SmsInboxClient({ apiKey: key });

const balance = await sms.balance();
console.log("balance", microcentsToUsd(balance.available_microcents), balance.currency);

const services = await sms.services();
console.log("services", services.length, services.slice(0, 5).map((s) => s.slug).join(","));

const [service] = services;
if (service) {
  const countries = await sms.countries(service.slug);
  console.log("countries", service.slug, countries.length, countries.slice(0, 3).map((c) => `${c.code}:${c.success_rate ?? "-"}`).join(","));

  const country = countries[0];
  if (country) {
    const price = await sms.price({ serviceSlug: service.slug, countryCode: country.code, quote: true });
    console.log(
      "price",
      `${service.slug}/${country.code}`,
      price.rental_purchase_enabled,
      microcentsToUsd(price.default_price.charged_price),
      price.quote_expires_at,
    );
  }
}
