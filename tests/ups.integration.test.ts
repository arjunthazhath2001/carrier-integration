/**
 * UPS Carrier Integration Tests
 *
 * These tests exercise the full stack from UPSCarrier down to the HTTP layer
 * WITHOUT hitting a real API.  The HttpClient is stubbed via dependency injection.
 *
 * Test scenarios:
 *  1. Successful rate response → correct RateQuote[] mapping
 *  2. Token is cached and reused between calls
 *  3. 401 mid-flight → token invalidated, refreshed, retried once → success
 *  4. Persistent 401 after refresh → AuthenticationError thrown
 *  5. HTTP 500 → CarrierAPIError thrown with status code
 *  6. Malformed / non-JSON response → MalformedResponseError thrown
 *  7. Network timeout → TimeoutError thrown
 *  8. Invalid RateRequest schema → ValidationError thrown (no HTTP calls made)
 *  9. Empty RatedShipment array → returns []
 * 10. Correct UPS request payload structure built from domain model
 */

import { describe, it, expect, vi, type Mock } from 'vitest';
import { UPSAuth } from '../src/carriers/ups/ups.auth';
import { UPSClient } from '../src/carriers/ups/ups.client';
import { UPSMapper } from '../src/carriers/ups/ups.mapper';
import { UPSCarrier } from '../src/carriers/ups/ups.carrier';
import { RateService } from '../src/services/rate.service';
import type { HttpClient, HttpRequestConfig, HttpResponse } from '../src/http/http-client';
import type { RateRequest } from '../src/domain/rate';
import {
  AuthenticationError,
  CarrierAPIError,
  MalformedResponseError,
  TimeoutError,
  ValidationError,
} from '../src/domain/errors';
import type { UPSRateAPIRequest, UPSRateAPIResponse, UPSTokenResponse } from '../src/carriers/ups/ups.types';

// ---------------------------------------------------------------------------
// Fixtures — realistic UPS API payloads
// ---------------------------------------------------------------------------

const TOKEN_RESPONSE: UPSTokenResponse = {
  access_token: 'test-bearer-token-abc123',
  token_type: 'Bearer',
  expires_in: '3600',
  issued_at: String(Date.now()),
  client_id: 'test-client-id',
  scope: 'read',
  status: 'approved',
};

const RATE_RESPONSE: UPSRateAPIResponse = {
  RateResponse: {
    Response: {
      ResponseStatus: { Code: '1', Description: 'Success' },
      TransactionReference: { CustomerContext: 'CLI test run' },
    },
    RatedShipment: [
      {
        Service: { Code: '03', Description: '' },
        BillingWeight: {
          UnitOfMeasurement: { Code: 'LBS' },
          Weight: '5.0',
        },
        TransportationCharges: { CurrencyCode: 'USD', MonetaryValue: '12.34' },
        ServiceOptionsCharges: { CurrencyCode: 'USD', MonetaryValue: '0.00' },
        TotalCharges: { CurrencyCode: 'USD', MonetaryValue: '12.34' },
        GuaranteedDelivery: { BusinessDaysInTransit: '3', DeliveryByTime: '' },
      },
      {
        Service: { Code: '02', Description: '' },
        BillingWeight: {
          UnitOfMeasurement: { Code: 'LBS' },
          Weight: '5.0',
        },
        TransportationCharges: { CurrencyCode: 'USD', MonetaryValue: '28.50' },
        ServiceOptionsCharges: { CurrencyCode: 'USD', MonetaryValue: '0.00' },
        TotalCharges: { CurrencyCode: 'USD', MonetaryValue: '28.50' },
        GuaranteedDelivery: { BusinessDaysInTransit: '2', DeliveryByTime: '' },
      },
      {
        Service: { Code: '01', Description: '' },
        BillingWeight: {
          UnitOfMeasurement: { Code: 'LBS' },
          Weight: '5.0',
        },
        TransportationCharges: { CurrencyCode: 'USD', MonetaryValue: '45.20' },
        ServiceOptionsCharges: { CurrencyCode: 'USD', MonetaryValue: '2.00' },
        TotalCharges: { CurrencyCode: 'USD', MonetaryValue: '47.20' },
        GuaranteedDelivery: { BusinessDaysInTransit: '1', DeliveryByTime: '10:30 A.M.' },
      },
    ],
  },
};

const VALID_RATE_REQUEST: RateRequest = {
  shipper: {
    name: 'Acme Corp',
    addressLines: ['1 Main St'],
    city: 'Atlanta',
    stateProvinceCode: 'GA',
    postalCode: '30301',
    countryCode: 'US',
  },
  shipFrom: {
    name: 'Acme Warehouse',
    addressLines: ['1 Main St'],
    city: 'Atlanta',
    stateProvinceCode: 'GA',
    postalCode: '30301',
    countryCode: 'US',
  },
  shipTo: {
    name: 'Customer',
    addressLines: ['200 Broadway'],
    city: 'New York',
    stateProvinceCode: 'NY',
    postalCode: '10038',
    countryCode: 'US',
  },
  packages: [
    {
      weight: { value: 5, unit: 'LBS' },
      dimensions: { length: 12, width: 10, height: 8, unit: 'IN' },
    },
  ],
  customerContext: 'CLI test run',
};

// ---------------------------------------------------------------------------
// Stub HttpClient factory
// ---------------------------------------------------------------------------

/**
 * Creates a stub HttpClient whose request() method is a vi.fn().
 * Tests configure the mock's return value for each scenario.
 */
type RequestMock = Mock<(config: HttpRequestConfig) => Promise<HttpResponse>>;

function createStubHttpClient(): { httpClient: HttpClient; requestMock: RequestMock } {
  const requestMock = vi.fn<(config: HttpRequestConfig) => Promise<HttpResponse>>();
  const httpClient: HttpClient = { request: requestMock };
  return { httpClient, requestMock };
}

/**
 * Shorthand to make the mock return a successful token then a successful rate.
 */
function mockSuccessSequence(requestMock: RequestMock): void {
  requestMock
    .mockResolvedValueOnce({ status: 200, data: TOKEN_RESPONSE, headers: {} })
    .mockResolvedValueOnce({ status: 200, data: RATE_RESPONSE, headers: {} });
}

// ---------------------------------------------------------------------------
// Factory for the full carrier stack under test
// ---------------------------------------------------------------------------

function buildStack(httpClient: HttpClient): {
  auth: UPSAuth;
  client: UPSClient;
  mapper: UPSMapper;
  carrier: UPSCarrier;
  service: RateService;
} {
  const auth = new UPSAuth(
    {
      clientId: 'test-client-id',
      clientSecret: 'test-client-secret',
      baseUrl: 'https://wwwcie.ups.com',
    },
    httpClient,
  );
  const client = new UPSClient(
    { baseUrl: 'https://wwwcie.ups.com', timeoutMs: 5_000 },
    httpClient,
  );
  const mapper = new UPSMapper();
  const carrier = new UPSCarrier(auth, client, mapper);
  const service = new RateService(carrier);

  return { auth, client, mapper, carrier, service };
}

// ===========================================================================
// Test suites
// ===========================================================================

describe('UPS Carrier — successful rate shopping', () => {
  it('returns normalized RateQuote[] sorted cheapest first', async () => {
    const { httpClient, requestMock } = createStubHttpClient();
    mockSuccessSequence(requestMock);
    const { service } = buildStack(httpClient);

    const quotes = await service.getRates(VALID_RATE_REQUEST);

    expect(quotes).toHaveLength(3);

    // Service sorts by totalCharge ascending
    expect(quotes[0].serviceCode).toBe('03'); // $12.34
    expect(quotes[1].serviceCode).toBe('02'); // $28.50
    expect(quotes[2].serviceCode).toBe('01'); // $47.20
  });

  it('maps service codes to human-readable names', async () => {
    const { httpClient, requestMock } = createStubHttpClient();
    mockSuccessSequence(requestMock);
    const { service } = buildStack(httpClient);

    const quotes = await service.getRates(VALID_RATE_REQUEST);

    const byCode = Object.fromEntries(quotes.map((q) => [q.serviceCode, q]));
    expect(byCode['03'].serviceName).toBe('UPS Ground');
    expect(byCode['02'].serviceName).toBe('UPS 2nd Day Air');
    expect(byCode['01'].serviceName).toBe('UPS Next Day Air');
  });

  it('maps charges correctly', async () => {
    const { httpClient, requestMock } = createStubHttpClient();
    mockSuccessSequence(requestMock);
    const { service } = buildStack(httpClient);

    const quotes = await service.getRates(VALID_RATE_REQUEST);
    const ground = quotes.find((q) => q.serviceCode === '03')!;

    expect(ground.totalCharge.amount).toBe(12.34);
    expect(ground.totalCharge.currency).toBe('USD');
    expect(ground.transportationCharge.amount).toBe(12.34);
    expect(ground.carrier).toBe('ups');
  });

  it('maps transit days correctly', async () => {
    const { httpClient, requestMock } = createStubHttpClient();
    mockSuccessSequence(requestMock);
    const { service } = buildStack(httpClient);

    const quotes = await service.getRates(VALID_RATE_REQUEST);
    const byCode = Object.fromEntries(quotes.map((q) => [q.serviceCode, q]));

    expect(byCode['03'].estimatedBusinessDays).toBe(3);
    expect(byCode['02'].estimatedBusinessDays).toBe(2);
    expect(byCode['01'].estimatedBusinessDays).toBe(1);
  });

  it('maps billing weight', async () => {
    const { httpClient, requestMock } = createStubHttpClient();
    mockSuccessSequence(requestMock);
    const { service } = buildStack(httpClient);

    const quotes = await service.getRates(VALID_RATE_REQUEST);
    expect(quotes[0].billingWeight).toEqual({ value: 5.0, unit: 'LBS' });
  });

  it('returns [] when RatedShipment array is empty', async () => {
    const emptyResponse: UPSRateAPIResponse = {
      RateResponse: {
        Response: { ResponseStatus: { Code: '1', Description: 'Success' } },
        RatedShipment: [],
      },
    };
    const { httpClient, requestMock } = createStubHttpClient();
    requestMock
      .mockResolvedValueOnce({ status: 200, data: TOKEN_RESPONSE, headers: {} })
      .mockResolvedValueOnce({ status: 200, data: emptyResponse, headers: {} });
    const { service } = buildStack(httpClient);

    const quotes = await service.getRates(VALID_RATE_REQUEST);
    expect(quotes).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// UPS request payload construction
// ---------------------------------------------------------------------------

describe('UPS Carrier — request payload structure', () => {
  it('sends RequestOption=Shoptimeintransit when no serviceCode specified', async () => {
    const { httpClient, requestMock } = createStubHttpClient();
    mockSuccessSequence(requestMock);
    const { service } = buildStack(httpClient);

    await service.getRates(VALID_RATE_REQUEST);

    // Second call is the rate request (first is token)
    const rateCallArgs = requestMock.mock.calls[1][0];
    const body = rateCallArgs.data as UPSRateAPIRequest;

    expect(body.RateRequest.Request.RequestOption).toBe('Shoptimeintransit');
  });

  it('sends RequestOption=Rate and Service.Code when serviceCode is specified', async () => {
    const { httpClient, requestMock } = createStubHttpClient();
    requestMock
      .mockResolvedValueOnce({ status: 200, data: TOKEN_RESPONSE, headers: {} })
      .mockResolvedValueOnce({
        status: 200,
        data: {
          RateResponse: {
            Response: { ResponseStatus: { Code: '1', Description: 'Success' } },
            RatedShipment: [RATE_RESPONSE.RateResponse.RatedShipment[0]],
          },
        } satisfies UPSRateAPIResponse,
        headers: {},
      });
    const { service } = buildStack(httpClient);

    await service.getRates({ ...VALID_RATE_REQUEST, serviceCode: '03' });

    const rateCallArgs = requestMock.mock.calls[1][0];
    const body = rateCallArgs.data as UPSRateAPIRequest;

    expect(body.RateRequest.Request.RequestOption).toBe('Rate');
    expect(body.RateRequest.Shipment.Service?.Code).toBe('03');
  });

  it('maps shipper address fields correctly', async () => {
    const { httpClient, requestMock } = createStubHttpClient();
    mockSuccessSequence(requestMock);
    const { service } = buildStack(httpClient);

    await service.getRates(VALID_RATE_REQUEST);

    const rateCallArgs = requestMock.mock.calls[1][0];
    const body = rateCallArgs.data as UPSRateAPIRequest;
    const shipper = body.RateRequest.Shipment.Shipper;

    expect(shipper.Name).toBe('Acme Corp');
    expect(shipper.Address.City).toBe('Atlanta');
    expect(shipper.Address.StateProvinceCode).toBe('GA');
    expect(shipper.Address.PostalCode).toBe('30301');
    expect(shipper.Address.CountryCode).toBe('US');
    expect(shipper.Address.AddressLine).toEqual(['1 Main St']);
  });

  it('maps package weight and dimensions', async () => {
    const { httpClient, requestMock } = createStubHttpClient();
    mockSuccessSequence(requestMock);
    const { service } = buildStack(httpClient);

    await service.getRates(VALID_RATE_REQUEST);

    const rateCallArgs = requestMock.mock.calls[1][0];
    const body = rateCallArgs.data as UPSRateAPIRequest;
    const pkg = body.RateRequest.Shipment.Package[0];

    expect(pkg.PackageWeight.Weight).toBe('5');
    expect(pkg.PackageWeight.UnitOfMeasurement.Code).toBe('LBS');
    expect(pkg.Dimensions?.Length).toBe('12');
    expect(pkg.Dimensions?.Width).toBe('10');
    expect(pkg.Dimensions?.Height).toBe('8');
    expect(pkg.Dimensions?.UnitOfMeasurement.Code).toBe('IN');
  });

  it('uses Bearer token in Authorization header', async () => {
    const { httpClient, requestMock } = createStubHttpClient();
    mockSuccessSequence(requestMock);
    const { service } = buildStack(httpClient);

    await service.getRates(VALID_RATE_REQUEST);

    const rateCallArgs = requestMock.mock.calls[1][0];
    expect(rateCallArgs.headers?.Authorization).toBe(
      `Bearer ${TOKEN_RESPONSE.access_token}`,
    );
  });

  it('sends CustomerContext in TransactionReference', async () => {
    const { httpClient, requestMock } = createStubHttpClient();
    mockSuccessSequence(requestMock);
    const { service } = buildStack(httpClient);

    await service.getRates(VALID_RATE_REQUEST);

    const rateCallArgs = requestMock.mock.calls[1][0];
    const body = rateCallArgs.data as UPSRateAPIRequest;
    expect(
      body.RateRequest.Request.TransactionReference?.CustomerContext,
    ).toBe('CLI test run');
  });
});

// ---------------------------------------------------------------------------
// Token caching
// ---------------------------------------------------------------------------

describe('UPS Auth — token caching', () => {
  it('only fetches one token for multiple sequential requests', async () => {
    const { httpClient, requestMock } = createStubHttpClient();
    // Token fetched once, then two rate calls
    requestMock
      .mockResolvedValueOnce({ status: 200, data: TOKEN_RESPONSE, headers: {} })
      .mockResolvedValue({ status: 200, data: RATE_RESPONSE, headers: {} });
    const { service } = buildStack(httpClient);

    await service.getRates(VALID_RATE_REQUEST);
    await service.getRates(VALID_RATE_REQUEST);

    // Total calls: 1 token + 2 rate = 3
    expect(requestMock).toHaveBeenCalledTimes(3);

    // First call must be the token endpoint
    expect(requestMock.mock.calls[0][0].url).toContain('/oauth/token');
    // Subsequent calls go to the rating endpoint
    expect(requestMock.mock.calls[1][0].url).toContain('/rating/');
    expect(requestMock.mock.calls[2][0].url).toContain('/rating/');
  });

  it('uses Basic auth for the token request', async () => {
    const { httpClient, requestMock } = createStubHttpClient();
    mockSuccessSequence(requestMock);
    const { service } = buildStack(httpClient);

    await service.getRates(VALID_RATE_REQUEST);

    const tokenCall = requestMock.mock.calls[0][0];
    // Should be Basic base64(clientId:clientSecret)
    const expected = `Basic ${Buffer.from('test-client-id:test-client-secret').toString('base64')}`;
    expect(tokenCall.headers?.Authorization).toBe(expected);
  });

  it('refreshes token after manual invalidation', async () => {
    const { httpClient, requestMock } = createStubHttpClient();
    requestMock
      .mockResolvedValueOnce({ status: 200, data: TOKEN_RESPONSE, headers: {} }) // first token
      .mockResolvedValueOnce({ status: 200, data: RATE_RESPONSE, headers: {} }) // first rate
      .mockResolvedValueOnce({ status: 200, data: TOKEN_RESPONSE, headers: {} }) // second token (refresh)
      .mockResolvedValue({ status: 200, data: RATE_RESPONSE, headers: {} });    // second rate
    const { auth, service } = buildStack(httpClient);

    await service.getRates(VALID_RATE_REQUEST);
    auth.invalidateToken(); // force refresh
    await service.getRates(VALID_RATE_REQUEST);

    // 1 token + 1 rate + 1 token (refresh) + 1 rate = 4
    expect(requestMock).toHaveBeenCalledTimes(4);
    expect(requestMock.mock.calls[2][0].url).toContain('/oauth/token');
  });
});

// ---------------------------------------------------------------------------
// 401 mid-flight token refresh
// ---------------------------------------------------------------------------

describe('UPS Carrier — 401 token refresh and retry', () => {
  it('retries once on 401 and succeeds after token refresh', async () => {
    const { httpClient, requestMock } = createStubHttpClient();

    // Simulate a token that appears valid but is rejected mid-flight
    const axiosLike401 = Object.assign(
      new Error('Request failed with status code 401'),
      {
        isAxiosError: true,
        code: undefined,
        response: { status: 401, data: { message: 'Unauthorized' } },
      },
    );

    requestMock
      .mockResolvedValueOnce({ status: 200, data: TOKEN_RESPONSE, headers: {} }) // initial token
      .mockRejectedValueOnce(axiosLike401)                                        // first rate call → 401
      .mockResolvedValueOnce({ status: 200, data: TOKEN_RESPONSE, headers: {} }) // refreshed token
      .mockResolvedValueOnce({ status: 200, data: RATE_RESPONSE, headers: {} }); // second rate call → success
    const { service } = buildStack(httpClient);

    const quotes = await service.getRates(VALID_RATE_REQUEST);

    expect(quotes.length).toBeGreaterThan(0);
    // Total: initial token + first rate (401) + refresh token + second rate
    expect(requestMock).toHaveBeenCalledTimes(4);
  });

  it('throws AuthenticationError when both token attempts fail with 401', async () => {
    const { httpClient, requestMock } = createStubHttpClient();

    const make401 = () =>
      Object.assign(new Error('401'), {
        isAxiosError: true,
        code: undefined,
        response: { status: 401, data: {} },
      });

    requestMock
      .mockResolvedValueOnce({ status: 200, data: TOKEN_RESPONSE, headers: {} }) // initial token
      .mockRejectedValueOnce(make401())                                           // first rate → 401
      .mockResolvedValueOnce({ status: 200, data: TOKEN_RESPONSE, headers: {} }) // refreshed token
      .mockRejectedValueOnce(make401());                                          // second rate → 401 again
    const { service } = buildStack(httpClient);

    await expect(service.getRates(VALID_RATE_REQUEST)).rejects.toBeInstanceOf(
      AuthenticationError,
    );
  });
});

// ---------------------------------------------------------------------------
// HTTP 500
// ---------------------------------------------------------------------------

describe('UPS Carrier — server errors', () => {
  it('throws CarrierAPIError with status code on HTTP 500', async () => {
    const { httpClient, requestMock } = createStubHttpClient();

    const axios500 = Object.assign(new Error('500 Internal Server Error'), {
      isAxiosError: true,
      code: undefined,
      response: { status: 500, data: { message: 'Internal Server Error' } },
    });

    requestMock
      .mockResolvedValueOnce({ status: 200, data: TOKEN_RESPONSE, headers: {} })
      .mockRejectedValueOnce(axios500);
    const { service } = buildStack(httpClient);

    const err = await service.getRates(VALID_RATE_REQUEST).catch((e) => e);

    expect(err).toBeInstanceOf(CarrierAPIError);
    expect((err as CarrierAPIError).httpStatus).toBe(500);
    expect((err as CarrierAPIError).carrierId).toBe('ups');
  });
});

// ---------------------------------------------------------------------------
// Malformed response
// ---------------------------------------------------------------------------

describe('UPS Carrier — malformed response', () => {
  it('throws MalformedResponseError when response body is missing RateResponse', async () => {
    const { httpClient, requestMock } = createStubHttpClient();

    requestMock
      .mockResolvedValueOnce({ status: 200, data: TOKEN_RESPONSE, headers: {} })
      .mockResolvedValueOnce({ status: 200, data: { unexpected: true }, headers: {} });
    const { service } = buildStack(httpClient);

    await expect(service.getRates(VALID_RATE_REQUEST)).rejects.toBeInstanceOf(
      MalformedResponseError,
    );
  });

  it('throws MalformedResponseError when response is a plain string', async () => {
    const { httpClient, requestMock } = createStubHttpClient();

    requestMock
      .mockResolvedValueOnce({ status: 200, data: TOKEN_RESPONSE, headers: {} })
      .mockResolvedValueOnce({ status: 200, data: 'not json at all', headers: {} });
    const { service } = buildStack(httpClient);

    await expect(service.getRates(VALID_RATE_REQUEST)).rejects.toBeInstanceOf(
      MalformedResponseError,
    );
  });
});

// ---------------------------------------------------------------------------
// Timeout
// ---------------------------------------------------------------------------

describe('UPS Carrier — timeout', () => {
  it('throws TimeoutError on ECONNABORTED', async () => {
    const { httpClient, requestMock } = createStubHttpClient();

    const timeoutErr = Object.assign(new Error('timeout of 5000ms exceeded'), {
      isAxiosError: true,
      code: 'ECONNABORTED',
      response: undefined,
    });

    requestMock
      .mockResolvedValueOnce({ status: 200, data: TOKEN_RESPONSE, headers: {} })
      .mockRejectedValueOnce(timeoutErr);
    const { service } = buildStack(httpClient);

    const err = await service.getRates(VALID_RATE_REQUEST).catch((e) => e);

    expect(err).toBeInstanceOf(TimeoutError);
    expect((err as TimeoutError).carrierId).toBe('ups');
  });
});

// ---------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------

describe('UPS Carrier — input validation', () => {
  it('throws ValidationError for missing shipper postal code without any HTTP calls', async () => {
    const { httpClient, requestMock } = createStubHttpClient();
    const { service } = buildStack(httpClient);

    const badRequest = {
      ...VALID_RATE_REQUEST,
      shipper: {
        ...VALID_RATE_REQUEST.shipper,
        postalCode: '', // invalid: empty
      },
    } as RateRequest;

    const err = await service.getRates(badRequest).catch((e) => e);

    expect(err).toBeInstanceOf(ValidationError);
    expect(requestMock).not.toHaveBeenCalled(); // no HTTP calls made
  });

  it('throws ValidationError for empty packages array', async () => {
    const { httpClient, requestMock } = createStubHttpClient();
    const { service } = buildStack(httpClient);

    const badRequest = { ...VALID_RATE_REQUEST, packages: [] } as RateRequest;

    const err = await service.getRates(badRequest).catch((e) => e);

    expect(err).toBeInstanceOf(ValidationError);
    expect(requestMock).not.toHaveBeenCalled();
  });

  it('throws ValidationError for invalid country code length', async () => {
    const { httpClient, requestMock } = createStubHttpClient();
    const { service } = buildStack(httpClient);

    const badRequest = {
      ...VALID_RATE_REQUEST,
      shipTo: { ...VALID_RATE_REQUEST.shipTo, countryCode: 'USA' }, // must be 2 chars
    } as RateRequest;

    const err = await service.getRates(badRequest).catch((e) => e);

    expect(err).toBeInstanceOf(ValidationError);
    expect(requestMock).not.toHaveBeenCalled();
  });

  it('ValidationError carries field-level detail', async () => {
    const { httpClient } = createStubHttpClient();
    const { service } = buildStack(httpClient);

    const badRequest = {
      ...VALID_RATE_REQUEST,
      shipper: { ...VALID_RATE_REQUEST.shipper, postalCode: '' },
    } as RateRequest;

    const err = await service.getRates(badRequest).catch((e) => e);

    expect(err).toBeInstanceOf(ValidationError);
    const validationErr = err as ValidationError;
    // Should have at least one field error for the postalCode path
    const hasPostalError = Object.keys(validationErr.fieldErrors).some(
      (key) => key.includes('postal'),
    );
    expect(hasPostalError).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// UPSMapper unit tests (isolated — no HTTP)
// ---------------------------------------------------------------------------

describe('UPSMapper — unit tests', () => {
  const mapper = new UPSMapper();

  it('omits Dimensions when package has no dimensions', () => {
    const request: RateRequest = {
      ...VALID_RATE_REQUEST,
      packages: [{ weight: { value: 3, unit: 'LBS' } }],
    };
    const upsRequest = mapper.toUPSRateRequest(request);
    expect(upsRequest.RateRequest.Shipment.Package[0].Dimensions).toBeUndefined();
  });

  it('maps multiple packages', () => {
    const request: RateRequest = {
      ...VALID_RATE_REQUEST,
      packages: [
        { weight: { value: 2, unit: 'LBS' } },
        { weight: { value: 4, unit: 'KGS' } },
      ],
    };
    const upsRequest = mapper.toUPSRateRequest(request);
    expect(upsRequest.RateRequest.Shipment.Package).toHaveLength(2);
    expect(upsRequest.RateRequest.Shipment.Package[1].PackageWeight.UnitOfMeasurement.Code).toBe('KGS');
  });

  it('returns null estimatedBusinessDays when GuaranteedDelivery is absent', () => {
    const response: UPSRateAPIResponse = {
      RateResponse: {
        Response: { ResponseStatus: { Code: '1', Description: 'Success' } },
        RatedShipment: [
          {
            Service: { Code: '03' },
            TransportationCharges: { CurrencyCode: 'USD', MonetaryValue: '10.00' },
            TotalCharges: { CurrencyCode: 'USD', MonetaryValue: '10.00' },
            // GuaranteedDelivery intentionally omitted
          },
        ],
      },
    };
    const quotes = mapper.toRateQuotes(response);
    expect(quotes[0].estimatedBusinessDays).toBeNull();
  });

  it('falls back to generic service name for unknown service codes', () => {
    const response: UPSRateAPIResponse = {
      RateResponse: {
        Response: { ResponseStatus: { Code: '1', Description: 'Success' } },
        RatedShipment: [
          {
            Service: { Code: '99' },
            TransportationCharges: { CurrencyCode: 'USD', MonetaryValue: '5.00' },
            TotalCharges: { CurrencyCode: 'USD', MonetaryValue: '5.00' },
          },
        ],
      },
    };
    const quotes = mapper.toRateQuotes(response);
    expect(quotes[0].serviceName).toBe('UPS Service 99');
  });
});
