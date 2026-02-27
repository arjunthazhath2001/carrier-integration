/**
 * Internal Address domain model.
 *
 * This is the canonical representation used across the entire system.
 * It is deliberately decoupled from any carrier-specific types (UPS, FedEx, etc.)
 * so that carrier implementations can be swapped without touching domain code.
 */

import { z } from 'zod';

// ---------------------------------------------------------------------------
// Zod Schema — validates runtime input before it reaches carrier code
// ---------------------------------------------------------------------------

export const AddressSchema = z.object({
  /**
   * Street lines. Most carriers support 2–3 lines.
   * We normalize to an array so mappers can handle carrier limits gracefully.
   */
  addressLines: z
    .array(z.string().min(1))
    .min(1, 'At least one address line is required')
    .max(3, 'Maximum 3 address lines allowed'),

  city: z.string().min(1, 'City is required'),

  /**
   * State or province code (e.g. "CA", "NY").
   * Required for domestic US shipments; optional for some international routes.
   */
  stateProvinceCode: z.string().optional(),

  /** ZIP / postal code */
  postalCode: z.string().min(1, 'Postal code is required'),

  /** ISO 3166-1 alpha-2 country code (e.g. "US", "CA", "GB") */
  countryCode: z.string().length(2, 'Country code must be 2 characters (ISO 3166-1 alpha-2)'),

  /** Optional human-readable name for the location (business name, recipient, etc.) */
  name: z.string().optional(),
});

// ---------------------------------------------------------------------------
// TypeScript type derived from the schema — single source of truth
// ---------------------------------------------------------------------------

export type Address = z.infer<typeof AddressSchema>;
