/**
 * UPS HTTP client.
 *
 * Responsibilities:
 * - Construct authenticated HTTP requests to the UPS Rating API.
 * - Translate HTTP-level errors (status codes, timeouts) into DomainError types.
 * - Return parsed JSON — it does NOT interpret the content (that's the mapper's job).
 *
 * Design decisions:
 * - HttpClient is injected so this class can be tested without network I/O.
 * - Auth token is injected per-call (the caller fetches it from UPSAuth) so
 *   this class stays stateless and single-responsibility.
 * - 401 errors are surfaced as AuthenticationError so the carrier can trigger
 *   a token refresh and retry once.
 */

import { isAxiosError, type HttpClient } from '../../http/http-client';
import {
  AuthenticationError,
  CarrierAPIError,
  MalformedResponseError,
  TimeoutError,
} from '../../domain/errors';
import type { UPSRateAPIRequest, UPSRateAPIResponse } from './ups.types';

export interface UPSClientConfig {
  baseUrl: string;
  /** Request timeout in milliseconds (default: 15 000) */
  timeoutMs?: number;
}

export class UPSClient {
  private static readonly CARRIER_ID = 'ups';

  constructor(
    private readonly config: UPSClientConfig,
    private readonly httpClient: HttpClient,
  ) {}

  /**
   * POST to the UPS Rating API and return the raw parsed response.
   *
   * @param token   Valid OAuth bearer token (caller is responsible for validity)
   * @param payload Fully-formed UPS rate request object
   */
  async getRates(
    token: string,
    payload: UPSRateAPIRequest,
  ): Promise<UPSRateAPIResponse> {
    const url = `${this.config.baseUrl}/api/rating/v2409/rate`;

    let rawData: unknown;

    try {
      const response = await this.httpClient.request({
        url,
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          transId: this.generateTransactionId(),
          transactionSrc: 'carrier-integration-service',
        },
        data: payload,
        timeoutMs: this.config.timeoutMs ?? 15_000,
      });

      rawData = response.data;
    } catch (err) {
      // Axios encodes network errors and HTTP error responses as thrown errors
      if (isAxiosError(err)) {
        // Timeout
        if (err.code === 'ECONNABORTED' || err.code === 'ERR_CANCELED') {
          throw new TimeoutError(
            `UPS API request timed out after ${this.config.timeoutMs ?? 15_000}ms`,
            UPSClient.CARRIER_ID,
            this.config.timeoutMs ?? 15_000,
            err,
          );
        }

        const status = err.response?.status;
        const body = err.response?.data;

        if (status === 401) {
          throw new AuthenticationError(
            'UPS API returned 401 Unauthorized — token may be expired',
            UPSClient.CARRIER_ID,
            err,
          );
        }

        if (status !== undefined) {
          throw new CarrierAPIError(
            `UPS API returned HTTP ${status}`,
            UPSClient.CARRIER_ID,
            status,
            body,
            err,
          );
        }
      }

      // Unknown / unexpected error
      throw new CarrierAPIError(
        `UPS API call failed: ${err instanceof Error ? err.message : String(err)}`,
        UPSClient.CARRIER_ID,
        0,
        undefined,
        err,
      );
    }

    // Validate response shape — if UPS sends back something unexpected, fail loudly
    if (!isUPSRateAPIResponse(rawData)) {
      throw new MalformedResponseError(
        'UPS rate response does not match expected shape',
        UPSClient.CARRIER_ID,
      );
    }

    return rawData;
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  /** Generate a unique transaction ID for UPS request tracing */
  private generateTransactionId(): string {
    return `cis-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  }
}

/**
 * Runtime type-guard for the UPS rate response.
 * We keep this simple — the mapper will validate individual fields.
 */
function isUPSRateAPIResponse(data: unknown): data is UPSRateAPIResponse {
  if (!data || typeof data !== 'object') return false;
  const d = data as Record<string, unknown>;
  return (
    'RateResponse' in d &&
    typeof d['RateResponse'] === 'object' &&
    d['RateResponse'] !== null
  );
}
