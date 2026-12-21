// Full loop live check, costs one rental: node --env-file=.env scripts/rent.ts [service] [country]
import { SmsInboxClient, toE164 } from "../dist/index.mjs";

const key = process.env.SMSINBOX_KEY;
if (!key) throw new Error("SMSINBOX_KEY missing");

const sms = new SmsInboxClient({ apiKey: key });
const [service = "go", country = "39"] = process.argv.slice(2);

const rental = await sms.rentAndWait(
  { service_slug: service, country_code: country },
  {
    timeout: 180_000,
    interval: 5_000,
    onPoll: (state, attempt) => console.log("poll", attempt, state.status, state.sms_code ?? "-"),
  },
);

console.log("rental", rental.id, toE164(rental.phone_number), rental.status, rental.sms_code);
console.log("text", rental.sms_text);
