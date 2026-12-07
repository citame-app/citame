import { chainCentreInputSchema, chainQuerySchema, idSchema } from "@sob/contracts";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { AppDeps } from "../../app";
import type { AppEnv } from "../../auth/principal";
import { parseOrThrow, readJson } from "../../http";
import { addCentre, type ChainDeps, chainOverview, listCentres, removeCentre } from "./service";

export function chainDeps({
  db,
  config,
  chainFetch,
  chainLookup,
  now = () => new Date(),
}: AppDeps): ChainDeps {
  return {
    db,
    secret: config.auth.secret,
    now,
    ownOrigin: config.auth.baseURL,
    fetch: chainFetch,
    lookup: chainLookup,
  };
}

/** Owner-only, mounted at `/admin/chain`. */
export function chainAdminRoutes(app: AppDeps) {
  const deps = chainDeps(app);
  return new Hono<AppEnv>()
    .use("*", async (c, next) => {
      c.header("Cache-Control", "private, no-store");
      await next();
    })
    .get("/centres", async (c) => c.json(await listCentres(deps, c.get("principal"))))
    .post("/centres", bodyLimit({ maxSize: 4096 }), async (c) => {
      const input = parseOrThrow(chainCentreInputSchema, await readJson(c));
      return c.json(await addCentre(deps, c.get("principal"), input), 201);
    })
    .delete("/centres/:id", async (c) => {
      await removeCentre(deps, c.get("principal"), parseOrThrow(idSchema, c.req.param("id")));
      return c.body(null, 204);
    })
    .get("/overview", async (c) => {
      const query = parseOrThrow(chainQuerySchema, c.req.query());
      return c.json(await chainOverview(deps, c.get("principal"), query));
    });
}
