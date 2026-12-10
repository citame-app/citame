import type { StaffPermissions, UserRole } from "@sob/contracts";
import { useQuery } from "@tanstack/react-query";
import { Link, type LinkProps, useNavigate } from "@tanstack/react-router";
import { type KeyboardEvent, useDeferredValue, useEffect, useId, useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "~/components/ui/dialog";
import { SearchIcon } from "~/components/ui/icons";
import type { TranslationKey } from "~/i18n";
import { useI18n } from "~/i18n/react";
import { adminServicesQuery, adminStaffQuery } from "~/lib/admin-queries";
import { api } from "~/lib/api/instance";
import { formatMoney } from "~/lib/format";
import { adminNavFor } from "./nav";

const LIMIT = 5;
const DAY_MS = 86_400_000;

function folded(text: string) {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

function matches(text: string | null | undefined, query: string) {
  return Boolean(text) && folded(text ?? "").includes(query);
}

/** One row of the palette: where it goes and what it shows. */
export type SearchItem = {
  key: string;
  title: string;
  detail?: string;
  /** Typed loosely so one list can mix routes; every target is an admin route. */
  link: { to: string; params?: Record<string, string>; search?: Record<string, unknown> };
};
type SearchGroup = { id: string; title: string; items: SearchItem[] };

/** ⌘K / Ctrl+K palette: sections, clients, appointments, services, products, team, passes and gift cards. */
export function GlobalSearch({
  access,
  role = "owner",
  accessPreset,
}: {
  access: StaffPermissions | undefined;
  role?: UserRole;
  accessPreset?: Parameters<typeof adminNavFor>[1];
}) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [cursor, setCursor] = useState(0);
  const deferred = useDeferredValue(text);
  const raw = deferred.trim();
  const query = folded(raw);
  const active = open && query.length >= 2;

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((current) => !current);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const clients = useQuery({
    queryKey: ["admin", "global-search", "clients", query],
    queryFn: ({ signal }) =>
      api().admin.clients.list({ search: raw, page: 1, pageSize: LIMIT }, signal),
    enabled: active && Boolean(access?.clients),
    staleTime: 30_000,
  });
  const services = useQuery({ ...adminServicesQuery, enabled: open });
  const staff = useQuery({ ...adminStaffQuery, enabled: open });
  const products = useQuery({
    queryKey: ["admin", "global-search", "products", query],
    queryFn: ({ signal }) => api().inventory.list({ search: raw, pageSize: LIMIT }, signal),
    enabled: active && Boolean(access?.readInventory),
    staleTime: 30_000,
  });
  const passes = useQuery({
    queryKey: ["admin", "global-search", "passes", query],
    queryFn: () => api().passes.list("admin", 1, raw),
    enabled: active && Boolean(access?.commerce),
    staleTime: 30_000,
  });
  const plans = useQuery({
    queryKey: ["passes", "catalog", false],
    queryFn: () => api().passes.plans(false),
    enabled: open && Boolean(access?.commerce),
    staleTime: 60_000,
  });
  const giftCards = useQuery({
    queryKey: ["admin", "global-search", "gift-cards", query],
    queryFn: () => api().giftCards.list("admin", 1, raw),
    enabled: active && Boolean(access?.commerce),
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

  const when = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  const money = (cents: number) => formatMoney(cents, "EUR", locale);

  const sections: SearchItem[] = adminNavFor(role, accessPreset)
    .map((item) => ({
      key: `section:${item.section}`,
      title: t(`admin.nav.${item.section}` as TranslationKey),
      link: { to: item.to },
    }))
    .filter((item) => !query || matches(item.title, query));

  const clientRows = active ? (clients.data?.clients ?? []) : [];
  const clientNames = new Map(clientRows.map((client) => [client.id, client.name]));
  const groups: SearchGroup[] = [
    {
      id: "sections",
      title: t("globalSearch.sections"),
      items: query ? sections.slice(0, 3) : sections,
    },
    {
      id: "clients",
      title: t("globalSearch.clients"),
      items: clientRows.map((client) => ({
        key: `client:${client.id}`,
        title: client.name,
        detail: client.phone ?? client.email ?? undefined,
        link: { to: "/admin/clients/$id", params: { id: client.id } },
      })),
    },
    {
      id: "appointments",
      title: t("globalSearch.appointments"),
      items: active
        ? (upcoming.data?.appointments ?? [])
            .filter(
              (appointment) =>
                appointment.status !== "cancelled" &&
                (clientNames.has(appointment.clientId) ||
                  matches(appointment.attendee?.name, query) ||
                  appointment.services.some((service) => matches(service.name, query))),
            )
            .slice(0, LIMIT)
            .map((appointment) => ({
              key: `appointment:${appointment.id}`,
              title:
                appointment.attendee?.name ??
                clientNames.get(appointment.clientId) ??
                appointment.services.map((service) => service.name).join(", "),
              detail: when.format(new Date(appointment.startsAt)),
              link: {
                to: "/admin/calendar",
                search: { date: appointment.startsAt.slice(0, 10), appointment: appointment.id },
              },
            }))
        : [],
    },
    {
      id: "services",
      title: t("globalSearch.services"),
      items: active
        ? (services.data ?? [])
            .filter((service) => matches(service.name, query))
            .slice(0, LIMIT)
            .map((service) => ({
              key: `service:${service.id}`,
              title: service.name,
              detail: money(service.priceCents),
              link: access?.editCatalog
                ? { to: "/admin/services", search: { service: service.id } }
                : { to: "/admin/services" },
            }))
        : [],
    },
    {
      id: "products",
      title: t("globalSearch.products"),
      items: active
        ? (products.data?.products ?? []).map((product) => ({
            key: `product:${product.id}`,
            title: product.name,
            detail: product.sku ?? undefined,
            link: { to: "/admin/commerce", search: { view: "inventory", product: product.id } },
          }))
        : [],
    },
    {
      id: "staff",
      title: t("globalSearch.staff"),
      items: active
        ? (staff.data ?? [])
            .filter(
              (member) =>
                matches(member.displayName, query) || matches(member.jobTitle ?? null, query),
            )
            .slice(0, LIMIT)
            .map((member) => ({
              key: `staff:${member.id}`,
              title: member.displayName,
              detail: member.active
                ? (member.jobTitle ?? undefined)
                : t("globalSearch.staffInactive"),
              link: access?.editSchedules
                ? { to: "/admin/staff", search: { member: member.id } }
                : { to: "/admin/staff" },
            }))
        : [],
    },
    {
      id: "passes",
      title: t("globalSearch.passes"),
      items: active
        ? [
            ...(passes.data?.passes ?? []).slice(0, LIMIT).map((pass) => ({
              key: `pass:${pass.id}`,
              title: pass.clientName ? `${pass.name} · ${pass.clientName}` : pass.name,
              detail: t(
                pass.status === "active"
                  ? "globalSearch.passActive"
                  : pass.status === "pending"
                    ? "globalSearch.passPending"
                    : "globalSearch.passEnded",
              ),
              link: { to: "/admin/clients/$id", params: { id: pass.clientId } },
            })),
            ...(plans.data?.plans ?? [])
              .filter((plan) => plan.active && matches(plan.name, query))
              .slice(0, 3)
              .map((plan) => ({
                key: `plan:${plan.id}`,
                title: plan.name,
                detail: `${t(plan.kind === "package" ? "globalSearch.planPackage" : "globalSearch.planMembership")} · ${money(plan.priceCents)}`,
                link: {
                  to: "/admin/commerce",
                  search: {
                    view: "rewards",
                    rewardsTab: plan.kind === "package" ? "packages" : "memberships",
                  },
                },
              })),
          ]
        : [],
    },
    {
      id: "gift-cards",
      title: t("globalSearch.giftCards"),
      items: active
        ? (giftCards.data?.cards ?? []).slice(0, LIMIT).map((card) => ({
            key: `gift:${card.id}`,
            title: card.label,
            detail: t("globalSearch.giftBalance", { amount: money(card.availableCents) }),
            link: { to: "/admin/commerce", search: { view: "rewards", giftCard: card.id } },
          }))
        : [],
    },
  ].filter((group) => group.items.length > 0);

  const items = groups.flatMap((group) => group.items);
  const current = Math.min(cursor, Math.max(items.length - 1, 0));
  const loading =
    active && [clients, products, passes, giftCards, upcoming].some((result) => result.isFetching);
  const empty = active && !loading && items.length === 0;

  // A new query starts again from the first result.
  // biome-ignore lint/correctness/useExhaustiveDependencies: query is the trigger, not a value read
  useEffect(() => setCursor(0), [query]);
  useEffect(() => {
    if (!open) return;
    document.getElementById(`${listId}-${current}`)?.scrollIntoView({ block: "nearest" });
  }, [current, open, listId]);

  const close = () => {
    setOpen(false);
    setText("");
  };
  const go = (item: SearchItem) => {
    close();
    void navigate(item.link as Parameters<typeof navigate>[0]);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (items.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setCursor((current + 1) % items.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setCursor((current - 1 + items.length) % items.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const item = items[current];
      if (item) go(item);
    }
  };

  let index = -1;
  return (
    <>
      <button
        type="button"
        className="calendar-account-trigger"
        aria-label={t("globalSearch.open")}
        aria-keyshortcuts="Control+K Meta+K"
        title={t("globalSearch.shortcut")}
        onClick={() => setOpen(true)}
      >
        <SearchIcon />
      </button>
      <Dialog open={open} onOpenChange={(value) => (value ? setOpen(true) : close())}>
        <DialogContent closeLabel={t("globalSearch.close")} className="global-search sm:max-w-xl">
          <div className="flex flex-col gap-3 p-4 sm:p-6">
            <DialogTitle className="sr-only">{t("globalSearch.title")}</DialogTitle>
            <div className="global-search-field">
              <SearchIcon aria-hidden />
              <input
                type="search"
                role="combobox"
                autoFocus
                value={text}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={onKeyDown}
                placeholder={t("globalSearch.placeholder")}
                aria-label={t("globalSearch.title")}
                aria-expanded={items.length > 0}
                aria-controls={listId}
                aria-autocomplete="list"
                aria-activedescendant={items.length > 0 ? `${listId}-${current}` : undefined}
                autoComplete="off"
                spellCheck={false}
              />
              <kbd aria-hidden>Esc</kbd>
            </div>
            <div
              id={listId}
              role="listbox"
              aria-label={t("globalSearch.results")}
              className="flex max-h-[min(60dvh,32rem)] flex-col gap-4 overflow-y-auto"
            >
              {groups.map((group) => (
                // biome-ignore lint/a11y/useSemanticElements: an ARIA listbox group, not a fieldset
                <div key={group.id} role="group" aria-labelledby={`${listId}-${group.id}`}>
                  <p
                    id={`${listId}-${group.id}`}
                    className="px-3 pb-1 text-xs font-semibold tracking-wide text-muted uppercase"
                  >
                    {group.title}
                  </p>
                  {group.items.map((item) => {
                    index += 1;
                    const position = index;
                    return (
                      <Link
                        key={item.key}
                        {...(item.link as LinkProps)}
                        id={`${listId}-${position}`}
                        role="option"
                        aria-selected={position === current}
                        tabIndex={-1}
                        className="global-search-row"
                        onMouseMove={() => setCursor(position)}
                        onClick={close}
                      >
                        <span className="font-medium">{item.title}</span>
                        {item.detail && <span className="text-sm text-muted">{item.detail}</span>}
                      </Link>
                    );
                  })}
                </div>
              ))}
            </div>
            <p className="text-sm text-muted" aria-live="polite">
              {loading
                ? t("globalSearch.loading")
                : empty
                  ? t("globalSearch.empty")
                  : !active && query.length > 0
                    ? t("globalSearch.hint")
                    : ""}
            </p>
            <p className="global-search-keys" aria-hidden>
              <span>
                <kbd>↑</kbd>
                <kbd>↓</kbd> {t("globalSearch.keysMove")}
              </span>
              <span>
                <kbd>↵</kbd> {t("globalSearch.keysOpen")}
              </span>
              <span>
                <kbd>Ctrl</kbd>
                <kbd>K</kbd> {t("globalSearch.keysToggle")}
              </span>
            </p>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
