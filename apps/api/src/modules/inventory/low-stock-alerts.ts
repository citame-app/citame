import {
  type LowStockAlertSettings,
  type LowStockAlertState,
  permissionsFor,
} from "@sob/contracts";
import { type Database, salonSettings } from "@sob/db";
import { eq, sql } from "drizzle-orm";
import { recordAudit } from "../../audit";
import { enqueueAccountEmail } from "../../auth/outbox";
import { requirePermission } from "../../auth/policy";
import type { Principal } from "../../auth/principal";
import type { AppConfig } from "../../config";
import type { Locale } from "../../notifications/templates";
import { rootLogger } from "../../observability/logger";

/** Products listed in one email; the link opens the full low-stock list. */
const LISTED = 20;
/** Products settled per sweep, so one run never holds many row locks. */
const BATCH = 200;
const SWEEP_MS = 5 * 60_000;

export interface LowStockAlertDeps {
  db: Database;
  config: Pick<AppConfig, "notifications">;
  now?: () => Date;
}

export async function getLowStockAlerts(
  db: Database,
  principal: Principal,
): Promise<LowStockAlertState> {
  requirePermission(principal, "readInventory");
  const [row] = await db.select({ enabled: salonSettings.lowStockAlerts }).from(salonSettings);
  return { enabled: row?.enabled ?? true, canManage: canManage(principal) };
}

const canManage = (principal: Principal) =>
  permissionsFor(principal.role, principal.accessPreset).manageSettings;

export async function setLowStockAlerts(
  db: Database,
  input: LowStockAlertSettings,
  principal: Principal,
): Promise<LowStockAlertState> {
  requirePermission(principal, "manageSettings");
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(salonSettings)
      .set({ lowStockAlerts: input.enabled, updatedAt: new Date() })
      .where(eq(salonSettings.id, 1))
      .returning({ enabled: salonSettings.lowStockAlerts });
    await recordAudit(tx, {
      actorUserId: principal.userId,
      action: "inventory.low_stock_alerts.update",
      entity: "salon_settings",
      entityId: "1",
      metadata: { enabled: input.enabled },
    });
    return { enabled: row?.enabled ?? input.enabled, canManage: true };
  });
}

const line = (locale: Locale, name: string, available: number, threshold: number) =>
  locale === "es-ES"
    ? `${name}: ${available} disponibles (mínimo ${threshold})`
    : `${name}: ${available} available (minimum ${threshold})`;

/**
 * Emails one digest per owner and manager with the products that fell to their minimum since
 * the last sweep, then marks them announced. A product is announced again only after it is
 * restocked above its threshold and drops back (see `sob_track_low_stock`). With the alerts
 * switched off, pending products are settled silently so turning them on does not send a
 * backlog.
 */
export async function sendLowStockAlerts(deps: LowStockAlertDeps): Promise<number> {
  const now = deps.now?.() ?? new Date();
  const { notifications } = deps.config;
  return deps.db.transaction(async (tx) => {
    const products = await tx.execute<{
      id: string;
      name: string;
      available: number;
      threshold: number;
    }>(sql`
      select id, name, (stock_on_hand - stock_reserved)::int as available,
        low_stock_threshold as threshold
      from retail_product
      where low_stock_since is not null and low_stock_alerted_at is null
      order by name, id
      limit ${BATCH}
      for update skip locked`);
    if (!products.length) return 0;
    await tx.execute(sql`
      update retail_product set low_stock_alerted_at = ${now.toISOString()}::timestamptz
      where id = any(${`{${products.map((p) => p.id).join(",")}}`}::uuid[])`);
    const [settings] = await tx
      .select({ enabled: salonSettings.lowStockAlerts })
      .from(salonSettings);
    if (settings && !settings.enabled) return 0;
    const recipients = await tx.execute<{ id: string; email: string }>(sql`
      select u.id, u.email from "user" u
      left join staff_profile sp on sp.user_id = u.id and sp.deleted_at is null
      where u.email_verified
        and (u.role = 'owner' or (u.role = 'staff' and sp.access_preset = 'manager'))
      order by u.id`);
    const locale = notifications.defaultLocale;
    const details = products
      .slice(0, LISTED)
      .map((p) => line(locale, p.name, p.available, p.threshold));
    const more = products.length - LISTED;
    if (more > 0)
      details.push(locale === "es-ES" ? `Y ${more} productos más.` : `And ${more} more products.`);
    const batch = products.map((p) => p.id).join(",");
    let queued = 0;
    for (const recipient of recipients) {
      const status = await enqueueAccountEmail(
        tx,
        notifications.signingSecret,
        {
          kind: "low_stock",
          to: recipient.email,
          url: `${notifications.publicUrl}/admin/commerce?view=inventory&inventoryTab=stock`,
          locale,
          expiresInMinutes: 7 * 24 * 60,
          idempotencyKey: `low-stock:${recipient.id}:${now.toISOString()}:${batch}`,
          details,
        },
        { now, throttleSeconds: 0 },
      );
      if (status === "queued") queued += 1;
    }
    return queued;
  });
}

/** Safe across API and worker replicas: rows are claimed with SKIP LOCKED. */
export function startLowStockAlerts(deps: LowStockAlertDeps) {
  let stopped = false;
  let running: Promise<unknown> = Promise.resolve();
  let timer: ReturnType<typeof setTimeout>;
  const tick = () => {
    if (stopped) return;
    running = sendLowStockAlerts(deps)
      .catch((error) => rootLogger.error("low-stock alerts failed", { err: error }))
      .finally(() => {
        if (!stopped) timer = setTimeout(tick, SWEEP_MS);
      });
  };
  timer = setTimeout(tick, 5000);
  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
}
