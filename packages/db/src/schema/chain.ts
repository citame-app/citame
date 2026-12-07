import { sql } from "drizzle-orm";
import { check, pgTable, text } from "drizzle-orm/pg-core";
import { user } from "./auth";
import { createdAt, primaryId, timestamptz } from "./helpers";

/**
 * Other centres of the same chain, each with its own installation. The read-only key that lets
 * this centre read their totals is stored sealed; only its first characters are shown.
 */
export const chainCentre = pgTable(
  "chain_centre",
  {
    id: primaryId(),
    name: text().notNull(),
    /** Origin of the other centre, such as https://centro2.example. */
    url: text().notNull().unique(),
    sealedKey: text().notNull(),
    keyPrefix: text().notNull(),
    createdBy: text().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    lastSeenAt: timestamptz(),
    lastError: text().$type<"unreachable" | "rejected" | "invalid">(),
  },
  (t) => [
    check(
      "chain_centre_valid",
      sql`length(btrim(${t.name})) between 1 and 80
        and ${t.url} ~ '^https://[^/?#]+$'
        and (${t.lastError} is null or ${t.lastError} in ('unreachable', 'rejected', 'invalid'))`,
    ),
  ],
);
