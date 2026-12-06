import {
  fiscalInvoiceQuerySchema,
  fiscalRecipientSchema,
  idSchema,
  updateFiscalSettingsSchema,
} from "@sob/contracts";
import { Hono } from "hono";
import type { AppDeps } from "../../app";
import type { AppEnv } from "../../auth/principal";
import { parseOrThrow, readJson } from "../../http";
import {
  checkoutInvoices,
  type FiscalDeps,
  getFiscalSettings,
  issueFullInvoice,
  listInvoices,
  ownCheckoutInvoices,
  updateFiscalSettings,
} from "./service";

const id = (value: string | undefined) => parseOrThrow(idSchema, value);
const fiscalDeps = ({ db, now = () => new Date() }: AppDeps): FiscalDeps => ({ db, now });
const noStore = async (
  c: { header: (k: string, v: string) => void },
  next: () => Promise<void>,
) => {
  c.header("cache-control", "private, no-store");
  await next();
};

/** Mounted at `/admin/fiscal`. */
export function fiscalAdminRoutes(app: AppDeps) {
  const deps = fiscalDeps(app);
  return new Hono<AppEnv>()
    .use("*", noStore)
    .get("/settings", async (c) => c.json(await getFiscalSettings(deps, c.get("principal"))))
    .put("/settings", async (c) =>
      c.json(
        await updateFiscalSettings(
          deps,
          c.get("principal"),
          parseOrThrow(updateFiscalSettingsSchema, await readJson(c)),
        ),
      ),
    )
    .get("/invoices", async (c) =>
      c.json(
        await listInvoices(
          deps,
          c.get("principal"),
          parseOrThrow(fiscalInvoiceQuerySchema, c.req.query()),
        ),
      ),
    )
    .get("/checkouts/:id", async (c) =>
      c.json(await checkoutInvoices(deps, c.get("principal"), id(c.req.param("id")))),
    )
    .post("/checkouts/:id/full", async (c) =>
      c.json(
        await issueFullInvoice(
          deps,
          c.get("principal"),
          id(c.req.param("id")),
          parseOrThrow(fiscalRecipientSchema, await readJson(c)),
        ),
        201,
      ),
    );
}

/** Mounted at `/me/fiscal`. */
export function fiscalSelfRoutes(app: AppDeps) {
  const deps = fiscalDeps(app);
  return new Hono<AppEnv>()
    .use("*", noStore)
    .get("/checkouts/:id", async (c) =>
      c.json(await ownCheckoutInvoices(deps, c.get("principal"), id(c.req.param("id")))),
    );
}
