/**
 * Structured domain error hierarchy.
 *
 * Design decisions:
 * - All errors extend DomainError so callers can do `instanceof DomainError`
 *   to distinguish our errors from unexpected runtime errors.
 * - Each subclass carries contextual metadata (statusCode, carrierId, etc.)
 *   so higher layers can make informed decisions (retry, surface to user, etc.)
 * - We intentionally avoid a generic "CarrierError" catch-all; named subtypes
 *   force callers to think about each failure mode explicitly.
 */

// ---------------------------------------------------------------------------
// Base
// ---------------------------------------------------------------------------

export abstract class DomainError extends Error {
  /** Machine-readable error code for programmatic handling */
  public abstract readonly code: string;

  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    // Restore prototype chain broken by extending built-in Error
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = new.target.name;

    // Preserve the original stack trace when wrapping another error
    if (cause instanceof Error && cause.stack) {
      this.stack = `${this.stack}\nCaused by: ${cause.stack}`;
    }
  }
}

// ---------------------------------------------------------------------------
// Specific error types
// ---------------------------------------------------------------------------

/**
 * Thrown when the carrier rejects our OAuth credentials or the token is
 * expired and cannot be refreshed.
 */
export class AuthenticationError extends DomainError {
  public readonly code = 'AUTHENTICATION_ERROR';

  constructor(
    message: string,
    public readonly carrierId: string,
    cause?: unknown,
  ) {
    super(message, cause);
  }
}

/**
 * Thrown when the carrier API returns a non-2xx response after successful
 * authentication.  Carries the HTTP status and raw response body for
 * debugging without leaking them directly to end users.
 */
export class CarrierAPIError extends DomainError {
  public readonly code = 'CARRIER_API_ERROR';

  constructor(
    message: string,
    public readonly carrierId: string,
    public readonly httpStatus: number,
    public readonly responseBody?: unknown,
    cause?: unknown,
  ) {
    super(message, cause);
  }
}

/**
 * Thrown when input fails Zod schema validation before the request is
 * sent to the carrier.  Carries the list of field-level errors.
 */
export class ValidationError extends DomainError {
  public readonly code = 'VALIDATION_ERROR';

  constructor(
    message: string,
    public readonly fieldErrors: Record<string, string[]>,
    cause?: unknown,
  ) {
    super(message, cause);
  }
}

/**
 * Thrown when a network request to the carrier API exceeds the configured
 * timeout.  Distinguish from CarrierAPIError so callers can apply retry
 * logic specifically for timeouts.
 */
export class TimeoutError extends DomainError {
  public readonly code = 'TIMEOUT_ERROR';

  constructor(
    message: string,
    public readonly carrierId: string,
    public readonly timeoutMs: number,
    cause?: unknown,
  ) {
    super(message, cause);
  }
}

/**
 * Thrown when the carrier returns a response body that cannot be parsed
 * or does not match the expected shape.
 */
export class MalformedResponseError extends DomainError {
  public readonly code = 'MALFORMED_RESPONSE_ERROR';

  constructor(
    message: string,
    public readonly carrierId: string,
    cause?: unknown,
  ) {
    super(message, cause);
  }
}
