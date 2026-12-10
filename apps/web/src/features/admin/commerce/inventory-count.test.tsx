import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderApp } from "../../../../test/render";
import { InventoryCount } from "./inventory-count";

const realFetch = globalThis.fetch;
const serum = "0198f5a0-7b1c-7000-8000-000000000100";
const mask = "0198f5a0-7b1c-7000-8000-000000000101";
const photo = "0198f5a0-7b1c-7000-8000-000000000900";
const backRoom = "0198f5a0-7b1c-7000-8000-000000000300";
let moves: { path: string; body: Record<string, unknown> }[];
let stockQueries: URLSearchParams[];
let refuse: Set<string>;
let maskOnHand: number;

const balances = () => [
  {
    productId: serum,
    sku: "SERUM",
    name: "Repair serum",
    photoVersion: photo,
    active: true,
    version: 4,
    onHand: 5,
    reserved: 1,
  },
  {
    productId: mask,
    sku: "MASK",
    name: "Hydrating mask",
    active: true,
    version: 2,
    onHand: maskOnHand,
    reserved: 0,
  },
];

beforeEach(() => {
  moves = [];
  stockQueries = [];
  refuse = new Set();
  maskOnHand = 3;
  globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const path = url.pathname;
    if (init?.method === "POST" && path.endsWith("/movements")) {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      moves.push({ path, body });
      const productId = path.split("/").at(-2) ?? "";
      if (refuse.has(productId)) {
        maskOnHand = 4;
        return Response.json(
          { error: { code: "version_conflict", message: "Stock changed" } },
          { status: 409 },
        );
      }
      return Response.json({
        id: productId,
        name: "Counted product",
        sku: "COUNTED",
        barcode: null,
        description: null,
        priceCents: 2000,
        currency: "EUR",
        taxBasisPoints: 2100,
        unitLabel: "unit",
        storageLocation: null,
        active: true,
        stockOnHand: Number(body.quantity),
        stockReserved: 0,
        available: Number(body.quantity),
        lowStockThreshold: 0,
        lowStock: false,
        version: 9,
        inventoryGeneration: "reviewed",
        createdAt: "2026-03-09T12:00:00.000Z",
        updatedAt: "2026-03-09T12:00:00.000Z",
      });
    }
    if (path.endsWith("/warehouses"))
      return Response.json({
        generation: "reviewed",
        warehouses: [
          { id: null, name: null, active: true, version: 0 },
          { id: backRoom, name: "Back room", active: true, version: 1 },
        ],
      });
    if (path.endsWith("/warehouse-stock")) {
      stockQueries.push(url.searchParams);
      const productId = url.searchParams.get("productId");
      const products = balances().filter((row) => !productId || row.productId === productId);
      return Response.json({
        warehouse: { id: null, name: null, active: true, version: 0 },
        products,
        generation: "reviewed",
        pagination: { page: 1, pageSize: 50, total: products.length },
      });
    }
    return Response.json({}, { status: 404 });
  }) as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("the count lists every active product of the warehouse with its photo", async () => {
  const { container } = renderApp(<InventoryCount userId="counter" onEditingChange={() => {}} />);
  await screen.findByText("Repair serum");
  expect(screen.getByText("Hydrating mask")).toBeVisible();
  const image = container.querySelector("img");
  expect(image?.getAttribute("src")).toBe(`/api/admin/inventory/products/${serum}/photo/${photo}`);
  expect(screen.getByText("SERUM · expected 5 · 1 reserved")).toBeVisible();
  const query = stockQueries[0];
  expect(query?.get("warehouseId")).toBe("main");
  expect(query?.get("includeEmpty")).toBe("1");
  expect(query?.get("activeOnly")).toBe("1");
});

test("only the lines that differ are recorded, as count movements of the chosen warehouse", async () => {
  const editing = mock((_: boolean) => {});
  renderApp(<InventoryCount userId="counter" onEditingChange={editing} />);
  fireEvent.change(await screen.findByLabelText("Units of Repair serum counted"), {
    target: { value: "5" },
  });
  expect(screen.getByText("Matches")).toBeVisible();
  fireEvent.change(screen.getByLabelText("Units of Hydrating mask counted"), {
    target: { value: "1" },
  });
  expect(screen.getByText("Difference −2")).toBeVisible();
  expect(screen.getByText("Counted: 2 · With a difference: 1")).toBeVisible();
  expect(editing).toHaveBeenLastCalledWith(true);
  fireEvent.click(screen.getByRole("button", { name: "Record count" }));
  await screen.findByText("Count recorded. Adjustments: 1.");
  expect(moves).toHaveLength(1);
  expect(moves[0]?.path).toBe(`/api/admin/inventory/products/${mask}/movements`);
  expect(moves[0]?.body).toMatchObject({
    kind: "count",
    warehouseId: "main",
    quantity: 1,
    reason: "Stock count",
    version: 2,
    generation: "reviewed",
    actorUserId: "counter",
  });
  await waitFor(() =>
    expect(screen.getByLabelText("Units of Hydrating mask counted")).toHaveValue(""),
  );
  expect(editing).toHaveBeenLastCalledWith(false);
});

test("a count below the reserved units cannot be saved", async () => {
  renderApp(<InventoryCount userId="counter" onEditingChange={() => {}} />);
  fireEvent.change(await screen.findByLabelText("Units of Repair serum counted"), {
    target: { value: "0" },
  });
  expect(screen.getByText("At least 1: they are reserved")).toBeVisible();
  expect(screen.getByRole("button", { name: "Record count" })).toBeDisabled();
});

test("a line whose stock changed keeps its count and shows the new balance to check", async () => {
  refuse.add(mask);
  renderApp(<InventoryCount userId="counter" onEditingChange={() => {}} />);
  fireEvent.change(await screen.findByLabelText("Units of Hydrating mask counted"), {
    target: { value: "1" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Record count" }));
  await screen.findByText("The stock changed while counting. Check this line and save again.");
  expect(screen.getByLabelText("Units of Hydrating mask counted")).toHaveValue("1");
  expect(screen.getByText("MASK · expected 4")).toBeVisible();
  expect(screen.getByText("Difference −3")).toBeVisible();
  const first = moves[0]?.body.idempotencyKey;
  refuse.clear();
  fireEvent.click(screen.getByRole("button", { name: "Record count" }));
  await waitFor(() => expect(moves).toHaveLength(2));
  expect(moves[1]?.body.idempotencyKey).not.toBe(first);
});
