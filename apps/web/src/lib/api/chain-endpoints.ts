import {
  type ChainCentreInput,
  chainCentreListSchema,
  chainCentreSchema,
  chainOverviewSchema,
} from "@sob/contracts";
import { z } from "zod";
import type { ApiClient } from "./client";

export const chainKey = ["admin", "chain"] as const;
export const chainCentresKey = [...chainKey, "centres"] as const;
export const chainOverviewKey = (from: string, to: string) =>
  [...chainKey, "overview", from, to] as const;

export function chainEndpoints(client: ApiClient) {
  return {
    centres: (signal?: AbortSignal) =>
      client.get("/admin/chain/centres", chainCentreListSchema, { signal }),
    addCentre: (input: ChainCentreInput) =>
      client.post("/admin/chain/centres", input, chainCentreSchema),
    removeCentre: (id: string) => client.delete(`/admin/chain/centres/${id}`, z.null()),
    overview: (range: { from: string; to: string }, signal?: AbortSignal) =>
      client.get("/admin/chain/overview", chainOverviewSchema, { query: range, signal }),
  };
}
