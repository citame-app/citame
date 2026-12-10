import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { permissionsFor } from "@sob/contracts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderApp } from "../../../test/render";
import { GlobalSearch } from "./global-search";

const realFetch = globalThis.fetch;
const ANA = "0198f5a0-7b1c-7000-8000-000000000201";
const BUYER = "0198f5a0-7b1c-7000-8000-000000000301";
const PASS = "0198f5a0-7b1c-7000-8000-000000000401";
const pass = {
  id: PASS,
  planId: PASS,
  clientId: BUYER,
  clientName: "Lucía Pérez",
  kind: "package",
  name: "Bono manicura",
  priceCents: 6000,
  currency: "EUR",
  includedUses: 5,
  discountBasisPoints: 0,
  serviceIds: [PASS],
  periodMonths: null,
  validityDays: null,
  timezone: "Europe/Madrid",
  status: "active",
  renewalMode: "manual",
  autoPayReady: false,
  cancelAtPeriodEnd: false,
  version: 1,
  periods: [],
  createdAt: "2026-11-01T12:00:00.000Z",
};
let searches: string[];

beforeEach(() => {
  searches = [];
  (globalThis as { __navigations?: unknown[] }).__navigations = [];
  globalThis.fetch = mock(async (input: string | URL | Request) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/api/admin/staff")
      return Response.json({
        staff: [{ id: ANA, displayName: "Ana Lucía", active: true, userId: "u1", serviceIds: [] }],
      });
    if (url.pathname === "/api/admin/passes") {
      searches.push(url.searchParams.get("search") ?? "");
      return Response.json({ passes: [pass], pagination: { page: 1, pageSize: 20, total: 1 } });
    }
    return new Response("{}", { status: 404 });
  }) as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const open = () => {
  renderApp(<GlobalSearch access={permissionsFor("owner")} role="owner" />, { locale: "es-ES" });
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  return screen.getByRole("combobox", { name: "Buscar" });
};

test("Ctrl+K opens the palette on the sections, which filter as you type", async () => {
  const input = open();
  const list = screen.getByRole("listbox", { name: "Resultados" });
  expect(within(list).getByRole("option", { name: "Agenda" })).toBeInTheDocument();
  fireEvent.change(input, { target: { value: "inform" } });
  await waitFor(() =>
    expect(
      within(list)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Informes"]),
  );
});

test("finds team members and a client's pass, and the arrow keys and Enter open a result", async () => {
  const input = open();
  fireEvent.change(input, { target: { value: "lucia" } });
  const member = await screen.findByRole("option", { name: /Ana Lucía/ });
  const sold = await screen.findByRole("option", { name: /Bono manicura · Lucía Pérez/ });
  expect(searches).toContain("lucia");
  expect(within(sold).getByText("En vigor")).toBeInTheDocument();
  expect(input.getAttribute("aria-activedescendant")).toBe(member.id);
  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(input.getAttribute("aria-activedescendant")).toBe(sold.id);
  expect(sold.getAttribute("aria-selected")).toBe("true");
  fireEvent.keyDown(input, { key: "Enter" });
  expect((globalThis as { __navigations?: unknown[] }).__navigations).toEqual([
    { to: "/admin/clients/$id", params: { id: BUYER } },
  ]);
  await waitFor(() => expect(screen.queryByRole("combobox")).toBeNull());
});
