/**
 * UPS Carrier implementation.
 *
 * Implements the Carrier interface — this is the only UPS-specific class that
 * the rest of the application needs to know about.
 *
 * Responsibilities (orchestration only):
 * 1. Validate the incoming RateRequest using the domain Zod schema.
 * 2. Obtain a valid OAuth token via UPSAuth.
 * 3. Build the UPS-specific request payload via UPSMapper.
 * 4. Delegate the HTTP call to UPSClient.
 * 5. Map the raw response back to domain RateQuotes via UPSMapper.
 * 6. Handle the one retry pattern for expired tokens (401 → refresh → retry once).
 * 7. Translate any unexpected errors into structured DomainError types.
 *
 * Design decisions:
 * - No HTTP logic here.  No raw JSON field access here.
 *   If you find yourself touching `response.RateResponse.RatedShipment` inside
 *   this file, move it to the mapper.
 * - The 401-retry is handled exactly once.  If the second attempt also 401s,
 *   we propagate the AuthenticationError — avoid infinite retry loops.
 */

import { ZodError } from 'zod';
import type { Carrier } from '../base/carrier.interface';
import { RateRequestSchema, type RateQuote, type RateRequest } from '../../domain/rate';
import {
  AuthenticationError,
  ValidationError,
  DomainError,
  CarrierAPIError,
} from '../../domain/errors';
import type { UPSAuth } from './ups.auth';
import type { UPSClient } from './ups.client';
import type { UPSMapper } from './ups.mapper';

export class UPSCarrier implements Carrier {
  public readonly carrierId = 'ups';

  constructor(
    private readonly auth: UPSAuth,
    private readonly client: UPSClient,
    private readonly mapper: UPSMapper,
  ) {}

  async getRates(request: RateRequest): Promise<RateQuote[]> {
    // --- Step 1: Validate input ---
    const parseResult = RateRequestSchema.safeParse(request);
    if (!parseResult.success) {
      throw new ValidationError(
        'Invalid rate request',
        flattenZodErrors(parseResult.error),
        parseResult.error,
      );
    }
    const validatedRequest = parseResult.data;

    // --- Step 2: Build UPS payload ---
    const upsPayload = this.mapper.toUPSRateRequest(validatedRequest);

    // --- Step 3: Obtain token and call API (with one 401 retry) ---
    const rawResponse = await this.callWithTokenRefresh(upsPayload);

    // --- Step 4: Map to domain types ---
    return this.mapper.toRateQuotes(rawResponse);
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  /**
   * Attempt the API call, and if we get a 401 (stale token), invalidate the
   * token cache and retry exactly once.
   */
  private async callWithTokenRefresh(
    payload: ReturnType<UPSMapper['toUPSRateRequest']>,
  ): Promise<Awaited<ReturnType<UPSClient['getRates']>>> {
    const token = await this.auth.getValidToken();

    try {
      return await this.client.getRates(token, payload);
    } catch (err) {
      if (err instanceof AuthenticationError) {
        // Token may have been revoked or expired mid-flight — refresh and retry once
        this.auth.invalidateToken();
        const freshToken = await this.auth.getValidToken();
        // If this second attempt also throws, we let it propagate naturally
        return await this.client.getRates(freshToken, payload);
      }

      // Re-throw DomainErrors as-is (CarrierAPIError, TimeoutError, etc.)
      if (err instanceof DomainError) throw err;

      // Wrap unexpected runtime errors so callers always deal with DomainErrors
      throw new CarrierAPIError(
        `Unexpected error during UPS rate fetch: ${err instanceof Error ? err.message : String(err)}`,
        this.carrierId,
        0,
        undefined,
        err,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Utility
// ---------------------------------------------------------------------------

function flattenZodErrors(error: ZodError): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const path = issue.path.join('.') || '_root';
    if (!result[path]) result[path] = [];
    result[path].push(issue.message);
  }
  return result;
}
