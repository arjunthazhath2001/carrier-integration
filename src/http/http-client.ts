/**
 * Minimal HTTP client abstraction.
 *
 * Design decisions:
 * - We define an interface (HttpClient) instead of using axios directly throughout
 *   the codebase.  This makes the HTTP layer swappable for any implementation
 *   (fetch, got, undici) and — crucially — mockable in tests without patching
 *   module internals.
 * - AxiosHttpClient is the default production implementation.
 * - Tests inject a stub that implements HttpClient without any network I/O.
 */

import axios, {
  AxiosInstance,
  AxiosRequestConfig,
  isAxiosError,
} from 'axios';

// ---------------------------------------------------------------------------
// Abstractions
// ---------------------------------------------------------------------------

export interface HttpRequestConfig {
  url: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: Record<string, string>;
  /** Request body (will be JSON-serialized for POST/PUT) */
  data?: unknown;
  /** Query string params */
  params?: Record<string, string>;
  /** Timeout in milliseconds */
  timeoutMs?: number;
}

export interface HttpResponse<T = unknown> {
  status: number;
  data: T;
  headers: Record<string, string>;
}

/**
 * Abstraction that all carrier clients depend on.
 * Swap this to switch HTTP libraries or inject mocks in tests.
 *
 * Returns `unknown` data — callers cast or validate the response shape
 * themselves (e.g. via a type-guard in ups.client.ts).  Using `unknown`
 * instead of a generic method makes the interface trivially mockable in
 * tests without fighting TypeScript's variance rules.
 */
export interface HttpClient {
  request(config: HttpRequestConfig): Promise<HttpResponse<unknown>>;
}

// ---------------------------------------------------------------------------
// Production implementation: Axios
// ---------------------------------------------------------------------------

export class AxiosHttpClient implements HttpClient {
  private readonly axiosInstance: AxiosInstance;

  constructor(baseConfig?: AxiosRequestConfig) {
    this.axiosInstance = axios.create({
      // Default timeout of 15 seconds; callers can override per-request
      timeout: 15_000,
      ...baseConfig,
    });
  }

  async request(config: HttpRequestConfig): Promise<HttpResponse<unknown>> {
    const axiosConfig: AxiosRequestConfig = {
      url: config.url,
      method: config.method,
      headers: config.headers,
      data: config.data,
      params: config.params,
      ...(config.timeoutMs !== undefined && { timeout: config.timeoutMs }),
    };

    // Let axios errors propagate naturally — the caller (ups.client.ts) is
    // responsible for catching them and converting to DomainError types.
    const response = await this.axiosInstance.request<unknown>(axiosConfig);

    return {
      status: response.status,
      data: response.data,
      headers: normalizeHeaders(response.headers),
    };
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Normalize axios header format to a plain string map.
 * Axios headers can be an AxiosHeaders object — we flatten it here.
 */
function normalizeHeaders(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {};
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'string') {
      result[key.toLowerCase()] = value;
    }
  }
  return result;
}

/**
 * Type-guard for Axios errors.
 * Re-exported so caller code doesn't need to import from axios directly.
 */
export { isAxiosError };
