/**
 * Carrier interface — the polymorphic contract all carriers must fulfil.
 *
 * Design decisions:
 * - A single interface that abstracts all carriers means RateService (and any
 *   future service) never has a hard dependency on UPS, FedEx, or any other
 *   specific implementation.
 * - Adding FedEx later means: implement this interface, wire it up in the CLI
 *   or DI container — zero changes to existing UPS code or services.
 * - We intentionally keep the interface minimal: only what the service layer
 *   needs.  Carrier-specific methods (e.g. label purchase, tracking) will be
 *   added as separate interfaces (LabelCarrier, TrackingCarrier) following
 *   the Interface Segregation Principle.
 */

import type { RateRequest, RateQuote } from '../../domain/rate';

export interface Carrier {
  /**
   * Unique identifier for this carrier implementation.
   * Used in error messages and logging.
   * Example: "ups", "fedex", "dhl"
   */
  readonly carrierId: string;

  /**
   * Fetch available rate quotes for the given shipment.
   *
   * @param request  Carrier-agnostic shipment details.
   * @returns        Normalized rate quotes — one per available service.
   * @throws         DomainError subclass on any failure (auth, API, timeout…)
   */
  getRates(request: RateRequest): Promise<RateQuote[]>;
}
