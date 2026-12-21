import type { ApiErrorPayload } from "./types";

/** Machine-readable API error codes documented by SMSINBOX. */
export type ApiErrorCode =
  | "VALIDATION_ERROR"
  | "INVALID_OPERATOR"
  | "RENTAL_OUT_OF_STOCK"
  | "AUTH_UNAUTHORIZED"
  | "BALANCE_INSUFFICIENT"
  | "FEATURE_DISABLED_BY_ADMIN"
  | "RENTAL_CANCEL_LOCKED"
  | "RENTAL_NOT_FOUND"
  | "IDEMPOTENCY_KEY_CONFLICT"
  | "PRICE_CHANGED"
  | "QUOTE_NOT_FOUND"
  | "RENTAL_ACTION_UNAVAILABLE"
  | "RENTAL_CANCEL_NOT_ALLOWED"
  | "RENTAL_NOT_ACTIVE"
  | "RENTAL_REPLACE_NOT_ALLOWED"
  | "RENTAL_SMS_CODE_REQUIRED"
  | "RENTAL_RESEND_LOCKED"
  | "RENTAL_REPLACE_LOCKED"
  | "RATE_LIMITED"
  | "INTERNAL_ERROR"
  | "RENTAL_CANCEL_FAILED"
  | "RENTAL_REPLACE_FAILED";

/**
 * Thrown for any non-2xx response, malformed envelope, or transport failure.
 * `code` is the API code when the server supplied one, `status` the HTTP status
 * (`0` for transport failures).
 */
export class SmsInboxError extends Error {
  override readonly name = "SmsInboxError";
  readonly code: ApiErrorCode | "TRANSPORT_ERROR" | "MALFORMED_RESPONSE";
  readonly status: number;
  readonly details?: Record<string, unknown>;
  /** Seconds the server asked us to wait, from `Retry-After`. */
  readonly retryAfter?: number;

  constructor(
    code: SmsInboxError["code"],
    message: string,
    status: number,
    init: { details?: Record<string, unknown> | undefined; retryAfter?: number | undefined; cause?: unknown } = {},
  ) {
    super(message, init.cause === undefined ? undefined : { cause: init.cause });
    this.code = code;
    this.status = status;
    if (init.details !== undefined) this.details = init.details;
    if (init.retryAfter !== undefined) this.retryAfter = init.retryAfter;
  }

  /** `402 BALANCE_INSUFFICIENT`. */
  get isBalanceError(): boolean {
    return this.code === "BALANCE_INSUFFICIENT";
  }

  /** Limiter tripped. Cancel/replace treat this as "already handled" rather than a failure. */
  get isRateLimited(): boolean {
    return this.code === "RATE_LIMITED";
  }

  /** Rental id unknown, or owned by another account. */
  get isNotFound(): boolean {
    return this.code === "RENTAL_NOT_FOUND";
  }

  static fromPayload(payload: ApiErrorPayload, status: number, retryAfter?: number): SmsInboxError {
    const code = payload.code as ApiErrorCode;
    return new SmsInboxError(code, payload.message || `HTTP ${status}`, status, {
      details: payload.details,
      retryAfter,
    });
  }
}
