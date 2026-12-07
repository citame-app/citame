import {
  CHAIN_MAX_CENTRES,
  CHAIN_TOP_SERVICES,
  type ChainCentre,
  type ChainCentreError,
  type ChainCentreInput,
  type ChainCentreSummary,
  type ChainOverview,
  type ChainOverviewRow,
  type ChainQuery,
  chainCentreSummarySchema,
} from "@sob/contracts";
import { chainCentre, type Database } from "@sob/db";
import { asc, count, eq } from "drizzle-orm";
import { recordAudit } from "../../audit";
import { requireRole } from "../../auth/policy";
import type { Principal } from "../../auth/principal";
import { DomainError } from "../../errors";
import {
  type Fetch,
  type Lookup,
  openText,
  publicHttpsUrl,
  readCapped,
  resolvesPublic,
  sealText,
  systemLookup,
} from "../../outbound";
import { reportSummary } from "../reports/service";
import { getSalonSettings } from "../settings/service";

/**
 * Centres of the same chain each run their own installation. A centre adds the others with a
 * read-only key ("chain:read") and reads their totals for the same dates, side by side.
 */
const MAX_BYTES = 64 * 1024;
const TIMEOUT_MS = 8_000;
const PURPOSE = { salt: "sob.chain", info: "chain-centre-key-v1" };

export interface ChainDeps {
  db: Database;
  secret: string;
  now: () => Date;
  /** Origin of this installation, so a centre cannot add itself. */
  ownOrigin?: string;
  fetch?: Fetch;
  lookup?: Lookup;
}

/** What this centre shares with the rest of the chain for the given dates. */
export async function centreSummary(db: Database, query: ChainQuery): Promise<ChainCentreSummary> {
  const [summary, settings] = await Promise.all([
    reportSummary(db, { from: query.from, to: query.to }, true),
    getSalonSettings(db),
  ]);
  const overview = summary.businessOverview;
  return {
    salon: settings.name,
    timezone: summary.timezone,
    from: summary.from,
    to: summary.to,
    appointments: summary.totals.appointments,
    byStatus: summary.totals.byStatus,
    revenueCents: summary.totals.revenueCents,
    netCollectedCents: overview?.netCollectedCents ?? 0,
    visitingClients: overview?.visitingClients ?? 0,
    noShowRate: summary.totals.noShowRate,
    occupancyRate: overview?.occupancyRate ?? null,
    lowStockProducts: overview?.lowStockProducts ?? 0,
    topServices: summary.topServices
      .slice(0, CHAIN_TOP_SERVICES)
      .map(({ name, count, revenueCents }) => ({ name, count, revenueCents })),
  };
}

const describe = (row: typeof chainCentre.$inferSelect): ChainCentre => ({
  id: row.id,
  name: row.name,
  url: row.url,
  keyPrefix: row.keyPrefix,
  createdAt: row.createdAt.toISOString(),
  lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
  lastError: row.lastError ?? null,
});

export async function listCentres(deps: ChainDeps, principal: Principal) {
  requireRole(principal, "owner");
  const rows = await deps.db
    .select()
    .from(chainCentre)
    .orderBy(asc(chainCentre.name), asc(chainCentre.id));
  return { centres: rows.map(describe) };
}

type Fetched = { summary: ChainCentreSummary } | { error: ChainCentreError };

/** Reads another centre's totals. Redirects are not followed: the address must be the real one. */
async function fetchSummary(
  deps: ChainDeps,
  origin: string,
  key: string,
  query: ChainQuery,
): Promise<Fetched> {
  const url = publicHttpsUrl(`${origin}/api/integrations/v1/chain/summary`);
  if (!url) return { error: "unreachable" };
  url.search = new URLSearchParams({ from: query.from, to: query.to }).toString();
  if ((await resolvesPublic(url, deps.lookup ?? systemLookup)) !== "public")
    return { error: "unreachable" };
  let response: Response;
  try {
    response = await (deps.fetch ?? fetch)(url.toString(), {
      redirect: "manual",
      headers: { accept: "application/json", authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { error: "unreachable" };
  }
  if (response.status === 401 || response.status === 403) {
    await response.body?.cancel();
    return { error: "rejected" };
  }
  if (!response.ok) {
    await response.body?.cancel();
    return { error: "unreachable" };
  }
  try {
    const text = await readCapped(response, MAX_BYTES);
    const parsed = text === null ? null : chainCentreSummarySchema.safeParse(JSON.parse(text));
    return parsed?.success ? { summary: parsed.data } : { error: "invalid" };
  } catch {
    return { error: "invalid" };
  }
}

const today = async (deps: ChainDeps) => {
  const { timezone } = await getSalonSettings(deps.db);
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(deps.now());
  return { from: day, to: day };
};

/** Adds a centre after checking its address and key with a real read. */
export async function addCentre(deps: ChainDeps, principal: Principal, input: ChainCentreInput) {
  requireRole(principal, "owner");
  const url = publicHttpsUrl(/^https?:\/\//i.test(input.url) ? input.url : `https://${input.url}`);
  if (!url) throw new DomainError("validation_error", "Use the centre's public https address");
  const origin = url.origin;
  if (deps.ownOrigin && origin === new URL(deps.ownOrigin).origin)
    throw new DomainError("validation_error", "This is the address of this centre");
  const [{ total = 0 } = {}] = await deps.db.select({ total: count() }).from(chainCentre);
  if (total >= CHAIN_MAX_CENTRES)
    throw new DomainError("invalid_state", `A chain can link at most ${CHAIN_MAX_CENTRES} centres`);
  const checked = await fetchSummary(deps, origin, input.apiKey, await today(deps));
  if ("error" in checked)
    throw new DomainError(
      "validation_error",
      checked.error === "rejected"
        ? "The other centre refused this key; it needs the chain:read permission"
        : "The other centre did not answer at this address",
    );
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const [row] = await tx
      .insert(chainCentre)
      .values({
        name: input.name,
        url: origin,
        sealedKey: sealText(deps.secret, PURPOSE, input.apiKey),
        keyPrefix: input.apiKey.slice(0, 12),
        createdBy: principal.userId,
        lastSeenAt: now,
      })
      .onConflictDoNothing({ target: chainCentre.url })
      .returning();
    if (!row) throw new DomainError("invalid_state", "This centre is already in the chain");
    await recordAudit(tx, {
      actorUserId: principal.userId,
      action: "chain.centre_added",
      entity: "chain_centre",
      entityId: row.id,
      metadata: { url: origin },
    });
    return describe(row);
  });
}

export async function removeCentre(deps: ChainDeps, principal: Principal, id: string) {
  requireRole(principal, "owner");
  await deps.db.transaction(async (tx) => {
    const [row] = await tx.delete(chainCentre).where(eq(chainCentre.id, id)).returning();
    if (!row) throw new DomainError("not_found", "Centre not found");
    await recordAudit(tx, {
      actorUserId: principal.userId,
      action: "chain.centre_removed",
      entity: "chain_centre",
      entityId: id,
      metadata: { url: row.url },
    });
  });
}

/** This centre and every linked one for the same dates, read in parallel. */
export async function chainOverview(
  deps: ChainDeps,
  principal: Principal,
  query: ChainQuery,
): Promise<ChainOverview> {
  requireRole(principal, "owner");
  const dates = { from: query.from, to: query.to };
  const [own, centres] = await Promise.all([
    centreSummary(deps.db, dates),
    deps.db.select().from(chainCentre).orderBy(asc(chainCentre.name), asc(chainCentre.id)),
  ]);
  const remote = await Promise.all(
    centres.map(async (centre): Promise<ChainOverviewRow> => {
      let fetched: Fetched;
      try {
        fetched = await fetchSummary(
          deps,
          centre.url,
          openText(deps.secret, PURPOSE, centre.sealedKey),
          dates,
        );
      } catch {
        fetched = { error: "invalid" };
      }
      const error = "error" in fetched ? fetched.error : null;
      await deps.db
        .update(chainCentre)
        .set(error ? { lastError: error } : { lastError: null, lastSeenAt: deps.now() })
        .where(eq(chainCentre.id, centre.id));
      return {
        centreId: centre.id,
        name: centre.name,
        url: centre.url,
        summary: "summary" in fetched ? fetched.summary : null,
        error,
      };
    }),
  );
  const rows: ChainOverviewRow[] = [
    { centreId: null, name: own.salon, url: null, summary: own, error: null },
    ...remote,
  ];
  const answered = rows.flatMap((row) => (row.summary ? [row.summary] : []));
  const sum = (pick: (summary: ChainCentreSummary) => number) =>
    answered.reduce((total, summary) => total + pick(summary), 0);
  const byStatus = {
    booked: sum((s) => s.byStatus.booked),
    completed: sum((s) => s.byStatus.completed),
    cancelled: sum((s) => s.byStatus.cancelled),
    no_show: sum((s) => s.byStatus.no_show),
  };
  const due = byStatus.completed + byStatus.no_show;
  return {
    ...dates,
    centres: rows,
    totals: {
      centres: answered.length,
      appointments: sum((s) => s.appointments),
      byStatus,
      revenueCents: sum((s) => s.revenueCents),
      netCollectedCents: sum((s) => s.netCollectedCents),
      visitingClients: sum((s) => s.visitingClients),
      noShowRate: due ? byStatus.no_show / due : null,
      lowStockProducts: sum((s) => s.lowStockProducts),
    },
  };
}
