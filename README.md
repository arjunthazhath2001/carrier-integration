# Carrier Integration Service

**A production-grade TypeScript module for integrating with shipping carriers.**
Currently implements UPS rate shopping, architected to absorb FedEx, DHL, USPS — or anything else — without touching existing code.

---

## The Problem

Shipping sounds simple until you try to automate it.

Every order needs a rate quote. Every rate quote means an API call. And that API call means dealing with deeply nested JSON payloads, OAuth tokens that expire mid-flight, carrier-specific error codes, and request shapes that look nothing like your internal data.

Do that directly in your business logic and you end up with UPS-specific code scattered everywhere. Change one field in the UPS payload and you're hunting through your entire codebase. Want to add FedEx six months later? Start over.


This project solves that by putting a clean layer between your business code and the carrier APIs. Your system asks: *"Here's a shipment — what are my options?"* This module handles the rest.

---

## What's Built

| Capability | Detail |
|---|---|
| UPS rate shopping | Fetch all available service rates for a shipment, or target a specific service |
| OAuth 2.0 token management | Acquire, cache, and refresh tokens — completely transparent to the caller |
| Normalized responses | Every carrier returns the same `RateQuote[]` shape |
| Structured error handling | Every failure mode is a named, typed error class with context |
| Integration tests | 29 tests, zero real API calls, full HTTP layer stubbed via DI |

---

## Tech Stack

| Purpose | Tool |
|---|---|
| Language | TypeScript (strict mode) |
| Runtime | Node.js LTS |
| HTTP client | Axios, behind an injectable interface |
| Runtime validation | Zod |
| Config | dotenv |
| Testing | Vitest |

---

## Project Structure

```
src/
  domain/              Internal types — Address, Package, RateRequest, RateQuote, errors
  carriers/
    base/              The Carrier interface — polymorphism lives here
    ups/               UPS implementation: types, auth, client, mapper, carrier
  services/            RateService — depends on Carrier interface, not UPS directly
  http/                HttpClient abstraction + Axios production implementation
  config/              Environment variable loader with fail-fast validation
  cli/                 Composition root — wires everything together

tests/
  ups.integration.test.ts    29 integration tests, fully stubbed HTTP
```

> [!IMPORTANT]
> Nothing inside `domain/` or `services/` imports anything from `carriers/ups/`. The boundary is enforced structurally, not just by convention.

---

## Setup

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment variables

```bash
cp .env.example .env
```

Then open `.env` and fill in your credentials:

```env
UPS_CLIENT_ID=your_client_id
UPS_CLIENT_SECRET=your_client_secret
UPS_BASE_URL=https://wwwcie.ups.com
```

Use `https://wwwcie.ups.com` for the UPS sandbox and `https://onlinetools.ups.com` for production. Sandbox credentials are available at [developer.ups.com](https://developer.ups.com).

> [!WARNING]
> The service throws a descriptive error at startup if any required variable is missing. It will not silently fail later with an obscure `undefined` reference.

---

## Running the CLI

```bash
npm run dev -- --carrier ups
```

The CLI builds a sample domestic US shipment (Atlanta to New York, 5 lb package) and prints all available rate quotes sorted cheapest first.

**Expected output with valid credentials:**

```
Carrier Integration Service
Carrier: UPS
──────────────────────────────────────────────────

Fetching rates for sample shipment...

Found 6 rate quote(s):

  [03] UPS Ground
    Total:    USD 12.34
    Base:     USD 12.34
    Transit:  3 business day(s)
    Billing:  5 LBS

  [12] UPS 3 Day Select
    Total:    USD 18.90
    Base:     USD 18.90
    Transit:  3 business day(s)
    Billing:  5 LBS

  [02] UPS 2nd Day Air
    Total:    USD 28.50
    Base:     USD 28.50
    Transit:  2 business day(s)
    Billing:  5 LBS

  [01] UPS Next Day Air
    Total:    USD 47.20
    Base:     USD 45.20
    Transit:  1 business day(s)
    Billing:  5 LBS
```

The exact prices and number of services will vary by account and route. What matters: every result is normalized to the same `RateQuote` shape regardless of carrier.

**What a successful run confirms:**

- OAuth token was acquired and cached
- The UPS request payload was constructed correctly
- The raw response was mapped to normalized `RateQuote[]` objects
- Quotes are sorted cheapest to most expensive by `RateService`

### CLI edge cases worth trying

> [!TIP]
> You don't need real credentials to explore failure modes — most of these can be triggered by editing `.env` or the sample request in [`src/cli/index.ts`](src/cli/index.ts).

**Target a single service instead of rate shopping**
Add `serviceCode: '03'` to the sample request — you should get only UPS Ground back, and the outgoing payload will use `RequestOption: "Rate"` instead of `"Shoptimeintransit"`.

**Test with invalid credentials**
Put any garbage values in `.env` and run — you will see:
```
[AUTHENTICATION_ERROR] Failed to obtain UPS access token: ...
```

**Test with a missing required field**
Change `postalCode: ''` in the shipper address in the CLI — you will see:
```
[VALIDATION_ERROR] Invalid rate request
```
No HTTP call is made. Zod validation fires first.

**Test with an unreachable base URL**
Set `UPS_BASE_URL=https://fake.example.com` — you will see either a `TIMEOUT_ERROR` or `CARRIER_API_ERROR` depending on how the connection fails.

---

## Running Tests

```bash
npm test
```

No `.env` file, no UPS account, no network connection needed.

```
✓ tests/ups.integration.test.ts (29 tests) 34ms

Test Files  1 passed (1)
      Tests  29 passed (29)
```

### What the tests cover

| Scenario | What is verified |
|---|---|
| Successful rate shopping | Correct `RateQuote[]` returned, sorted cheapest first |
| Service code → name mapping | `"03"` maps to `"UPS Ground"`, `"01"` to `"UPS Next Day Air"`, etc. |
| Charge mapping | Total, base, and service option amounts parse correctly |
| Transit days | Parsed from `GuaranteedDelivery.BusinessDaysInTransit` |
| Empty rated shipment array | Returns `[]` without throwing |
| Request payload structure | `Shoptimeintransit` vs `Rate`, address fields, package weight and dimensions, auth header |
| Token caching | Only 1 token request issued for multiple sequential rate calls |
| Token refresh | `invalidateToken()` triggers a fresh fetch on next call |
| 401 mid-flight | Token invalidated, refreshed, request retried once — succeeds |
| Persistent 401 | Second failure propagates `AuthenticationError` |
| HTTP 500 | Throws `CarrierAPIError` with `httpStatus: 500` attached |
| Malformed response body | Throws `MalformedResponseError` when shape does not match |
| Network timeout | Throws `TimeoutError` with carrier ID and configured timeout |
| Zod validation failure | Throws `ValidationError` with field-level paths — zero HTTP calls made |

> [!NOTE]
> The HTTP layer is replaced with a `vi.fn()` stub in every test. No module patching, no interceptors — pure dependency injection. The stub is typed to the `HttpClient` interface so tests remain type-safe.

---

## Architecture & Design Decisions

### The Carrier interface

```ts
export interface Carrier {
  getRates(request: RateRequest): Promise<RateQuote[]>;
}
```

`RateService` takes a `Carrier`. It does not know or care what is behind it. Today that is `UPSCarrier`. Tomorrow it could be `FedExCarrier`, a `CachingCarrier` wrapping another, or a `MockCarrier` in tests — the service does not change.

### Domain types vs. carrier types

`src/domain/` has no UPS imports. `src/carriers/ups/ups.types.ts` contains all raw UPS shapes. `ups.mapper.ts` is the only place where one world converts to the other.

When UPS changes a field name in their API response, you change `ups.mapper.ts`. Nothing else breaks.

### Why `HttpClient` is an interface

```ts
export interface HttpClient {
  request(config: HttpRequestConfig): Promise<HttpResponse<unknown>>;
}
```

`UPSAuth` and `UPSClient` both receive an `HttpClient` in their constructors. Tests inject a `vi.fn()`. Production injects `AxiosHttpClient`. The interface is intentionally non-generic — returning `unknown` and letting callers cast or guard makes it trivially mockable without fighting TypeScript's variance rules.

### Token caching with a proactive refresh buffer

The UPS OAuth endpoint has rate limits and adds latency. The cache stores the token with its expiry timestamp and refreshes **60 seconds before** actual expiry — a buffer that prevents the token expiring between the cache check and the end of a slow request.

### Exactly one retry on 401

A 401 mid-flight usually means the cached token was revoked or expired between the validity check and the API call. One retry with a fresh token covers that case. If the second attempt also 401s, something more fundamental is wrong — retrying further would just delay the error. `AuthenticationError` propagates and the caller decides.

### Structured error hierarchy

```
DomainError
├── AuthenticationError      carries: carrierId
├── CarrierAPIError          carries: carrierId, httpStatus, responseBody
├── ValidationError          carries: fieldErrors (path → messages map)
├── TimeoutError             carries: carrierId, timeoutMs
└── MalformedResponseError   carries: carrierId
```

A generic `Error("something went wrong")` forces callers to parse message strings. Named types with typed fields let callers make decisions programmatically — retry on timeout, surface validation errors to end users, page on-call for 5xx, etc.

---

## What I Would Add With More Time

**Retry with exponential backoff** — A 500 currently throws immediately. Carrier APIs have transient failures. Wrapping `UPSClient.getRates` with 2–3 retries and backoff with jitter would make the service meaningfully more resilient without changing any caller code.

**Structured logging** — `console.log` in the CLI is fine for a demo. Production needs log levels, correlation IDs per request, and structured JSON output. `pino` is the obvious fit here.

**FedEx carrier** — The architecture is ready. `FedExCarrier implements Carrier`, wired into the CLI factory switch, is entirely self-contained. Zero changes to UPS code or `RateService`.

**Label purchase and tracking** — Two additional interfaces: `LabelCarrier` and `TrackingCarrier`. `UPSCarrier` could implement all three. `LabelService` and `TrackingService` would depend only on their respective interfaces, same pattern as `RateService`.

**Multi-carrier aggregation** — A `MultiCarrierService` that fans out `getRates` calls to multiple `Carrier` instances in parallel and merges the results. The interface design makes this a clean composition, not a rewrite.

**Distributed token cache** — The current in-memory cache works correctly for a single process. Across multiple instances each one fetches its own token. A shared store (Redis with a TTL slightly shorter than token expiry) would fix that without changing the `UPSAuth` interface.

**Sandbox integration tests** — The current suite stubs the HTTP layer. A separate test suite, not run in CI by default, that actually hits `wwwcie.ups.com` would catch UPS API contract changes before they reach production.

**OpenTelemetry tracing** — Distributed tracing is table stakes for any service calling external APIs. Wrapping `UPSClient` with span creation would expose latency and error rates in any OTEL-compatible backend.
