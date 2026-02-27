/**
 * Internal Package domain model.
 *
 * Represents a single parcel in a shipment.
 * Units are explicit on the schema — carriers receive the values already in
 * the unit they expect (mappers perform conversions when needed).
 */

import { z } from 'zod';

// ---------------------------------------------------------------------------
// Sub-schemas
// ---------------------------------------------------------------------------

export const WeightSchema = z.object({
  value: z.number().positive('Weight must be positive'),
  /** Unit of measure: pounds or kilograms */
  unit: z.enum(['LBS', 'KGS']),
});

export const DimensionsSchema = z.object({
  length: z.number().positive('Length must be positive'),
  width: z.number().positive('Width must be positive'),
  height: z.number().positive('Height must be positive'),
  /** Unit of measure: inches or centimeters */
  unit: z.enum(['IN', 'CM']),
});

// ---------------------------------------------------------------------------
// Package schema
// ---------------------------------------------------------------------------

export const PackageSchema = z.object({
  weight: WeightSchema,

  /**
   * Dimensions are optional — some carriers allow weight-only packages.
   * When present, all three dimensions must be provided.
   */
  dimensions: DimensionsSchema.optional(),

  /**
   * Declared value for insurance purposes (in USD by default).
   * Carriers use this to compute additional insurance charges.
   */
  declaredValue: z.number().nonnegative().optional(),
});

// ---------------------------------------------------------------------------
// TypeScript types
// ---------------------------------------------------------------------------

export type Weight = z.infer<typeof WeightSchema>;
export type Dimensions = z.infer<typeof DimensionsSchema>;
export type Package = z.infer<typeof PackageSchema>;
