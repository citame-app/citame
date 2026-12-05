import { sql } from "drizzle-orm";
import { check, index, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth";
import { createdAt, primaryId, timestamptz } from "./helpers";

/** Secret keys the owner hands to integrations (voice agents, websites). Only a hash is stored. */
export const integrationApiKey = pgTable(
  "integration_api_key",
  {
    id: primaryId(),
    name: text().notNull(),
    /** First characters of the secret, to tell keys apart. */
    prefix: text().notNull(),
    keyHash: text().notNull().unique(),
    scopes: text().array().notNull(),
    createdBy: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    expiresAt: timestamptz(),
    lastUsedAt: timestamptz(),
    revokedAt: timestamptz(),
  },
  (t) => [
    check("integration_api_key_name", sql`length(${t.name}) between 1 and 80`),
    index("integration_api_key_created_idx").on(t.createdAt),
  ],
);
