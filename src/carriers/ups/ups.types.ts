/**
 * Raw UPS API type definitions.
 *
 * These mirror the exact JSON shapes the UPS Rating API sends and receives.
 * They must NOT be imported by domain code — only by ups.client, ups.mapper,
 * and ups.auth.  If the UPS API schema changes, only this file and the mapper
 * need to be updated.
 *
 * Reference: https://developer.ups.com/tag/Rating?loc=en_US
 */

// ---------------------------------------------------------------------------
// OAuth token response
// ---------------------------------------------------------------------------

export interface UPSTokenResponse {
  access_token: string;
  token_type: string;
  /** Seconds until expiry */
  expires_in: string;
  issued_at: string;
  /** Client ID echoed back */
  client_id: string;
  scope: string;
  status: string;
}

// ---------------------------------------------------------------------------
// Rating request types
// ---------------------------------------------------------------------------

export interface UPSAddress {
  AddressLine: string[];
  City: string;
  StateProvinceCode?: string;
  PostalCode: string;
  CountryCode: string;
}

export interface UPSParty {
  Name: string;
  ShipperNumber?: string; // Required for Shipper only
  Address: UPSAddress;
}

export interface UPSUnitOfMeasurement {
  Code: string;
  Description?: string;
}

export interface UPSDimensions {
  UnitOfMeasurement: UPSUnitOfMeasurement;
  Length: string;
  Width: string;
  Height: string;
}

export interface UPSPackageWeight {
  UnitOfMeasurement: UPSUnitOfMeasurement;
  Weight: string;
}

export interface UPSPackagingType {
  Code: string;
  Description?: string;
}

export interface UPSPackage {
  PackagingType: UPSPackagingType;
  Dimensions?: UPSDimensions;
  PackageWeight: UPSPackageWeight;
}

export interface UPSService {
  Code: string;
  Description?: string;
}

export interface UPSShipment {
  Shipper: UPSParty;
  ShipTo: UPSParty;
  ShipFrom: UPSParty;
  Service?: UPSService; // Omit for rate shopping (returns all services)
  Package: UPSPackage[];
}

export interface UPSRequestOptions {
  /** "Rate" for a single service; "Shop" or "Shoptimeintransit" for all services */
  RequestOption: 'Rate' | 'Shop' | 'Shoptimeintransit';
  TransactionReference?: {
    CustomerContext?: string;
  };
}

export interface UPSRateAPIRequest {
  RateRequest: {
    Request: UPSRequestOptions;
    Shipment: UPSShipment;
  };
}

// ---------------------------------------------------------------------------
// Rating response types
// ---------------------------------------------------------------------------

export interface UPSMonetaryValue {
  CurrencyCode: string;
  MonetaryValue: string;
}

export interface UPSBillingWeight {
  UnitOfMeasurement: UPSUnitOfMeasurement;
  Weight: string;
}

export interface UPSGuaranteedDelivery {
  BusinessDaysInTransit?: string;
  DeliveryByTime?: string;
}

export interface UPSRatedShipment {
  Service: UPSService;
  BillingWeight?: UPSBillingWeight;
  TransportationCharges: UPSMonetaryValue;
  ServiceOptionsCharges?: UPSMonetaryValue;
  TotalCharges: UPSMonetaryValue;
  GuaranteedDelivery?: UPSGuaranteedDelivery;
  RatedShipmentAlert?: Array<{
    Code: string;
    Description: string;
  }>;
}

export interface UPSResponseStatus {
  Code: string;
  Description: string;
}

export interface UPSRateAPIResponse {
  RateResponse: {
    Response: {
      ResponseStatus: UPSResponseStatus;
      TransactionReference?: {
        CustomerContext?: string;
      };
    };
    RatedShipment: UPSRatedShipment[];
  };
}

// ---------------------------------------------------------------------------
// UPS error response (non-2xx)
// ---------------------------------------------------------------------------

export interface UPSErrorResponse {
  response?: {
    errors?: Array<{
      code: string;
      message: string;
    }>;
  };
}
