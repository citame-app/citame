import type { Database } from "@sob/db";
import { rootLogger } from "../../observability/logger";
import { refreshCentres } from "./service";

/** Asks the linked centres every hour what their keys allow and where they are. */
export function startChainRefresh(db: Database, secret: string, ownOrigin: string) {
  let stopped = false;
  let running: Promise<unknown> = Promise.resolve();
  let timer: ReturnType<typeof setTimeout>;
  const tick = () => {
    if (stopped) return;
    running = refreshCentres({ db, secret, ownOrigin, now: () => new Date() })
      .catch(() => rootLogger.error("chain refresh failed"))
      .finally(() => {
        if (!stopped) timer = setTimeout(tick, 60 * 60_000);
      });
  };
  timer = setTimeout(tick, 30_000);
  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
}
