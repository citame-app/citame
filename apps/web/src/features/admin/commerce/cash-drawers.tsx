import { ApiError } from "@sob/api-client";
import type { CashDrawers, CashSession } from "@sob/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "~/components/ui/button";
import { TextField } from "~/components/ui/field";
import { SelectField } from "~/components/ui/select-field";
import { ErrorState, Skeleton, useOnline } from "~/components/ui/states";
import { useI18n } from "~/i18n/react";
import { api } from "~/lib/api/instance";
import { formatMoney } from "~/lib/format";
import { staffQuery } from "~/lib/queries";
import { invalidateCommerce } from "./invalidate";
import { inputCents } from "./money";

export const cashDrawersKey = ["commerce", "cash", "drawers"] as const;

/**
 * The salon's cash drawers: every open one with its count and movements, a form to open another
 * while the salon's maximum allows it (one per professional when the salon counts them so), and
 * the recently closed drawers, which a manager can reopen with a reason.
 */
export function CashRegister() {
  const { t } = useI18n();
  const drawers = useQuery({
    queryKey: cashDrawersKey,
    queryFn: () => api().commerce.cashDrawers(),
  });
  if (drawers.isPending) return <Skeleton className="h-40" />;
  if (drawers.isError)
    return <ErrorState error={drawers.error} onRetry={() => void drawers.refetch()} />;
  const data = drawers.data;
  return (
    <div className="space-y-6">
      {data.sessions.length === 0 && (
        <p className="rounded-xl border border-line bg-surface p-4 font-medium">
          {t("commerce.registerClosed")}
        </p>
      )}
      {data.sessions.map((session) => (
        <OpenDrawer key={session.id} session={session} onStale={() => void drawers.refetch()} />
      ))}
      {data.sessions.length < data.maxOpen && <OpenDrawerForm rules={data} />}
      {data.sessions.length >= data.maxOpen && data.maxOpen > 1 && (
        <p className="text-sm text-muted">{t("commerce.drawers.limit", { count: data.maxOpen })}</p>
      )}
      {data.closed.length > 0 && <ClosedDrawers closed={data.closed} canReopen={data.canReopen} />}
    </div>
  );
}

function drawerTitle(t: ReturnType<typeof useI18n>["t"], session: CashSession) {
  return session.name ?? session.staffName ?? t("commerce.register");
}

function OpenDrawer({ session, onStale }: { session: CashSession; onStale: () => void }) {
  const { t, locale } = useI18n();
  const queries = useQueryClient();
  const online = useOnline();
  const [counted, setCounted] = useState("");
  const [review, setReview] = useState<{ expectedCents: number } | null>(null);
  const [cashChanged, setCashChanged] = useState(false);
  const money = (value: number) => formatMoney(value, "EUR", locale);
  function reviewAgain() {
    setReview(null);
    setCounted("");
    setCashChanged(true);
    onStale();
  }
  const close = useMutation({
    mutationFn: () => {
      const value = inputCents(counted);
      if (value === null || !review) throw new Error("Invalid count");
      return api().commerce.closeCash(session.id, value, review.expectedCents);
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === "version_conflict") reviewAgain();
    },
    onSuccess: () => {
      setReview(null);
      setCounted("");
      setCashChanged(false);
      void invalidateCommerce(queries);
    },
  });
  return (
    <section
      aria-label={drawerTitle(t, session)}
      className="space-y-4 rounded-xl border border-line bg-surface p-4 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-heading">{drawerTitle(t, session)}</h2>
        <p className="text-sm font-medium">{t("commerce.registerOpen")}</p>
      </div>
      {session.staffName && session.name && (
        <p className="text-sm text-muted">
          {t("commerce.drawers.owner", { name: session.staffName })}
        </p>
      )}
      {session.reopenCount > 0 && (
        <p className="text-sm text-warning-fg">
          {t("commerce.drawers.reopened", { count: session.reopenCount })}
        </p>
      )}
      <dl className="flex flex-wrap gap-x-8 gap-y-3">
        <div>
          <dt className="text-sm text-muted">{t("commerce.expected")}</dt>
          <dd className="font-display text-xl">{money(session.expectedCents)}</dd>
        </div>
      </dl>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (review && review.expectedCents !== session.expectedCents) {
            reviewAgain();
            return;
          }
          close.mutate();
        }}
      >
        <TextField
          label={t("commerce.counted")}
          value={counted}
          inputMode="decimal"
          disabled={close.isPending}
          onChange={(event) => {
            setCounted(event.target.value);
            setReview((prior) => prior ?? { expectedCents: session.expectedCents });
            setCashChanged(false);
            close.reset();
          }}
        />
        <Button type="submit" disabled={close.isPending || !online}>
          {t("commerce.closeRegister")}
        </Button>
      </form>
      {(cashChanged || close.isError) && (
        <p role="alert" className="text-danger-fg">
          {t(cashChanged ? "commerce.cashChanged" : "commerce.registerError")}
        </p>
      )}
      <CashAdjustment sessionId={session.id} />
      {session.movements.length > 0 && (
        <details>
          <summary className="cursor-pointer py-2 font-medium">{t("commerce.movements")}</summary>
          <ul className="divide-y divide-line">
            {session.movements.map((movement) => (
              <li key={movement.id} className="flex justify-between gap-3 py-2">
                <span>{movement.reason}</span>
                <span className="tabular-nums">{money(movement.amountCents)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function OpenDrawerForm({ rules }: { rules: CashDrawers }) {
  const { t } = useI18n();
  const queries = useQueryClient();
  const online = useOnline();
  const staff = useQuery({ ...staffQuery, enabled: rules.perStaff });
  const [opening, setOpening] = useState("0");
  const [name, setName] = useState("");
  const [staffId, setStaffId] = useState("");
  const [openingId, setOpeningId] = useState(() => crypto.randomUUID());
  const renew = () => setOpeningId(crypto.randomUUID());
  const open = useMutation({
    mutationFn: () => {
      const value = inputCents(opening);
      if (value === null) throw new Error("Invalid count");
      return api().commerce.openCash(value, openingId, {
        ...(name.trim() ? { name: name.trim() } : {}),
        ...(staffId ? { staffId } : {}),
      });
    },
    onSuccess: () => {
      setOpening("0");
      setName("");
      setStaffId("");
      renew();
      void invalidateCommerce(queries);
    },
  });
  const taken = new Set(rules.sessions.flatMap((s) => (s.staffId ? [s.staffId] : [])));
  return (
    <form
      aria-label={t("commerce.openRegister")}
      className="flex flex-wrap items-end gap-3 rounded-xl border border-dashed border-line p-4"
      onSubmit={(event) => {
        event.preventDefault();
        open.mutate();
      }}
    >
      <TextField
        label={t("commerce.opening")}
        value={opening}
        inputMode="decimal"
        disabled={open.isPending}
        onChange={(event) => {
          setOpening(event.target.value);
          renew();
          open.reset();
        }}
      />
      {rules.maxOpen > 1 && (
        <TextField
          label={t("commerce.drawers.name")}
          hint={t("commerce.drawers.nameHint")}
          value={name}
          maxLength={60}
          disabled={open.isPending}
          onChange={(event) => {
            setName(event.target.value);
            renew();
          }}
        />
      )}
      {rules.perStaff && (
        <SelectField
          label={t("commerce.drawers.staff")}
          value={staffId}
          onChange={(value) => {
            setStaffId(value);
            renew();
          }}
          options={[
            { value: "", label: t("commerce.drawers.staffSelf") },
            ...(staff.data ?? [])
              .filter((person) => !taken.has(person.id))
              .map((person) => ({ value: person.id, label: person.displayName })),
          ]}
        />
      )}
      <Button type="submit" disabled={open.isPending || !online}>
        {t(rules.sessions.length ? "commerce.drawers.openAnother" : "commerce.openRegister")}
      </Button>
      {open.isError && (
        <p role="alert" className="w-full text-danger-fg">
          {t("commerce.registerError")}
        </p>
      )}
    </form>
  );
}

function ClosedDrawers({ closed, canReopen }: { closed: CashSession[]; canReopen: boolean }) {
  const { t, locale } = useI18n();
  const money = (value: number) => formatMoney(value, "EUR", locale);
  const [reopening, setReopening] = useState<string | null>(null);
  return (
    <section aria-labelledby="cash-closed" className="space-y-3">
      <h2 id="cash-closed" className="text-heading">
        {t("commerce.drawers.closed")}
      </h2>
      <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
        {closed.map((session) => (
          <li key={session.id} className="space-y-2 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="font-medium">
                {drawerTitle(t, session)} ·{" "}
                {session.closedAt &&
                  new Intl.DateTimeFormat(locale, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  }).format(new Date(session.closedAt))}
              </span>
              <span className="text-sm tabular-nums">
                {t("commerce.counted")}: {money(session.countedCents ?? 0)} ·{" "}
                {t("commerce.difference")}: {money(session.differenceCents ?? 0)}
              </span>
              {canReopen && reopening !== session.id && (
                <Button variant="secondary" onClick={() => setReopening(session.id)}>
                  {t("commerce.drawers.reopen")}
                </Button>
              )}
            </div>
            {reopening === session.id && (
              <ReopenForm session={session} onDone={() => setReopening(null)} />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ReopenForm({ session, onDone }: { session: CashSession; onDone: () => void }) {
  const { t } = useI18n();
  const queries = useQueryClient();
  const online = useOnline();
  const [reason, setReason] = useState("");
  const reopen = useMutation({
    mutationFn: () => api().commerce.reopenCash(session.id, reason.trim()),
    onSuccess: () => {
      onDone();
      void invalidateCommerce(queries);
    },
  });
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (reason.trim().length >= 3) reopen.mutate();
      }}
    >
      <TextField
        label={t("commerce.drawers.reopenReason")}
        hint={t("commerce.drawers.reopenHint")}
        value={reason}
        maxLength={300}
        required
        onChange={(event) => {
          setReason(event.target.value);
          reopen.reset();
        }}
      />
      <Button
        type="submit"
        disabled={reopen.isPending || !online || reason.trim().length < 3}
        loading={reopen.isPending}
      >
        {t("commerce.drawers.reopenConfirm")}
      </Button>
      <Button variant="ghost" onClick={onDone}>
        {t("commerce.drawers.cancel")}
      </Button>
      {reopen.isError && <ErrorState error={reopen.error} />}
    </form>
  );
}

function CashAdjustment({ sessionId }: { sessionId: string }) {
  const { t } = useI18n();
  const queries = useQueryClient();
  const online = useOnline();
  const [kind, setKind] = useState<"deposit" | "withdrawal">("deposit");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [key, setKey] = useState(() => crypto.randomUUID());
  const changeKey = () => setKey(crypto.randomUUID());
  const save = useMutation({
    mutationFn: () => {
      const value = inputCents(amount);
      if (value === null || value <= 0 || reason.trim().length < 3)
        throw new Error("Invalid adjustment");
      return api().commerce.adjustCash({
        sessionId,
        kind,
        amountCents: value,
        reason: reason.trim(),
        idempotencyKey: key,
      });
    },
    onSuccess: () => {
      setAmount("");
      setReason("");
      changeKey();
      void invalidateCommerce(queries);
    },
  });
  return (
    <details>
      <summary className="cursor-pointer py-2 font-medium">{t("commerce.adjust")}</summary>
      <form
        className="mt-3 grid gap-3 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <SelectField
          label={t("commerce.movements")}
          value={kind}
          options={[
            { value: "deposit", label: t("commerce.deposit") },
            { value: "withdrawal", label: t("commerce.withdrawal") },
          ]}
          onChange={(value) => {
            setKind(value as "deposit" | "withdrawal");
            changeKey();
          }}
        />
        <TextField
          label={t("commerce.amount")}
          inputMode="decimal"
          value={amount}
          onChange={(event) => {
            setAmount(event.target.value);
            save.reset();
            changeKey();
          }}
        />
        <TextField
          label={t("commerce.reason")}
          value={reason}
          onChange={(event) => {
            setReason(event.target.value);
            save.reset();
            changeKey();
          }}
        />
        {save.isError && <p role="alert">{t("commerce.registerError")}</p>}
        <Button type="submit" disabled={save.isPending || !online}>
          {t("commerce.adjust")}
        </Button>
      </form>
    </details>
  );
}
