import { ApiError } from "@sob/api-client";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useState } from "react";
import { Button } from "~/components/ui/button";
import { TextField } from "~/components/ui/field";
import { SelectField } from "~/components/ui/select-field";
import { ErrorState, Skeleton, useOnline } from "~/components/ui/states";
import { useToast } from "~/components/ui/toast";
import { useI18n } from "~/i18n/react";
import { api } from "~/lib/api/instance";
import { useInventoryLiveRevision } from "../calendar/live-provider";
import { UnsavedGuard } from "../unsaved-guard";
import { useDebounced } from "../use-debounced";
import {
  type CountBalance,
  type CountedLine,
  countLineState,
  countMovements,
  summarizeCount,
} from "./stock-count";

const PAGE_SIZE = 50;
const REVIEW_CODES = ["version_conflict", "invalid_state", "sync_generation_changed"];

type SaveResult = { saved: number; changed: string[] };

/**
 * A physical stock count: every active product of one warehouse with its photo, the units the
 * system expects and a field for the units on the shelf. Saving records a count movement for each
 * line that differs; lines whose stock changed meanwhile stay to be checked again.
 */
export function InventoryCount({
  userId,
  onEditingChange,
}: {
  userId?: string;
  onEditingChange: (editing: boolean) => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const online = useOnline();
  const cache = useQueryClient();
  const liveRevision = useInventoryLiveRevision();
  const [warehouseId, setWarehouseId] = useState("main");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [lines, setLines] = useState<Map<string, CountedLine>>(() => new Map());
  const [changed, setChanged] = useState<Set<string>>(() => new Set());
  const [reason, setReason] = useState(() => t("inventory.count.defaultReason"));
  const term = useDebounced(search.trim(), 200);
  const dirty = lines.size > 0;
  useEffect(() => {
    onEditingChange(dirty);
    return () => onEditingChange(false);
  }, [dirty, onEditingChange]);

  const warehouses = useQuery({
    queryKey: ["inventory", "warehouses", liveRevision],
    placeholderData: keepPreviousData,
    queryFn: () => api().inventory.warehouses(),
  });
  const query = {
    warehouseId,
    search: term,
    page,
    pageSize: PAGE_SIZE,
    includeEmpty: "1" as const,
    activeOnly: "1" as const,
  };
  const stock = useQuery({
    queryKey: ["inventory", "warehouse-stock", query, liveRevision],
    queryFn: () => api().inventory.warehouseStock(query),
    placeholderData: keepPreviousData,
  });
  const summary = useMemo(() => summarizeCount(lines.values()), [lines]);

  const save = useMutation({
    mutationFn: async (): Promise<SaveResult> => {
      const generation = stock.data?.generation;
      if (!userId || !generation) throw new Error("The count could not be verified");
      const movements = countMovements(lines.values(), {
        warehouseId,
        reason,
        generation,
        userId,
      });
      const result: SaveResult = { saved: 0, changed: [] };
      for (const { productId, command } of movements) {
        try {
          await api().inventory.move(productId, command);
          result.saved += 1;
          setLines((current) => withoutLine(current, productId));
        } catch (error) {
          // Anything but a stock change stops the save; recorded lines are already gone.
          if (!(error instanceof ApiError && REVIEW_CODES.includes(error.code))) throw error;
          result.changed.push(productId);
        }
      }
      // Lines that matched the system need no movement: the count confirmed them.
      setLines((current) => {
        const next = new Map(current);
        for (const [id, line] of current)
          if (countLineState(line).kind === "matches") next.delete(id);
        return next;
      });
      if (result.changed.length > 0) await reviewChanged(result.changed);
      return result;
    },
    onSuccess: async (result) => {
      setChanged(new Set(result.changed));
      await cache.invalidateQueries({ queryKey: ["inventory"] });
      if (result.saved > 0 || result.changed.length === 0)
        toast.success(t("inventory.count.saved", { saved: result.saved }));
      if (result.changed.length > 0)
        toast.error(t("inventory.count.partial", { failed: result.changed.length }));
    },
    onError: () => void cache.invalidateQueries({ queryKey: ["inventory"] }),
  });

  /** Reads the current balance of lines the API refused, keeping what was counted. */
  async function reviewChanged(productIds: string[]) {
    const fresh = await Promise.all(
      productIds.map((productId) => api().inventory.warehouseStock({ warehouseId, productId })),
    );
    setLines((current) => {
      const next = new Map(current);
      for (const result of fresh) {
        const balance = result.products[0];
        const line = balance && next.get(balance.productId);
        if (balance && line)
          next.set(balance.productId, {
            ...line,
            balance,
            idempotencyKey: crypto.randomUUID(),
          });
      }
      return next;
    });
  }

  function record(balance: CountBalance, counted: string) {
    setLines((current) => {
      const next = new Map(current);
      const previous = current.get(balance.productId);
      if (counted.trim() === "") next.delete(balance.productId);
      else
        next.set(balance.productId, {
          balance: previous?.balance ?? balance,
          counted,
          idempotencyKey: previous?.idempotencyKey ?? crypto.randomUUID(),
        });
      return next;
    });
  }

  function discard() {
    setLines(new Map());
    setChanged(new Set());
    save.reset();
  }

  if (warehouses.isPending) return <Skeleton className="h-40" />;
  if (warehouses.isError)
    return <ErrorState error={warehouses.error} onRetry={() => void warehouses.refetch()} />;
  const locations = warehouses.data.warehouses.filter((row) => row.active);
  const rows = stock.data?.products ?? [];
  const total = stock.data?.pagination.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const busy = save.isPending;
  const canSave =
    online &&
    !busy &&
    Boolean(userId) &&
    summary.counted > 0 &&
    summary.invalid === 0 &&
    reason.trim().length >= 3;
  return (
    <section aria-labelledby="stock-count" className="space-y-5">
      <UnsavedGuard dirty={dirty || busy} />
      <div>
        <h2 id="stock-count" className="text-heading">
          {t("inventory.count.title")}
        </h2>
        <p className="max-w-prose text-sm text-muted">{t("inventory.count.lead")}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField
          label={t("inventory.count.warehouse")}
          value={warehouseId}
          disabled={dirty || busy}
          hint={dirty ? t("inventory.count.warehouseLocked") : undefined}
          options={locations.map((row) => ({
            value: row.id ?? "main",
            label: row.name ?? t("inventory.warehouse.main"),
          }))}
          onChange={(value) => {
            setWarehouseId(value);
            setPage(1);
          }}
        />
        <TextField
          label={t("inventory.count.search")}
          type="search"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
        />
      </div>
      {stock.isError ? (
        <ErrorState error={stock.error} onRetry={() => void stock.refetch()} />
      ) : stock.isPending ? (
        <Skeleton className="h-40" />
      ) : rows.length === 0 ? (
        <p className="text-muted">{t("inventory.count.empty")}</p>
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
          {rows.map((row) => {
            const line = lines.get(row.productId);
            return (
              <CountRow
                key={row.productId}
                balance={line?.balance ?? row}
                counted={line?.counted ?? ""}
                changed={changed.has(row.productId)}
                disabled={busy}
                onChange={(value) => record(line?.balance ?? row, value)}
              />
            );
          })}
        </ul>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-between gap-3">
          <Button variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>
            {t("inventory.count.previous")}
          </Button>
          <span className="text-sm text-muted">{t("inventory.count.page", { page, pages })}</span>
          <Button variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            {t("inventory.count.next")}
          </Button>
        </div>
      )}
      <div className="space-y-3 rounded-xl border border-line bg-surface p-4">
        <p aria-live="polite" className="text-sm">
          {t("inventory.count.summary", {
            counted: summary.counted,
            differences: summary.differences,
          })}
        </p>
        <TextField
          label={t("inventory.count.reason")}
          value={reason}
          maxLength={300}
          disabled={busy}
          error={reason.trim().length < 3 ? t("inventory.count.reasonRequired") : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
        {save.isError && <ErrorState error={save.error} />}
        <div className="flex flex-wrap gap-3">
          <Button disabled={!canSave} onClick={() => save.mutate()}>
            {busy ? t("inventory.count.saving") : t("inventory.count.save")}
          </Button>
          {dirty && (
            <Button variant="ghost" disabled={busy} onClick={discard}>
              {t("inventory.count.discard")}
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

function CountRow({
  balance,
  counted,
  changed,
  disabled,
  onChange,
}: {
  balance: CountBalance;
  counted: string;
  changed: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  const status = useId();
  const state = countLineState({ balance, counted });
  const error =
    state.kind === "invalid"
      ? t("inventory.count.invalid")
      : state.kind === "belowReserved"
        ? t("inventory.count.belowReserved", { reserved: state.reserved })
        : undefined;
  return (
    <li className="flex flex-wrap items-center gap-4 p-3">
      <CountPhoto balance={balance} />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{balance.name}</p>
        <p className="text-sm text-muted">
          {balance.sku} · {t("inventory.count.expected", { onHand: balance.onHand })}
          {balance.reserved > 0 &&
            ` · ${t("inventory.count.reserved", { reserved: balance.reserved })}`}
        </p>
        {changed && <p className="text-sm text-warning-fg">{t("inventory.count.changed")}</p>}
      </div>
      <div className="flex items-end gap-3">
        <TextField
          className="w-28"
          label={t("inventory.count.counted")}
          aria-label={t("inventory.count.countedOf", { name: balance.name })}
          inputMode="numeric"
          value={counted}
          disabled={disabled}
          error={error}
          aria-describedby={
            state.kind === "difference" || state.kind === "matches" ? status : undefined
          }
          onChange={(event) => onChange(event.target.value)}
        />
        <p id={status} className="w-24 pb-2 text-sm tabular-nums">
          {state.kind === "matches"
            ? t("inventory.count.matches")
            : state.kind === "difference"
              ? t("inventory.count.difference", {
                  delta: state.delta > 0 ? `+${state.delta}` : `−${Math.abs(state.delta)}`,
                })
              : ""}
        </p>
      </div>
    </li>
  );
}

function CountPhoto({ balance }: { balance: CountBalance }) {
  if (!balance.photoVersion)
    return (
      <span
        aria-hidden="true"
        className="flex size-14 shrink-0 items-center justify-center rounded-md bg-sunken text-lg font-semibold text-muted"
      >
        {balance.name.trim().charAt(0).toUpperCase()}
      </span>
    );
  return (
    <img
      alt=""
      src={`/api/admin/inventory/products/${balance.productId}/photo/${balance.photoVersion}`}
      width={56}
      height={56}
      loading="lazy"
      decoding="async"
      className="size-14 shrink-0 rounded-md bg-surface object-contain"
    />
  );
}

function withoutLine(lines: Map<string, CountedLine>, productId: string) {
  const next = new Map(lines);
  next.delete(productId);
  return next;
}
