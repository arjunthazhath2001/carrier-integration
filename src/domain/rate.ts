/**
 * Rate domain models.
 *
 * RateRequest  — what callers send in (carrier-agnostic).
 * RateQuote    — what callers receive back (carrier-agnostic).
 *
 * Carrier mappers are responsible for translating between these clean types
 * and the external API shapes.  Nothing here should reference UPS, FedEx, etc.
 */

import { z } from 'zod';
import { AddressSchema } from './address';
import { PackageSchema } from './package';

// ---------------------------------------------------------------------------
// RateRequest schema
// ---------------------------------------------------------------------------

export const RateRequestSchema = z.object({
  shipper: AddressSchema,
  shipFrom: AddressSchema,
  shipTo: AddressSchema,

  /** One or more packages in the shipment */
  packages: z.array(PackageSchema).min(1, 'At least one package is required'),

  /**
   * Optional: if provided, only fetch the rate for this specific service code.
   * If omitted, the carrier returns all available services ("rate shopping").
   *
   * Examples: "03" = UPS Ground, "01" = UPS Next Day Air
   * Kept as a plain string so it works across carriers (FedEx, DHL, etc.)
   */
  serviceCode: z.string().optional(),

  /**
   * Optional customer reference for tracking / reconciliation.
   */
  customerContext: z.string().optional(),
});

// ---------------------------------------------------------------------------
// RateQuote — normalized response returned to callers
// ---------------------------------------------------------------------------

export const MoneySchema = z.object({
  amount: z.number(),
  currency: z.string().length(3, 'Currency must be ISO 4217 (3-char code)'),
});

export const RateQuoteSchema = z.object({
  /**
   * Carrier-specific service code preserved for downstream use
   * (e.g. purchasing a label for a chosen service).
   */
  serviceCode: z.string(),

  /** Human-readable service name (e.g. "UPS Ground", "FedEx Priority Overnight") */
  serviceName: z.string(),

  /** Total cost including all surcharges */
  totalCharge: MoneySchema,

  /** Base transportation cost before surcharges */
  transportationCharge: MoneySchema,

  /** Additional charges (fuel surcharge, residential, etc.) if itemized */
  serviceOptionsCharge: MoneySchema.optional(),

  /** Estimated transit time in business days (null if carrier doesn't provide it) */
  estimatedBusinessDays: z.number().int().nonnegative().nullable(),

  /** Carrier name — useful when aggregating quotes from multiple carriers */
  carrier: z.string(),

  /**
   * Billing weight may differ from actual weight when dimensional weight
   * pricing applies.
   */
  billingWeight: z
    .object({
      value: z.number(),
      unit: z.string(),
    })
    .optional(),
});

// ---------------------------------------------------------------------------
// TypeScript types
// ---------------------------------------------------------------------------

export type RateRequest = z.infer<typeof RateRequestSchema>;
export type RateQuote = z.infer<typeof RateQuoteSchema>;
export type Money = z.infer<typeof MoneySchema>;
