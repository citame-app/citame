import {
  permissionsFor,
  type ServiceUsageInput,
  type ServiceUsageList,
  serviceUsageInputSchema,
} from "@sob/contracts";
import {
  appointmentProductUsage,
  appointmentService,
  type Database,
  productUsageCarry,
  retailProduct,
  service,
  serviceProductUsage,
  stockMovement,
} from "@sob/db";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { recordAudit } from "../../audit";
import { requirePermission } from "../../auth/policy";
import type { Principal } from "../../auth/principal";
import { DomainError } from "../../errors";
import type { Tx } from "../../tx";
import { requireCurrentInventoryWriter } from "./service";

/** Quantities are stored with three decimals; arithmetic runs on whole thousandths. */
const MILLI = 1000;
const toMilli = (value: string) => Math.round(Number(value) * MILLI);
const fromMilli = (value: number) => String(value / MILLI);

export async function listServiceUsage(
  db: Database,
  principal: Principal,
): Promise<ServiceUsageList> {
  requirePermission(principal, "readInventory");
  const services = await db
    .select({ id: service.id, name: service.name, optionLabel: service.optionLabel })
    .from(service)
    .where(and(isNull(service.deletedAt), eq(service.active, true)))
    .orderBy(asc(service.sortOrder), asc(service.name), asc(service.id));
  const rows = await db
    .select({
      serviceId: serviceProductUsage.serviceId,
      productId: serviceProductUsage.productId,
      quantity: serviceProductUsage.quantity,
      name: retailProduct.name,
      unitLabel: retailProduct.unitLabel,
      active: retailProduct.active,
    })
    .from(serviceProductUsage)
    .innerJoin(retailProduct, eq(retailProduct.id, serviceProductUsage.productId))
    .orderBy(asc(serviceProductUsage.sortOrder), asc(retailProduct.name));
  return {
    services: services.map((row) => ({
      serviceId: row.id,
      serviceName: row.optionLabel ? `${row.name} · ${row.optionLabel}` : row.name,
      products: rows
        .filter((usage) => usage.serviceId === row.id)
        .map(({ serviceId: _, quantity, ...usage }) => ({
          ...usage,
          quantity: fromMilli(toMilli(quantity)),
        })),
    })),
    canManage: permissionsFor(principal.role, principal.accessPreset).writeInventory,
  };
}

export async function setServiceUsage(
  db: Database,
  serviceId: string,
  raw: ServiceUsageInput,
  principal: Principal,
) {
  requirePermission(principal, "writeInventory");
  const input = serviceUsageInputSchema.parse(raw);
  await db.transaction(async (tx) => {
    const writer = await requireCurrentInventoryWriter(tx, principal.userId);
    const [target] = await tx
      .select({ id: service.id })
      .from(service)
      .where(and(eq(service.id, serviceId), isNull(service.deletedAt)))
      .for("update");
    if (!target) throw new DomainError("not_found", "Service not found");
    const ids = input.products.map((row) => row.productId);
    const products = ids.length
      ? await tx
          .select({ id: retailProduct.id, active: retailProduct.active })
          .from(retailProduct)
          .where(inArray(retailProduct.id, ids))
      : [];
    const previous = await tx
      .select({ productId: serviceProductUsage.productId })
      .from(serviceProductUsage)
      .where(eq(serviceProductUsage.serviceId, serviceId));
    const kept = new Set(previous.map((row) => row.productId));
    // An archived product can stay on a service it was already on, but cannot be added.
    for (const id of ids) {
      const product = products.find((row) => row.id === id);
      if (!product || (!product.active && !kept.has(id)))
        throw new DomainError("not_found", "Product not found");
    }
    await tx.delete(serviceProductUsage).where(eq(serviceProductUsage.serviceId, serviceId));
    if (input.products.length)
      await tx.insert(serviceProductUsage).values(
        input.products.map((row, index) => ({
          serviceId,
          productId: row.productId,
          quantity: row.quantity,
          sortOrder: index,
        })),
      );
    await recordAudit(tx, {
      actorUserId: writer.userId,
      action: "inventory.service_usage.update",
      entity: "service",
      entityId: serviceId,
      metadata: { products: input.products.length },
    });
  });
  const list = await listServiceUsage(db, principal);
  const updated = list.services.find((row) => row.serviceId === serviceId);
  if (!updated) throw new DomainError("not_found", "Service not found");
  return updated;
}

async function lockCarry(tx: Tx, productId: string) {
  await tx.insert(productUsageCarry).values({ productId }).onConflictDoNothing();
  const [row] = await tx
    .select({ carry: productUsageCarry.carry })
    .from(productUsageCarry)
    .where(eq(productUsageCarry.productId, productId))
    .for("update");
  return toMilli(row?.carry ?? "0");
}

/**
 * Takes the products configured on each service of a completed appointment from stock.
 * Fractions add up per product and a unit leaves stock once they reach it. Stock already held by
 * open sales is never taken; whatever is missing is skipped, so completing a visit never fails.
 */
export async function consumeAppointmentProducts(tx: Tx, appointmentId: string) {
  const usage = await tx
    .select({ productId: serviceProductUsage.productId, quantity: serviceProductUsage.quantity })
    .from(appointmentService)
    .innerJoin(serviceProductUsage, eq(serviceProductUsage.serviceId, appointmentService.serviceId))
    .where(eq(appointmentService.appointmentId, appointmentId));
  const totals = new Map<string, number>();
  for (const row of usage)
    totals.set(row.productId, (totals.get(row.productId) ?? 0) + toMilli(row.quantity));
  // A fixed order keeps two completing visits from locking the same products in reverse.
  for (const productId of [...totals.keys()].sort()) {
    const quantity = totals.get(productId) ?? 0;
    const [product] = await tx
      .select()
      .from(retailProduct)
      .where(eq(retailProduct.id, productId))
      .for("update");
    if (!product) continue;
    const [already] = await tx
      .select({ id: appointmentProductUsage.id })
      .from(appointmentProductUsage)
      .where(
        and(
          eq(appointmentProductUsage.appointmentId, appointmentId),
          eq(appointmentProductUsage.productId, productId),
          isNull(appointmentProductUsage.reversedAt),
        ),
      );
    if (already) continue;
    const total = (await lockCarry(tx, productId)) + quantity;
    const units = Math.floor(total / MILLI);
    const free = product.stockOnHand - product.stockAllocated - product.stockReserved;
    const deducted = Math.max(0, Math.min(units, free));
    await tx
      .update(productUsageCarry)
      .set({ carry: fromMilli(total - units * MILLI) })
      .where(eq(productUsageCarry.productId, productId));
    const [record] = await tx
      .insert(appointmentProductUsage)
      .values({ appointmentId, productId, quantity: fromMilli(quantity), units, deducted })
      .returning({ id: appointmentProductUsage.id });
    if (!record || deducted === 0) continue;
    await tx
      .update(retailProduct)
      .set({
        stockOnHand: sql`${retailProduct.stockOnHand} - ${deducted}`,
        version: sql`${retailProduct.version} + 1`,
      })
      .where(eq(retailProduct.id, productId));
    await tx.insert(stockMovement).values({
      productId,
      quantityDelta: -deducted,
      kind: "consume",
      reason: "Used in a completed appointment",
      unitCostCents: product.costCents,
      idempotencyKey: `usage-${record.id}`,
      requestHash: appointmentId,
    });
  }
}

/** Gives back what a completed appointment took when its status is corrected. */
export async function restoreAppointmentProducts(tx: Tx, appointmentId: string, now: Date) {
  const records = await tx
    .select()
    .from(appointmentProductUsage)
    .where(
      and(
        eq(appointmentProductUsage.appointmentId, appointmentId),
        isNull(appointmentProductUsage.reversedAt),
      ),
    )
    .orderBy(asc(appointmentProductUsage.productId));
  for (const record of records) {
    const [product] = await tx
      .select()
      .from(retailProduct)
      .where(eq(retailProduct.id, record.productId))
      .for("update");
    if (!product) continue;
    // Undo the fraction this visit added. When later visits already turned it into a unit, that
    // unit comes back too, so the stock keeps matching the total used.
    let carry =
      (await lockCarry(tx, record.productId)) - toMilli(record.quantity) + record.units * MILLI;
    let extra = 0;
    while (carry < 0) {
      carry += MILLI;
      extra += 1;
    }
    while (carry >= MILLI) {
      carry -= MILLI;
      extra -= 1;
    }
    const returned = Math.max(
      0,
      Math.min(record.deducted + extra, 999999999 - product.stockOnHand),
    );
    await tx
      .update(productUsageCarry)
      .set({ carry: fromMilli(carry) })
      .where(eq(productUsageCarry.productId, record.productId));
    await tx
      .update(appointmentProductUsage)
      .set({ reversedAt: now })
      .where(eq(appointmentProductUsage.id, record.id));
    if (returned === 0) continue;
    await tx
      .update(retailProduct)
      .set({
        stockOnHand: sql`${retailProduct.stockOnHand} + ${returned}`,
        version: sql`${retailProduct.version} + 1`,
      })
      .where(eq(retailProduct.id, record.productId));
    await tx.insert(stockMovement).values({
      productId: record.productId,
      quantityDelta: returned,
      kind: "consume",
      reason: "Appointment usage returned after a status correction",
      unitCostCents: product.costCents,
      idempotencyKey: `usage-return-${record.id}`,
      requestHash: appointmentId,
    });
  }
}
