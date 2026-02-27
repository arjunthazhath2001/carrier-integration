/**
 * RateService — high-level business service for rate shopping.
 *
 * Design decisions:
 * - Depends on the Carrier interface, NOT on UPSCarrier directly.
 *   This is the key to the polymorphic architecture:
 *     new RateService(new UPSCarrier(...))   // today
 *     new RateService(new FedExCarrier(...)) // tomorrow — zero changes here
 * - The service layer is where cross-cutting concerns like logging, metrics,
 *   and caching would be added in a production system.
 * - Sorting quotes by price gives callers an immediately useful result
 *   (cheapest first) without requiring each carrier to sort internally.
 */

import type { Carrier } from '../carriers/base/carrier.interface';
import type { RateRequest, RateQuote } from '../domain/rate';

export class RateService {
  constructor(private readonly carrier: Carrier) {}

  /**
   * Fetch and return rate quotes for the given shipment, sorted cheapest first.
   *
   * Delegates entirely to the injected Carrier — this service does not know
   * or care whether it is talking to UPS, FedEx, or a mock.
   *
   * @throws DomainError subclass on auth, network, validation, or API failures.
   */
  async getRates(request: RateRequest): Promise<RateQuote[]> {
    const quotes = await this.carrier.getRates(request);

    // Sort by total charge ascending so the caller gets cheapest-first ordering
    return quotes.slice().sort(
      (a, b) => a.totalCharge.amount - b.totalCharge.amount,
    );
  }
}
