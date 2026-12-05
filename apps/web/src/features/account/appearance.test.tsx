import { afterEach, expect, mock, test } from "bun:test";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderApp } from "../../../test/render";
import { ThemePicker } from "./appearance";

const fetchBefore = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = fetchBefore;
});

test("offers every theme, marks the current one and saves the choice", async () => {
  const sent: unknown[] = [];
  globalThis.fetch = mock(async (url: string | URL | Request, init?: RequestInit) => {
    sent.push([init?.method, new URL(String(url), "http://localhost").pathname, init?.body]);
    return Response.json(JSON.parse(String(init?.body)));
  }) as unknown as typeof fetch;
  const chosen: string[] = [];
  renderApp(<ThemePicker themeId="citame" onChange={(id) => chosen.push(id)} />);

  expect(screen.getAllByRole("radio")).toHaveLength(5);
  expect(screen.getByRole("radio", { name: "Citame" })).toBeChecked();
  fireEvent.click(screen.getByRole("radio", { name: "Midnight" }));
  await waitFor(() => expect(chosen).toEqual(["medianoche"]));
  expect(sent).toEqual([["PUT", "/api/me/appearance", '{"themeId":"medianoche"}']]);
});

test("a failed save keeps the current theme and says so", async () => {
  globalThis.fetch = mock(
    async () => new Response("{}", { status: 500 }),
  ) as unknown as typeof fetch;
  const chosen: string[] = [];
  renderApp(<ThemePicker themeId="citame" onChange={(id) => chosen.push(id)} />);
  fireEvent.click(screen.getByRole("radio", { name: "Sage" }));
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(chosen).toEqual([]);
  expect(screen.getByRole("radio", { name: "Citame" })).toBeChecked();
});
