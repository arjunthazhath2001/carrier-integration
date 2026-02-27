/**
 * UPS data mapper.
 *
 * Responsibilities:
 * - Convert internal RateRequest → UPS RateRequest API payload.
 * - Convert UPS RateResponse → internal RateQuote[].
 *
 * Design decisions:
 * - ALL transformation logic lives here and nowhere else.
 *   ups.carrier.ts should call mapper methods — it must not perform any
 *   field-level mapping itself.
 * - This isolation means a UPS API contract change only touches this file.
 * - We use explicit service code → name lookup rather than relying on the
 *   UPS response Description field (which can be empty in some configurations).
 */

import type { RateRequest, RateQuote } from '../../domain/rate';
import type {
  UPSAddress,
  UPSPackage,
  UPSParty,
  UPSRateAPIRequest,
  UPSRateAPIResponse,
  UPSRatedShipment,
} from './ups.types';

// ---------------------------------------------------------------------------
// UPS service code → human-readable name
// Based on UPS service codes documented at developer.ups.com
// ---------------------------------------------------------------------------

const UPS_SERVICE_NAMES: Record<string, string> = {
  '01': 'UPS Next Day Air',
  '02': 'UPS 2nd Day Air',
  '03': 'UPS Ground',
  '07': 'UPS Worldwide Express',
  '08': 'UPS Worldwide Expedited',
  '11': 'UPS Standard',
  '12': 'UPS 3 Day Select',
  '13': 'UPS Next Day Air Saver',
  '14': 'UPS Next Day Air Early',
  '54': 'UPS Worldwide Express Plus',
  '59': 'UPS 2nd Day Air A.M.',
  '65': 'UPS Saver',
  '82': 'UPS Today Standard',
  '83': 'UPS Today Dedicated Courier',
  '84': 'UPS Today Intercity',
  '85': 'UPS Today Express',
  '86': 'UPS Today Express Saver',
  '96': 'UPS Worldwide Express Freight',
};

// UPS packaging type code for "Customer Packaging" (standard parcel)
const PACKAGING_TYPE_CODE = '02';

export class UPSMapper {
  /**
   * Build a UPS Rate API request payload from the internal domain model.
   *
   * If `request.serviceCode` is provided, we fetch only that service's rate.
   * If omitted, we use RequestOption "Shoptimeintransit" to retrieve all
   * available services with transit time data.
   */
  toUPSRateRequest(request: RateRequest): UPSRateAPIRequest {
    const packages: UPSPackage[] = request.packages.map((pkg) => {
      const upsPkg: UPSPackage = {
        PackagingType: {
          Code: PACKAGING_TYPE_CODE,
          Description: 'Package',
        },
        PackageWeight: {
          UnitOfMeasurement: { Code: pkg.weight.unit },
          Weight: pkg.weight.value.toString(),
        },
      };

      if (pkg.dimensions) {
        upsPkg.Dimensions = {
          UnitOfMeasurement: { Code: pkg.dimensions.unit },
          Length: pkg.dimensions.length.toString(),
          Width: pkg.dimensions.width.toString(),
          Height: pkg.dimensions.height.toString(),
        };
      }

      return upsPkg;
    });

    const isRateShopping = !request.serviceCode;

    return {
      RateRequest: {
        Request: {
          RequestOption: isRateShopping ? 'Shoptimeintransit' : 'Rate',
          ...(request.customerContext && {
            TransactionReference: { CustomerContext: request.customerContext },
          }),
        },
        Shipment: {
          Shipper: this.toUPSParty(request.shipper, true),
          ShipTo: this.toUPSParty(request.shipTo),
          ShipFrom: this.toUPSParty(request.shipFrom),
          Package: packages,
          ...(request.serviceCode && {
            Service: { Code: request.serviceCode },
          }),
        },
      },
    };
  }

  /**
   * Convert a raw UPS Rate API response into an array of normalized RateQuotes.
   *
   * Returns an empty array if the response contains no rated shipments
   * (rather than throwing — no rates available is a valid business outcome).
   */
  toRateQuotes(response: UPSRateAPIResponse): RateQuote[] {
    const ratedShipments = response.RateResponse?.RatedShipment;
    if (!Array.isArray(ratedShipments)) return [];

    return ratedShipments.map((shipment) => this.toRateQuote(shipment));
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private toUPSParty(address: RateRequest['shipper'], isShipper = false): UPSParty {
    const upsAddress: UPSAddress = {
      AddressLine: address.addressLines,
      City: address.city,
      PostalCode: address.postalCode,
      CountryCode: address.countryCode,
      ...(address.stateProvinceCode && {
        StateProvinceCode: address.stateProvinceCode,
      }),
    };

    return {
      Name: address.name ?? 'Shipper',
      Address: upsAddress,
      // ShipperNumber is only relevant for the Shipper party;
      // for now we leave it empty (required for negotiated rates)
      ...(isShipper && { ShipperNumber: '' }),
    };
  }

  private toRateQuote(shipment: UPSRatedShipment): RateQuote {
    const serviceCode = shipment.Service?.Code ?? 'UNKNOWN';
    const serviceName =
      UPS_SERVICE_NAMES[serviceCode] ??
      shipment.Service?.Description ??
      `UPS Service ${serviceCode}`;

    const totalAmount = parseFloat(shipment.TotalCharges.MonetaryValue);
    const transportAmount = parseFloat(shipment.TransportationCharges.MonetaryValue);
    const currency = shipment.TotalCharges.CurrencyCode;

    const transitDays = shipment.GuaranteedDelivery?.BusinessDaysInTransit;
    const estimatedBusinessDays =
      transitDays != null && transitDays !== ''
        ? parseInt(transitDays, 10)
        : null;

    const quote: RateQuote = {
      serviceCode,
      serviceName,
      carrier: 'ups',
      totalCharge: { amount: totalAmount, currency },
      transportationCharge: { amount: transportAmount, currency },
      estimatedBusinessDays:
        estimatedBusinessDays !== null && !isNaN(estimatedBusinessDays)
          ? estimatedBusinessDays
          : null,
    };

    if (shipment.ServiceOptionsCharges) {
      quote.serviceOptionsCharge = {
        amount: parseFloat(shipment.ServiceOptionsCharges.MonetaryValue),
        currency: shipment.ServiceOptionsCharges.CurrencyCode,
      };
    }

    if (shipment.BillingWeight) {
      quote.billingWeight = {
        value: parseFloat(shipment.BillingWeight.Weight),
        unit: shipment.BillingWeight.UnitOfMeasurement.Code,
      };
    }

    return quote;
  }
}
