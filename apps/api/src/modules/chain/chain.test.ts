import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { type ChainCentre, type ChainOverview, chainCentreSummarySchema } from "@sob/contracts";
import { auditLog, chainCentre } from "@sob/db";
import type { Hono } from "hono";
import { type ApiTest, actor, json, seedFixtures, setupApiTest } from "../../../test/helpers";

let t: ApiTest;
let owner: string;
let fetched: string[];
let hosts: Record<string, string[]>;

/**
 * The "other centre" is this same app: a read of https://centro2.example/api/... is served by its
 * integration routes, so the test covers both ends of the link.
 */
beforeAll(async () => {
  t = await setupApiTest({
    dbSuffix: "chain",
    deps: {
      chainLookup: async (host) => {
        const found = hosts[host];
        if (!found) throw new Error("ENOTFOUND");
        return found;
      },
      chainFetch: async (url, init) => {
        fetched.push(url);
        const { pathname, search } = new URL(url);
        return (t.app as Hono).request(`${pathname.replace(/^\/api/, "")}${search}`, init);
      },
    },
  });
});
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  await t.reset();
  await seedFixtures(t.db);
  owner = (await actor(t, "owner", "owner@example.com")).cookie;
  fetched = [];
  hosts = { "centro2.example": ["93.184.216.34"], "intranet.example": ["10.0.0.4"] };
});

async function key(scopes: string[]) {
  const res = await json(t.app, "/admin/api-keys", "POST", { name: "Cadena", scopes }, owner);
  expect(res.status).toBe(201);
  return (await res.json()) as { id: string; secret: string };
}

const add = (url: string, apiKey: string, cookie = owner) =>
  json(t.app, "/admin/chain/centres", "POST", { name: "Centro 2", url, apiKey }, cookie);

test("an owner links another centre and sees both side by side", async () => {
  const { secret } = await key(["chain:read"]);
  const created = await add("centro2.example/", secret);
  expect(created.status).toBe(201);
  const centre = (await created.json()) as ChainCentre;
  expect(centre).toMatchObject({ url: "https://centro2.example", lastError: null });
  expect(centre.keyPrefix).toBe(secret.slice(0, 12));
  expect(fetched[0]).toBe("https://centro2.example/api/integrations/v1/chain/hello");

  const [stored] = await t.db.select().from(chainCentre);
  expect(stored?.sealedKey).not.toContain(secret);

  const res = await json(
    t.app,
    "/admin/chain/overview?from=2026-03-01&to=2026-03-31",
    "GET",
    undefined,
    owner,
  );
  expect(res.status).toBe(200);
  const overview = (await res.json()) as ChainOverview;
  expect(overview.centres.map((row) => row.centreId)).toEqual([null, centre.id]);
  const [own, other] = overview.centres;
  expect(other?.error).toBeNull();
  expect(other?.summary).toEqual(own?.summary ?? null);
  expect(overview.totals.centres).toBe(2);
  expect(overview.totals.appointments).toBe(2 * (own?.summary?.appointments ?? 0));
  expect(overview.totals.revenueCents).toBe(2 * (own?.summary?.revenueCents ?? 0));

  const actions = (await t.db.select().from(auditLog)).map((row) => row.action);
  expect(actions).toContain("chain.centre_added");
});

test("a key without the chain permission is refused, and a revoked one shows as refused", async () => {
  const catalogOnly = await key(["catalog:read"]);
  expect((await add("https://centro2.example", catalogOnly.secret)).status).toBe(400);
  const res = await t.app.request("/integrations/v1/chain/summary?from=2026-03-01&to=2026-03-02", {
    headers: { authorization: `Bearer ${catalogOnly.secret}` },
  });
  expect(res.status).toBe(403);

  const chain = await key(["chain:read"]);
  expect((await add("https://centro2.example", chain.secret)).status).toBe(201);
  expect(
    (await json(t.app, `/admin/api-keys/${chain.id}`, "DELETE", undefined, owner)).status,
  ).toBe(204);
  const overview = (await (
    await json(
      t.app,
      "/admin/chain/overview?from=2026-03-01&to=2026-03-02",
      "GET",
      undefined,
      owner,
    )
  ).json()) as ChainOverview;
  expect(overview.centres[1]).toMatchObject({ error: "rejected", summary: null });
  expect(overview.totals.centres).toBe(1);
  const [stored] = await t.db.select().from(chainCentre);
  expect(stored?.lastError).toBe("rejected");
});

test("private, plain http and own addresses are never read; staff cannot manage the chain", async () => {
  const { secret } = await key(["chain:read"]);
  expect((await add("https://intranet.example", secret)).status).toBe(400);
  expect((await add("http://centro2.example", secret)).status).toBe(400);
  expect((await add("https://localhost:3000", secret)).status).toBe(400);
  expect(fetched).toEqual([]);
  const staff = (await actor(t, "staff", "staff@example.com")).cookie;
  expect((await add("https://centro2.example", secret, staff)).status).toBe(403);
  expect((await json(t.app, "/admin/chain/centres", "GET", undefined, staff)).status).toBe(403);
});

test("what a centre shares holds totals only", async () => {
  const { secret } = await key(["chain:read"]);
  const res = await t.app.request("/integrations/v1/chain/summary?from=2026-03-01&to=2026-03-31", {
    headers: { authorization: `Bearer ${secret}` },
  });
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(chainCentreSummarySchema.strict().safeParse(body).success).toBe(true);
});

test("the booking page offers the linked centres the owner chooses", async () => {
  const { secret } = await key(["chain:read"]);
  const centre = (await (await add("https://centro2.example", secret)).json()) as ChainCentre;
  expect(centre.scopes).toEqual(["chain:read"]);
  expect(centre.showInBooking).toBe(true);

  const listed = await (await t.app.request("/salon/chain")).json();
  expect(listed).toEqual({
    centres: [{ name: "Centro 2", address: null, bookingUrl: "https://centro2.example/book" }],
  });

  const hidden = await json(
    t.app,
    `/admin/chain/centres/${centre.id}`,
    "PATCH",
    { showInBooking: false },
    owner,
  );
  expect(((await hidden.json()) as ChainCentre).showInBooking).toBe(false);
  expect(await (await t.app.request("/salon/chain")).json()).toEqual({ centres: [] });

  const refreshed = await json(t.app, "/admin/chain/centres/refresh", "POST", undefined, owner);
  expect(refreshed.status).toBe(200);
  expect(fetched.at(-1)).toBe("https://centro2.example/api/integrations/v1/chain/hello");
});

test("an owner opens another centre without signing in again, once per pass", async () => {
  const readOnly = await key(["chain:read"]);
  const first = (await (
    await add("https://centro2.example", readOnly.secret)
  ).json()) as ChainCentre;
  const refused = await json(t.app, `/admin/chain/centres/${first.id}/sign-in`, "POST", {}, owner);
  expect(refused.status).toBe(403);
  await json(t.app, `/admin/chain/centres/${first.id}`, "DELETE", undefined, owner);

  const { secret } = await key(["chain:read", "chain:sign-in"]);
  const centre = (await (await add("https://centro2.example", secret)).json()) as ChainCentre;
  expect(centre.scopes).toEqual(["chain:read", "chain:sign-in"]);
  const res = await json(t.app, `/admin/chain/centres/${centre.id}/sign-in`, "POST", {}, owner);
  expect(res.status).toBe(200);
  const pass = (await res.json()) as { ticket: string; enterUrl: string };
  expect(pass.enterUrl).toBe("https://centro2.example/api/chain/enter");

  const enter = () =>
    t.app.request("/chain/enter", {
      method: "POST",
      headers: {
        origin: "https://centro1.example",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ ticket: pass.ticket }).toString(),
    });
  const entered = await enter();
  expect(entered.status).toBe(303);
  expect(entered.headers.get("location")).toBe("/admin");
  expect(entered.headers.getSetCookie().join(";")).toContain("session_token");
  const again = await enter();
  expect(again.headers.get("location")).toBe("/sign-in");
  expect(again.headers.getSetCookie()).toEqual([]);
});
