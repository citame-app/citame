import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import {
  type ConnectExternalCalendar,
  EXTERNAL_CALENDARS_PER_STAFF,
  type ExternalCalendar,
  type ExternalCalendarError,
  type ExternalCalendars,
} from "@sob/contracts";
import { type Database, externalCalendar, timeOff } from "@sob/db";
import { and, asc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { recordAudit } from "../../audit";
import { authorizeStaffScheduleRead, authorizeTimeOffManage } from "../../auth/policy";
import type { Principal } from "../../auth/principal";
import { DomainError } from "../../errors";
import { lockCalendars } from "../../tx";
import { getSalonSettings } from "../settings/service";
import { requireStaff } from "../staff/admin";
import { parseBusy } from "./ics";

/**
 * Busy times of a staff member's own calendar, copied as read-only time off so online booking
 * skips them. Feeds are read every 15 minutes; a failed read keeps the last copy.
 */
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const REFRESH_MS = 15 * 60_000;
/** A manual "sync now" re-reads at most once a minute. */
const MANUAL_THROTTLE_MS = 60_000;

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
type Lookup = (host: string) => Promise<string[]>;

export interface CalendarImportDeps {
  db: Database;
  secret: string;
  now: () => Date;
  fetch?: Fetch;
  /** Resolves a host name to its addresses; tests pass a fixed table. */
  lookup?: Lookup;
}

class FeedError extends Error {
  constructor(readonly code: ExternalCalendarError) {
    super(code);
  }
}

/* Sealed addresses ------------------------------------------------------------------------- */

const key = (secret: string) =>
  Buffer.from(hkdfSync("sha256", secret, "sob.calendar", "external-calendar-url-v1", 32));

function seal(secret: string, url: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(secret), nonce);
  const data = Buffer.concat([cipher.update(url, "utf8"), cipher.final()]);
  return ["v1", nonce, data, cipher.getAuthTag()]
    .map((part) => (typeof part === "string" ? part : part.toString("base64url")))
    .join(".");
}

function open(secret: string, sealed: string) {
  const [version, nonce, data, tag] = sealed.split(".");
  if (version !== "v1" || !nonce || !data || !tag) throw new Error("Unreadable calendar address");
  const decipher = createDecipheriv("aes-256-gcm", key(secret), Buffer.from(nonce, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(data, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

/* Public addresses only -------------------------------------------------------------------- */

const nonPublic = new BlockList();
for (const [ip, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const)
  nonPublic.addSubnet(ip, prefix, "ipv4");
for (const [ip, prefix] of [
  ["::", 127],
  ["64:ff9b::", 96],
  ["100::", 64],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const)
  nonPublic.addSubnet(ip, prefix, "ipv6");

const isPublicAddress = (address: string): boolean => {
  // IPv4-mapped IPv6 (::ffff:10.0.0.1) is judged by its IPv4 part.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped?.[1]) return isPublicAddress(mapped[1]);
  const family = isIP(address);
  return family !== 0 && !nonPublic.check(address, family === 4 ? "ipv4" : "ipv6");
};

const systemLookup: Lookup = async (host) =>
  (await dnsLookup(host, { all: true, verbatim: true })).map((entry) => entry.address);

/** `webcal://` is https in practice; anything that is not a public https address is refused. */
export function normaliseAddress(input: string) {
  let url: URL;
  try {
    url = new URL(input.trim().replace(/^webcal:\/\//i, "https://"));
  } catch {
    throw new DomainError("validation_error", "This is not a calendar address");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    (url.port && url.port !== "443") ||
    !host.includes(".") ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    (isIP(host) !== 0 && !isPublicAddress(host))
  )
    throw new DomainError("validation_error", "Use the calendar's public https address");
  url.hash = "";
  return url;
}

async function assertPublic(url: URL, lookup: Lookup) {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  let addresses: string[];
  try {
    addresses = isIP(host) ? [host] : await lookup(host);
  } catch {
    throw new FeedError("unreachable");
  }
  if (!addresses.length || !addresses.every(isPublicAddress)) throw new FeedError("not_public");
}

async function readCapped(response: Response) {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > MAX_BYTES) throw new FeedError("too_large");
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new FeedError("too_large");
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/** Downloads a feed, re-checking every redirect so it can never reach a private address. */
async function download(deps: CalendarImportDeps, address: string) {
  const doFetch = deps.fetch ?? fetch;
  const lookup = deps.lookup ?? systemLookup;
  let url = normaliseAddress(address);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublic(url, lookup);
    let response: Response;
    try {
      response = await doFetch(url.toString(), {
        redirect: "manual",
        headers: { accept: "text/calendar, text/plain;q=0.5" },
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new FeedError("unreachable");
    }
    if (response.status >= 300 && response.status < 400) {
      const next = response.headers.get("location");
      if (!next) throw new FeedError("unreachable");
      try {
        url = normaliseAddress(new URL(next, url).toString());
      } catch {
        throw new FeedError("not_public");
      }
      continue;
    }
    if (response.status === 401 || response.status === 403 || response.status === 404)
      throw new FeedError("rejected");
    if (!response.ok) throw new FeedError("unreachable");
    const text = await readCapped(response);
    if (!/BEGIN:VCALENDAR/i.test(text.slice(0, 4096))) throw new FeedError("not_calendar");
    return text;
  }
  throw new FeedError("unreachable");
}

/* Copying busy times ----------------------------------------------------------------------- */

type CalendarRow = typeof externalCalendar.$inferSelect;

async function window(deps: CalendarImportDeps) {
  const settings = await getSalonSettings(deps.db);
  const now = deps.now();
  const days = Math.min(Math.max(settings.maxDaysAhead ?? 90, 30), 400);
  return {
    timeZone: settings.timezone,
    from: new Date(now.getTime() - 86_400_000),
    to: new Date(now.getTime() + days * 86_400_000),
    now,
  };
}

/**
 * Replaces the copied busy times inside the booking window with the feed's current ones.
 * Unchanged times keep their rows, so devices only sync what really changed.
 */
async function apply(deps: CalendarImportDeps, row: CalendarRow, text: string) {
  const span = await window(deps);
  const parsed = parseBusy(text, { timeZone: span.timeZone, from: span.from, to: span.to });
  await deps.db.transaction(async (tx) => {
    await lockCalendars(tx, [row.staffId]);
    const [still] = await tx
      .select({ id: externalCalendar.id, label: externalCalendar.label })
      .from(externalCalendar)
      .where(eq(externalCalendar.id, row.id))
      .for("update");
    if (!still) return;
    const current = await tx
      .select({ id: timeOff.id, startsAt: timeOff.startsAt, endsAt: timeOff.endsAt })
      .from(timeOff)
      .where(
        and(
          eq(timeOff.externalCalendarId, row.id),
          isNull(timeOff.deletedAt),
          gt(timeOff.endsAt, span.from),
        ),
      );
    const keyOf = (b: { startsAt: Date; endsAt: Date }) =>
      `${b.startsAt.getTime()}:${b.endsAt.getTime()}`;
    const wanted = new Map(parsed.busy.map((b) => [keyOf(b), b]));
    const kept = new Set<string>();
    const stale: string[] = [];
    for (const existing of current) {
      const k = keyOf(existing);
      if (wanted.has(k) && !kept.has(k)) kept.add(k);
      else stale.push(existing.id);
    }
    if (stale.length)
      await tx.update(timeOff).set({ deletedAt: span.now }).where(inArray(timeOff.id, stale));
    const fresh = [...wanted].filter(([k]) => !kept.has(k)).map(([, b]) => b);
    for (let i = 0; i < fresh.length; i += 500)
      await tx.insert(timeOff).values(
        fresh.slice(i, i + 500).map((b) => ({
          staffId: row.staffId,
          startsAt: b.startsAt,
          endsAt: b.endsAt,
          reason: still.label,
          externalCalendarId: row.id,
        })),
      );
    await tx
      .update(externalCalendar)
      .set({
        lastSyncedAt: span.now,
        lastAttemptAt: span.now,
        lastError: null,
        busyCount: wanted.size,
        updatedAt: span.now,
      })
      .where(eq(externalCalendar.id, row.id));
  });
  return parsed;
}

async function fail(deps: CalendarImportDeps, row: CalendarRow, code: ExternalCalendarError) {
  const now = deps.now();
  await deps.db
    .update(externalCalendar)
    .set({ lastAttemptAt: now, lastError: code, updatedAt: now })
    .where(eq(externalCalendar.id, row.id));
}

/** Reads one feed and updates its copy; errors are recorded on the calendar, not thrown. */
export async function syncExternalCalendar(deps: CalendarImportDeps, row: CalendarRow) {
  try {
    const text = await download(deps, open(deps.secret, row.sealedUrl));
    await apply(deps, row, text);
    return null;
  } catch (error) {
    const code = error instanceof FeedError ? error.code : "unreachable";
    await fail(deps, row, code);
    return code;
  }
}

/* Staff-facing operations ------------------------------------------------------------------ */

async function describe(deps: CalendarImportDeps, staffId: string): Promise<ExternalCalendar[]> {
  const rows = await deps.db
    .select()
    .from(externalCalendar)
    .where(eq(externalCalendar.staffId, staffId))
    .orderBy(asc(externalCalendar.createdAt), asc(externalCalendar.id));
  const now = deps.now();
  const conflicts = rows.length
    ? await deps.db.execute<{ calendar_id: string; n: number }>(sql`
        select t.external_calendar_id as calendar_id, count(distinct a.id)::int as n
        from time_off t
        join appointment a on a.staff_id = t.staff_id and a.deleted_at is null
          and a.status = 'booked' and a.ends_at > ${now.toISOString()}::timestamptz
          and tstzrange(a.starts_at, a.ends_at, '[)') && tstzrange(t.starts_at, t.ends_at, '[)')
        where t.staff_id = ${staffId}::uuid and t.external_calendar_id is not null
          and t.deleted_at is null
        group by 1`)
    : [];
  const counts = new Map([...conflicts].map((c) => [c.calendar_id, Number(c.n)]));
  return rows.map((row) => ({
    id: row.id,
    staffId: row.staffId,
    label: row.label,
    host: row.host,
    lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
    lastAttemptAt: row.lastAttemptAt?.toISOString() ?? null,
    lastError: (row.lastError as ExternalCalendarError | null) ?? null,
    busyCount: row.busyCount,
    conflicts: counts.get(row.id) ?? 0,
  }));
}

function canManage(p: Principal, staffId: string) {
  try {
    authorizeTimeOffManage(p, staffId);
    return true;
  } catch {
    return false;
  }
}

export async function listExternalCalendars(
  deps: CalendarImportDeps,
  p: Principal,
  staffId: string,
): Promise<ExternalCalendars> {
  authorizeStaffScheduleRead(p, staffId);
  return { calendars: await describe(deps, staffId), canManage: canManage(p, staffId) };
}

async function findOwn(deps: CalendarImportDeps, staffId: string, id: string) {
  const [row] = await deps.db
    .select()
    .from(externalCalendar)
    .where(and(eq(externalCalendar.id, id), eq(externalCalendar.staffId, staffId)));
  if (!row) throw new DomainError("not_found", "Calendar not found");
  return row;
}

const ERROR_MESSAGES: Record<ExternalCalendarError, string> = {
  unreachable: "The calendar address did not answer; check it and try again",
  not_public: "The calendar address must be public on the internet",
  not_calendar: "That address does not return a calendar in iCal format",
  too_large: "The calendar is too large to import",
  rejected: "The calendar address was refused; copy it again from your calendar",
};

export async function connectExternalCalendar(
  deps: CalendarImportDeps,
  p: Principal,
  staffId: string,
  input: ConnectExternalCalendar,
): Promise<ExternalCalendars> {
  authorizeTimeOffManage(p, staffId);
  await requireStaff(deps.db, staffId);
  const url = normaliseAddress(input.url);
  const [{ n } = { n: 0 }] = await deps.db
    .select({ n: sql<number>`count(*)::int` })
    .from(externalCalendar)
    .where(eq(externalCalendar.staffId, staffId));
  if (Number(n) >= EXTERNAL_CALENDARS_PER_STAFF)
    throw new DomainError(
      "validation_error",
      `A staff member can import up to ${EXTERNAL_CALENDARS_PER_STAFF} calendars`,
    );
  // Read it first so a wrong address is reported now instead of on the next refresh.
  let text: string;
  try {
    text = await download(deps, url.toString());
  } catch (error) {
    const code = error instanceof FeedError ? error.code : "unreachable";
    throw new DomainError("validation_error", ERROR_MESSAGES[code]);
  }
  const now = deps.now();
  const [row] = await deps.db.transaction(async (tx) => {
    const inserted = await tx
      .insert(externalCalendar)
      .values({
        staffId,
        label: input.label,
        sealedUrl: seal(deps.secret, url.toString()),
        host: url.hostname,
        createdBy: p.userId,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    await recordAudit(tx, {
      actorUserId: p.userId,
      action: "external_calendar.connect",
      entity: "external_calendar",
      entityId: inserted[0]?.id ?? null,
      metadata: { staffId, host: url.hostname },
    });
    return inserted;
  });
  if (!row) throw new Error("Calendar insert returned no row");
  await apply(deps, row, text);
  return listExternalCalendars(deps, p, staffId);
}

export async function refreshExternalCalendar(
  deps: CalendarImportDeps,
  p: Principal,
  staffId: string,
  id: string,
): Promise<ExternalCalendars> {
  authorizeTimeOffManage(p, staffId);
  const row = await findOwn(deps, staffId, id);
  const recent =
    row.lastAttemptAt && deps.now().getTime() - row.lastAttemptAt.getTime() < MANUAL_THROTTLE_MS;
  if (!recent) await syncExternalCalendar(deps, row);
  return listExternalCalendars(deps, p, staffId);
}

export async function removeExternalCalendar(
  deps: CalendarImportDeps,
  p: Principal,
  staffId: string,
  id: string,
): Promise<ExternalCalendars> {
  authorizeTimeOffManage(p, staffId);
  const row = await findOwn(deps, staffId, id);
  const now = deps.now();
  await deps.db.transaction(async (tx) => {
    await lockCalendars(tx, [staffId]);
    // Upcoming copies disappear; past ones stay as ordinary time off for the record.
    await tx
      .update(timeOff)
      .set({ deletedAt: now })
      .where(
        and(
          eq(timeOff.externalCalendarId, row.id),
          isNull(timeOff.deletedAt),
          gt(timeOff.endsAt, now),
        ),
      );
    await tx.delete(externalCalendar).where(eq(externalCalendar.id, row.id));
    await recordAudit(tx, {
      actorUserId: p.userId,
      action: "external_calendar.remove",
      entity: "external_calendar",
      entityId: row.id,
      metadata: { staffId, host: row.host },
    });
  });
  return listExternalCalendars(deps, p, staffId);
}

/* Background refresh ----------------------------------------------------------------------- */

/** Claims the calendars due for a refresh (oldest attempt first) and reads them. */
export async function refreshDueCalendars(deps: CalendarImportDeps, batch = 5) {
  const now = deps.now();
  const due = await deps.db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(externalCalendar)
      .where(
        or(
          isNull(externalCalendar.lastAttemptAt),
          lt(externalCalendar.lastAttemptAt, new Date(now.getTime() - REFRESH_MS)),
        ),
      )
      .orderBy(sql`${externalCalendar.lastAttemptAt} asc nulls first`, asc(externalCalendar.id))
      .limit(batch)
      .for("update", { skipLocked: true });
    for (const row of rows)
      await tx
        .update(externalCalendar)
        .set({ lastAttemptAt: now })
        .where(eq(externalCalendar.id, row.id));
    return rows;
  });
  for (const row of due) await syncExternalCalendar(deps, row);
  return due.length;
}
