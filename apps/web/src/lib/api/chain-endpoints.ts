import {
  type ChainCentreInput,
  type ChainCentreUpdate,
  chainCentreListSchema,
  chainCentreSchema,
  chainOverviewSchema,
  chainSignInSchema,
  publicChainSchema,
} from "@sob/contracts";
import { z } from "zod";
import type { ApiClient } from "./client";

export const chainKey = ["admin", "chain"] as const;
export const publicChainKey = ["salon", "chain"] as const;
export const chainCentresKey = [...chainKey, "centres"] as const;
export const chainOverviewKey = (from: string, to: string) =>
  [...chainKey, "overview", from, to] as const;

export function chainEndpoints(client: ApiClient) {
  return {
    centres: (signal?: AbortSignal) =>
      client.get("/admin/chain/centres", chainCentreListSchema, { signal }),
    addCentre: (input: ChainCentreInput) =>
      client.post("/admin/chain/centres", input, chainCentreSchema),
    updateCentre: (id: string, input: ChainCentreUpdate) =>
      client.patch(`/admin/chain/centres/${id}`, input, chainCentreSchema),
    refreshCentres: () => client.post("/admin/chain/centres/refresh", {}, chainCentreListSchema),
    publicCentres: (signal?: AbortSignal) =>
      client.get("/salon/chain", publicChainSchema, { signal }),
    signIn: (id: string) =>
      client.post(`/admin/chain/centres/${id}/sign-in`, {}, chainSignInSchema),
    removeCentre: (id: string) => client.delete(`/admin/chain/centres/${id}`, z.null()),
    overview: (range: { from: string; to: string }, signal?: AbortSignal) =>
      client.get("/admin/chain/overview", chainOverviewSchema, { query: range, signal }),
  };
}
