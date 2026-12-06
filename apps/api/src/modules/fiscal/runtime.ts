import type { Database } from "@sob/db";
import { rootLogger } from "../../observability/logger";
import { issuePendingInvoices } from "./service";

/** Invoices settled receipts and refunds shortly after they happen, even if nobody opens them. */
export function startFiscalInvoicing(db: Database) {
  let stopped = false;
  let running: Promise<unknown> = Promise.resolve();
  let timer: ReturnType<typeof setTimeout>;
  const tick = () => {
    if (stopped) return;
    running = issuePendingInvoices({ db, now: () => new Date() })
      .catch(() => rootLogger.error("fiscal invoicing pass failed"))
      .finally(() => {
        if (!stopped) timer = setTimeout(tick, 30_000);
      });
  };
  timer = setTimeout(tick, 5_000);
  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
}
