import { z } from "zod";
import { idSchema, instantSchema, localDateSchema } from "./common";
import { INTEGRATION_KEY_PREFIX } from "./integrations";
import { reportQuerySchema, statusCountsSchema } from "./reports";

/**
 * Centres of the same chain run their own installation, with their own invoicing, catalogue and
 * staff. Each one can add the others with a read-only key and see their figures side by side.
 */
export const CHAIN_MAX_CENTRES = 10;
export const CHAIN_TOP_SERVICES = 5;

const count = z.number().int().min(0);
const rate = z.number().min(0).max(1).nullable();

/** The dates of a chain report; each centre reads them in its own timezone. */
export const chainQuerySchema = reportQuerySchema;
export type ChainQuery = z.infer<typeof chainQuerySchema>;

/** What a centre shares with the rest of its chain: totals only, never people. */
export const chainCentreSummarySchema = z.object({
  salon: z.string(),
  timezone: z.string(),
  from: localDateSchema,
  to: localDateSchema,
  appointments: count,
  byStatus: statusCountsSchema,
  /** Known prices of completed services, in euro cents. */
  revenueCents: count,
  /** Collections minus refunds, in euro cents. */
  netCollectedCents: z.number().int(),
  visitingClients: count,
  noShowRate: rate,
  occupancyRate: rate,
  lowStockProducts: count,
  topServices: z
    .array(z.object({ name: z.string(), count, revenueCents: count }))
    .max(CHAIN_TOP_SERVICES),
});
export type ChainCentreSummary = z.infer<typeof chainCentreSummarySchema>;

export const chainCentreInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  url: z.string().trim().min(1).max(300),
  apiKey: z.string().trim().startsWith(INTEGRATION_KEY_PREFIX).max(200),
});
export type ChainCentreInput = z.infer<typeof chainCentreInputSchema>;

export const chainCentreErrorSchema = z.enum(["unreachable", "rejected", "invalid"]);
export type ChainCentreError = z.infer<typeof chainCentreErrorSchema>;

export const chainCentreSchema = z.object({
  id: idSchema,
  name: z.string(),
  url: z.string(),
  keyPrefix: z.string(),
  createdAt: instantSchema,
  lastSeenAt: instantSchema.nullable(),
  lastError: chainCentreErrorSchema.nullable(),
});
export type ChainCentre = z.infer<typeof chainCentreSchema>;
export const chainCentreListSchema = z.object({ centres: z.array(chainCentreSchema) });
export type ChainCentreList = z.infer<typeof chainCentreListSchema>;

export const chainOverviewRowSchema = z.object({
  /** Null for the centre the report is read from. */
  centreId: idSchema.nullable(),
  name: z.string(),
  url: z.string().nullable(),
  summary: chainCentreSummarySchema.nullable(),
  error: chainCentreErrorSchema.nullable(),
});
export type ChainOverviewRow = z.infer<typeof chainOverviewRowSchema>;

export const chainOverviewSchema = z.object({
  from: localDateSchema,
  to: localDateSchema,
  centres: z.array(chainOverviewRowSchema),
  /** Sums of the centres that answered. */
  totals: z.object({
    centres: count,
    appointments: count,
    byStatus: statusCountsSchema,
    revenueCents: count,
    netCollectedCents: z.number().int(),
    visitingClients: count,
    noShowRate: rate,
    lowStockProducts: count,
  }),
});
export type ChainOverview = z.infer<typeof chainOverviewSchema>;
