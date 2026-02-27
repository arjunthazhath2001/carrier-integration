/**
 * UPS OAuth 2.0 client-credentials authentication.
 *
 * Design decisions:
 * - Token is cached in memory with expiry tracking.  We refresh proactively
 *   60 seconds before expiry to avoid race conditions near the boundary.
 * - The auth module is a class (not a function) so it can own state (token cache)
 *   while remaining injectable and testable.
 * - All HTTP calls go through the injected HttpClient so auth can be tested
 *   without real network calls.
 * - The caller (ups.carrier.ts) never touches tokens directly; it calls
 *   `getValidToken()` which handles caching and refresh transparently.
 */

import type { HttpClient } from '../../http/http-client';
import { AuthenticationError } from '../../domain/errors';
import type { UPSTokenResponse } from './ups.types';

// How many seconds before actual expiry we treat the token as expired.
// This gives us a buffer to refresh without risking a mid-flight 401.
const EXPIRY_BUFFER_SECONDS = 60;

interface CachedToken {
  accessToken: string;
  /** Absolute timestamp (ms) when the token expires */
  expiresAtMs: number;
}

export interface UPSAuthConfig {
  clientId: string;
  clientSecret: string;
  /** Base URL for the UPS API (without trailing slash) */
  baseUrl: string;
}

export class UPSAuth {
  private cachedToken: CachedToken | null = null;

  constructor(
    private readonly config: UPSAuthConfig,
    private readonly httpClient: HttpClient,
  ) {}

  /**
   * Returns a valid access token, fetching or refreshing as necessary.
   * This is the only method external code should call.
   */
  async getValidToken(): Promise<string> {
    if (this.isTokenValid()) {
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      return this.cachedToken!.accessToken;
    }
    return this.fetchNewToken();
  }

  /**
   * Force-invalidate the cached token.
   * Useful after a 401 response — the carrier can call this to ensure the
   * next request gets a fresh token rather than re-using a stale one.
   */
  invalidateToken(): void {
    this.cachedToken = null;
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private isTokenValid(): boolean {
    if (!this.cachedToken) return false;
    const nowMs = Date.now();
    return nowMs < this.cachedToken.expiresAtMs;
  }

  private async fetchNewToken(): Promise<string> {
    // UPS OAuth 2.0 uses HTTP Basic auth with base64(clientId:clientSecret)
    const credentials = Buffer.from(
      `${this.config.clientId}:${this.config.clientSecret}`,
    ).toString('base64');

    let response: Awaited<ReturnType<HttpClient['request']>>;

    try {
      response = await this.httpClient.request({
        url: `${this.config.baseUrl}/security/v1/oauth/token`,
        method: 'POST',
        headers: {
          Authorization: `Basic ${credentials}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          'x-merchant-id': this.config.clientId,
        },
        // application/x-www-form-urlencoded body
        data: 'grant_type=client_credentials',
      });
    } catch (err) {
      throw new AuthenticationError(
        `Failed to obtain UPS access token: ${err instanceof Error ? err.message : String(err)}`,
        'ups',
        err,
      );
    }

    if (response.status !== 200) {
      throw new AuthenticationError(
        `UPS token endpoint returned HTTP ${response.status}`,
        'ups',
      );
    }

    // Cast from unknown — we validate key fields before using them
    const tokenData = response.data as UPSTokenResponse;
    const expiresInSeconds = parseInt(tokenData.expires_in, 10);

    if (isNaN(expiresInSeconds) || expiresInSeconds <= 0) {
      throw new AuthenticationError(
        `UPS returned an invalid expires_in value: ${tokenData.expires_in}`,
        'ups',
      );
    }

    const expiresAtMs =
      Date.now() + (expiresInSeconds - EXPIRY_BUFFER_SECONDS) * 1_000;

    this.cachedToken = {
      accessToken: tokenData.access_token,
      expiresAtMs,
    };

    return tokenData.access_token;
  }
}
