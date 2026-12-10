import type { StaffPermissions } from "@sob/contracts";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "~/components/ui/dialog";
import { SearchIcon } from "~/components/ui/icons";
import { useI18n } from "~/i18n/react";
import { adminServicesQuery } from "~/lib/admin-queries";
import { api } from "~/lib/api/instance";

const LIMIT = 5;
const DAY_MS = 86_400_000;

function matches(text: string | null | undefined, query: string) {
  if (!text) return false;
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .includes(query);
}

function normalized(query: string) {
  return query
    .trim()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/** Admin-wide search: clients, upcoming appointments, services and products, opened with ⌘K / Ctrl+K. */
export function GlobalSearch({ access }: { access: StaffPermissions | undefined }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const deferred = useDeferredValue(text);
  const query = normalized(deferred);
  const active = open && query.length >= 2;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const clients = useQuery({
    queryKey: ["admin", "global-search", "clients", query],
    queryFn: ({ signal }) =>
      api().admin.clients.list({ search: deferred.trim(), page: 1, pageSize: LIMIT }, signal),
    enabled: active && Boolean(access?.clients),
    staleTime: 30_000,
  });
  const services = useQuery({ ...adminServicesQuery, enabled: open });
  const products = useQuery({
    queryKey: ["admin", "global-search", "products", query],
    queryFn: ({ signal }) =>
      api().inventory.list({ search: deferred.trim(), pageSize: LIMIT }, signal),
    enabled: active && Boolean(access?.readInventory),
    staleTime: 30_000,
  });
  const upcoming = useQuery({
    queryKey: ["admin", "global-search", "appointments"],
    queryFn: () => {
      const from = new Date();
      return api().appointments.list({
        from: from.toISOString(),
        to: new Date(from.getTime() + 30 * DAY_MS).toISOString(),
        pageSize: 200,
      });
    },
    enabled: active && Boolean(access?.clients),
    staleTime: 60_000,
  });

  const clientRows = clients.data?.clients ?? [];
  const clientNames = new Map(clientRows.map((client) => [client.id, client.name]));
  const serviceRows = active
    ? (services.data ?? []).filter((service) => matches(service.name, query)).slice(0, LIMIT)
    : [];
  const productRows = products.data?.products ?? [];
  const appointmentRows = active
    ? (upcoming.data?.appointments ?? [])
        .filter(
          (appointment) =>
            appointment.status !== "cancelled" &&
            (clientNames.has(appointment.clientId) ||
              matches(appointment.attendee?.name, query) ||
              appointment.services.some((service) => matches(service.name, query))),
        )
        .slice(0, LIMIT)
    : [];
  const loading = active && (clients.isFetching || products.isFetching || upcoming.isFetching);
  const empty =
    active &&
    !loading &&
    clientRows.length + serviceRows.length + productRows.length + appointmentRows.length === 0;
  const close = () => setOpen(false);
  const when = new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <>
      <button
        type="button"
        className="calendar-account-trigger"
        aria-label={t("globalSearch.open")}
        title={t("globalSearch.shortcut")}
        onClick={() => setOpen(true)}
      >
        <SearchIcon />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent closeLabel={t("globalSearch.close")} className="sm:max-w-lg">
          <div className="flex flex-col gap-3 p-6">
            <DialogTitle>{t("globalSearch.title")}</DialogTitle>
            <input
              type="search"
              autoFocus
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder={t("globalSearch.placeholder")}
              aria-label={t("globalSearch.placeholder")}
              className="h-11 w-full rounded-md border border-line bg-surface px-3"
            />
            <div className="flex max-h-[60dvh] flex-col gap-4 overflow-y-auto" aria-live="polite">
              {!active && <p className="text-sm text-muted">{t("globalSearch.hint")}</p>}
              {loading && <p className="text-sm text-muted">{t("globalSearch.loading")}</p>}
              {empty && <p className="text-sm text-muted">{t("globalSearch.empty")}</p>}
              {clientRows.length > 0 && (
                <SearchGroup title={t("globalSearch.clients")}>
                  {clientRows.map((client) => (
                    <li key={client.id}>
                      <Link
                        to="/admin/clients/$id"
                        params={{ id: client.id }}
                        onClick={close}
                        className="global-search-row"
                      >
                        <span className="font-medium">{client.name}</span>
                        <span className="text-sm text-muted">{client.phone ?? client.email}</span>
                      </Link>
                    </li>
                  ))}
                </SearchGroup>
              )}
              {appointmentRows.length > 0 && (
                <SearchGroup title={t("globalSearch.appointments")}>
                  {appointmentRows.map((appointment) => (
                    <li key={appointment.id}>
                      <Link
                        to="/admin/calendar"
                        search={{
                          date: appointment.startsAt.slice(0, 10),
                          appointment: appointment.id,
                        }}
                        onClick={close}
                        className="global-search-row"
                      >
                        <span className="font-medium">
                          {appointment.attendee?.name ??
                            clientNames.get(appointment.clientId) ??
                            appointment.services.map((service) => service.name).join(", ")}
                        </span>
                        <span className="text-sm text-muted">
                          {when.format(new Date(appointment.startsAt))}
                        </span>
                      </Link>
                    </li>
                  ))}
                </SearchGroup>
              )}
              {serviceRows.length > 0 && (
                <SearchGroup title={t("globalSearch.services")}>
                  {serviceRows.map((service) => (
                    <li key={service.id}>
                      <Link
                        to="/admin/services"
                        search={{ service: service.id }}
                        onClick={close}
                        className="global-search-row"
                      >
                        <span className="font-medium">{service.name}</span>
                      </Link>
                    </li>
                  ))}
                </SearchGroup>
              )}
              {productRows.length > 0 && (
                <SearchGroup title={t("globalSearch.products")}>
                  {productRows.map((product) => (
                    <li key={product.id}>
                      <Link
                        to="/admin/commerce"
                        search={{ view: "inventory", inventoryTab: "products" }}
                        onClick={close}
                        className="global-search-row"
                      >
                        <span className="font-medium">{product.name}</span>
                        <span className="text-sm text-muted">{product.sku}</span>
                      </Link>
                    </li>
                  ))}
                </SearchGroup>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function SearchGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">{title}</h3>
      <ul className="flex flex-col">{children}</ul>
    </section>
  );
}
