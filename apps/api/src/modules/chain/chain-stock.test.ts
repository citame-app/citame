import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import type { ChainCentre, ChainShipment } from "@sob/contracts";
import { chainStockArrival, retailProduct, stockMovement, user } from "@sob/db";
import { eq } from "drizzle-orm";
import type { Hono } from "hono";
import { type ApiTest, actor, json, seedFixtures, setupApiTest } from "../../../test/helpers";
import { deliverDueShipments } from "./stock";

/**
 * The receiving centre is this same app: products match themselves by SKU, so a delivered
 * shipment leaves the stock where it was, with one movement out and one in.
 */
let t: ApiTest;
let owner: string;
let mode: "ok" | "down" | "unknown";
let clock: Date;

const lookup = async () => ["93.184.216.34"];
async function remote(url: string, init?: RequestInit) {
  if (mode === "down") throw new Error("ECONNREFUSED");
  const { pathname, search } = new URL(url);
  let body = init?.body;
  if (mode === "unknown" && typeof body === "string" && pathname.endsWith("stock-arrivals")) {
    const parsed = JSON.parse(body) as { lines: { sku: string; barcode: string | null }[] };
    body = JSON.stringify({
      ...parsed,
      lines: parsed.lines.map((line) => ({ ...line, sku: "NOPE", barcode: null })),
    });
  }
  return (t.app as Hono).request(`${pathname.replace(/^\/api/, "")}${search}`, { ...init, body });
}

beforeAll(async () => {
  t = await setupApiTest({
    dbSuffix: "chainstock",
    deps: { now: () => clock, chainLookup: lookup, chainFetch: remote },
  });
});
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  await t.reset();
  await seedFixtures(t.db);
  owner = (await actor(t, "owner", "owner@example.com")).cookie;
  await t.db.update(user).set({ emailVerified: true });
  mode = "ok";
  clock = new Date("2026-03-02T12:00:00Z");
});

async function product(openingStock: number) {
  const res = await json(
    t.app,
    "/admin/inventory/products",
    "POST",
    { name: "Tinte castaño", priceCents: 900, openingStock, idempotencyKey: crypto.randomUUID() },
    owner,
  );
  expect(res.status, await res.clone().text()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

async function centre() {
  const res = await json(
    t.app,
    "/admin/api-keys",
    "POST",
    { name: "Cadena", scopes: ["chain:stock"] },
    owner,
  );
  const { secret } = (await res.json()) as { secret: string };
  const added = await json(
    t.app,
    "/admin/chain/centres",
    "POST",
    { name: "Centro 2", url: "https://centro2.example", apiKey: secret },
    owner,
  );
  expect(added.status).toBe(201);
  return (await added.json()) as ChainCentre;
}

const send = (centreId: string, productId: string, quantity: number, key = crypto.randomUUID()) =>
  json(
    t.app,
    "/admin/chain/shipments",
    "POST",
    { centreId, lines: [{ productId, quantity }], idempotencyKey: key },
    owner,
  );

const stock = async (id: string) =>
  (await t.db.select().from(retailProduct).where(eq(retailProduct.id, id)))[0]?.stockOnHand;

test("stock sent to another centre leaves here and arrives there once", async () => {
  const dye = await product(5);
  const { id: centreId } = await centre();
  expect((await send(centreId, dye, 6)).status).toBe(409);
  const key = crypto.randomUUID();
  const res = await send(centreId, dye, 2, key);
  expect(res.status, await res.clone().text()).toBe(201);
  const shipment = (await res.json()) as ChainShipment;
  expect(shipment.status).toBe("delivered");
  const reasons = (await t.db.select().from(stockMovement).where(eq(stockMovement.productId, dye)))
    .map((row) => `${row.kind}:${row.quantityDelta}:${row.reason}`)
    .sort();
  expect(reasons).toContain("consume:-2:Sent to Centro 2");
  expect(reasons.some((reason) => reason.startsWith("receive:2:Received from "))).toBe(true);
  expect(await stock(dye)).toBe(5);
  // Submitting the same form again does not send twice.
  expect(((await (await send(centreId, dye, 2, key)).json()) as ChainShipment).id).toBe(
    shipment.id,
  );
  expect(await t.db.select().from(chainStockArrival)).toHaveLength(1);
});

test("an unknown product fails the shipment, and cancelling it puts the units back", async () => {
  const dye = await product(5);
  const { id: centreId } = await centre();
  mode = "unknown";
  const shipment = (await (await send(centreId, dye, 3)).json()) as ChainShipment;
  expect(shipment.status).toBe("failed");
  expect(shipment.lastError).toBe("unknown_products:Tinte castaño");
  expect(await stock(dye)).toBe(2);
  mode = "ok";
  const cancelled = await json(
    t.app,
    `/admin/chain/shipments/${shipment.id}/cancel`,
    "POST",
    {},
    owner,
  );
  expect(cancelled.status).toBe(200);
  expect(((await cancelled.json()) as ChainShipment).status).toBe("cancelled");
  expect(await stock(dye)).toBe(5);
});

test("a centre that does not answer gets the shipment later, and it cannot be cancelled meanwhile", async () => {
  const dye = await product(5);
  const { id: centreId } = await centre();
  mode = "down";
  const shipment = (await (await send(centreId, dye, 1)).json()) as ChainShipment;
  expect(shipment.status).toBe("pending");
  const refused = await json(
    t.app,
    `/admin/chain/shipments/${shipment.id}/cancel`,
    "POST",
    {},
    owner,
  );
  expect(refused.status).toBe(409);

  mode = "ok";
  const deps = { db: t.db, secret: t.config.auth.secret, now: () => clock, fetch: remote, lookup };
  expect(await deliverDueShipments(deps)).toBe(0);
  clock = new Date(clock.getTime() + 61_000);
  expect(await deliverDueShipments(deps)).toBe(1);
  const list = await json(t.app, "/admin/chain/shipments", "GET", undefined, owner);
  const [delivered] = ((await list.json()) as { shipments: ChainShipment[] }).shipments;
  expect(delivered?.status).toBe("delivered");
  expect(await stock(dye)).toBe(5);
});
