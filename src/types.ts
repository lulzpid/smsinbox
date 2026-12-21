/** Envelope returned by every endpoint. */
export interface Envelope<T> {
  data: T;
  error: ApiErrorPayload | null;
}

export interface ApiErrorPayload {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface Service {
  slug: string;
  name: string;
  /** USD float. `null` when upstream stats are unavailable. */
  min_price: number | null;
  total_count: number | null;
}

export interface Country {
  /** Numeric country id as a string, e.g. "16". */
  code: string;
  name: string;
  /** USD float. `null` when upstream stats are unavailable. */
  min_price: number | null;
  total_count: number | null;
  /** 0-100. Present only for countries with enough recent volume. */
  success_rate?: number | null;
}

export interface PriceOption {
  charged_price: number;
  count: number;
}

export interface PriceOperator {
  /** `any`, or a carrier slug such as `o2`. */
  name: string;
  charged_price: number;
  count: number;
}

export interface PriceByOperator {
  hours: number;
  charged_price: number;
  count: number;
}

export interface PriceResponse {
  as_of: string;
  is_stale: boolean;
  rental_purchase_enabled: boolean;
  default_price: PriceOption;
  operators: PriceOperator[];
  rentals: PriceByOperator[];
  operator_rentals: Record<string, PriceByOperator[]>;
  offers: PriceOption[];
  /** Present only when the request used `quote: true`. */
  price_quote_id?: string;
  /** Present only when the request used `quote: true`. */
  quote_expires_at?: string;
}

export interface Balance {
  available_microcents: number;
  currency: "USD";
}

export interface SmsMessage {
  id: string;
  code: string | null;
  text: string;
  received_at: string;
}

export type RentalStatus =
  | "active"
  | "sms_received"
  | "cancelled"
  | "finished"
  | "expired"
  | (string & {});

export interface Rental {
  id: string;
  /** Digits only, no leading `+`. */
  phone_number: string;
  service_slug: string;
  service_name: string;
  country_code: string;
  country_name: string;
  /** Integer microcents. */
  charged_price: number;
  status: RentalStatus;
  sms_code: string | null;
  sms_text: string | null;
  sms_messages: SmsMessage[];
  selected_operator: string | null;
  selected_duration_min: number;
  /** Integer microcents. */
  selected_max_price: number | null;
  replaced_from_rental_id: string | null;
  can_cancel_after: string;
  sms_resend_available_at: string | null;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

export interface RentalSms {
  sms_code: string | null;
  sms_text: string | null;
  sms_messages: SmsMessage[];
  status: RentalStatus;
}

export interface RentResult {
  rentals: Rental[];
  quantity: number;
}

export interface RentalPage {
  rentals: Rental[];
  total: number;
  page: number;
  page_size: number;
}

export interface ActionResult {
  message: string;
}

export interface ResendResult extends ActionResult {
  resend_available_at: string | null;
}

export interface RentParams {
  service_slug: string;
  country_code: string;
  /** 1-10, defaults to 1. */
  quantity?: number;
  /** >= 20, defaults to 20. Must match a duration from {@link SmsInboxClient.price}. */
  duration_minutes?: number;
  operator?: string;
  /** Integer microcents. */
  max_price?: number;
  price_quote_id?: string;
  /** Retry-safe key. Generated automatically when omitted. */
  idempotencyKey?: string;
}
