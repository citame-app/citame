import { messagePageSchema, messageThreadsSchema, type SendMessage } from "@sob/contracts";
import type { ApiClient } from "./client";

export const messagesQueryKey = ["messages"] as const;

export function messageEndpoints(client: ApiClient) {
  return {
    mine: (signal?: AbortSignal) => client.get("/me/messages", messagePageSchema, { signal }),
    sendMine: (input: SendMessage) => client.post("/me/messages", input, messagePageSchema),
    readMine: () => client.post("/me/messages/read", {}, messagePageSchema),
    threads: (query: { page: number; unread?: "1" }, signal?: AbortSignal) =>
      client.get("/admin/messages", messageThreadsSchema, { query, signal }),
    thread: (clientId: string, signal?: AbortSignal) =>
      client.get(`/admin/messages/${clientId}`, messagePageSchema, { signal }),
    reply: (clientId: string, input: SendMessage) =>
      client.post(`/admin/messages/${clientId}`, input, messagePageSchema),
    read: (clientId: string) =>
      client.post(`/admin/messages/${clientId}/read`, {}, messagePageSchema),
  };
}
