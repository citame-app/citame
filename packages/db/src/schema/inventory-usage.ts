import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { appointment } from "./appointment";
import { createdAt, primaryId, timestamptz } from "./helpers";
import { retailProduct } from "./inventory-product";
import { service } from "./service";

/** Products a service uses up, in stock units; fractions accumulate per product. */
export const serviceProductUsage = pgTable(
  "service_product_usage",
  {
    serviceId: uuid()
      .notNull()
      .references(() => service.id),
    productId: uuid()
      .notNull()
      .references(() => retailProduct.id),
    quantity: numeric().notNull(),
    sortOrder: integer().notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.serviceId, t.productId] }),
    index("service_product_usage_product_idx").on(t.productId),
    check(
      "service_product_usage_quantity_valid",
      sql`${t.quantity} > 0 and ${t.quantity} <= 9999 and scale(${t.quantity}) <= 3`,
    ),
  ],
);

/** Fraction of a unit used by completed services but not yet taken from stock. */
export const productUsageCarry = pgTable(
  "product_usage_carry",
  {
    productId: uuid()
      .primaryKey()
      .references(() => retailProduct.id),
    carry: numeric().notNull().default("0"),
  },
  (t) => [check("product_usage_carry_valid", sql`${t.carry} >= 0 and ${t.carry} < 1`)],
);

/** What a completed appointment took from stock, so a status correction can give it back. */
export const appointmentProductUsage = pgTable(
  "appointment_product_usage",
  {
    id: primaryId(),
    appointmentId: uuid()
      .notNull()
      .references(() => appointment.id),
    productId: uuid()
      .notNull()
      .references(() => retailProduct.id),
    quantity: numeric().notNull(),
    /** Whole units this usage completed, including fractions carried from earlier services. */
    units: integer().notNull(),
    /** Units actually removed; lower than `units` when stock had run out. */
    deducted: integer().notNull(),
    createdAt: createdAt(),
    reversedAt: timestamptz(),
  },
  (t) => [
    uniqueIndex("appointment_product_usage_active")
      .on(t.appointmentId, t.productId)
      .where(sql`${t.reversedAt} is null`),
    index("appointment_product_usage_product_idx").on(t.productId),
    check(
      "appointment_product_usage_valid",
      sql`${t.quantity} > 0 and ${t.units} >= 0 and ${t.deducted} between 0 and ${t.units}`,
    ),
  ],
);
