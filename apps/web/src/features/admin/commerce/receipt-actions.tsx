import type { Checkout } from "@sob/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "~/components/ui/button";
import { TextField } from "~/components/ui/field";
import { SelectField } from "~/components/ui/select-field";
import { useOnline } from "~/components/ui/states";
import { useI18n } from "~/i18n/react";
import { adminStaffQuery } from "~/lib/admin-queries";
import { api } from "~/lib/api/instance";
import { invalidateCommerce } from "./invalidate";

/** Sends the receipt to the client's email, or to an address the cashier types. */
export function ReceiptEmail({ checkoutId }: { checkoutId: string }) {
  const { t } = useI18n();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const recipient = useQuery({
    queryKey: ["commerce", "receipt-email", checkoutId],
    queryFn: () => api().commerce.receiptRecipient(checkoutId),
    enabled: open,
  });
  const value = email ?? recipient.data?.email ?? "";
  const send = useMutation({
    mutationFn: () => api().commerce.emailReceipt(checkoutId, value.trim()),
  });
  return (
    <details
      className="space-y-3"
      open={open}
      onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)}
    >
      <summary className="cursor-pointer py-2 font-medium">{t("commerce.email.title")}</summary>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (value.trim()) send.mutate();
        }}
      >
        <TextField
          className="min-w-0 flex-1"
          label={t("commerce.email.address")}
          type="email"
          autoComplete="off"
          value={value}
          maxLength={254}
          onChange={(event) => {
            setEmail(event.target.value);
            send.reset();
          }}
          hint={recipient.data && !recipient.data.email ? t("commerce.email.noAddress") : undefined}
        />
        <Button
          type="submit"
          variant="secondary"
          disabled={!online || send.isPending || !value.trim()}
        >
          {t("commerce.email.send")}
        </Button>
      </form>
      {send.isSuccess && (
        <p role="status">{t("commerce.email.sent", { email: send.data.email })}</p>
      )}
      {send.isError && (
        <p role="alert" className="text-danger-fg">
          {t("commerce.email.error")}
        </p>
      )}
    </details>
  );
}

/** "Asignar venta": credits each line to a professional without touching amounts. */
export function AssignSale({ order }: { order: Checkout }) {
  const { t } = useI18n();
  const online = useOnline();
  const queries = useQueryClient();
  const staff = useQuery(adminStaffQuery);
  const lines = order.lines.filter((line) => ["service", "product", "custom"].includes(line.kind));
  const current = (line: Checkout["lines"][number]) => line.staffId ?? order.staffId ?? "";
  const [draft, setDraft] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () =>
      api().commerce.reassignLines(order.id, {
        lines: lines
          .filter((line) => draft[line.id] && draft[line.id] !== current(line))
          .map((line) => ({ id: line.id, staffId: draft[line.id] ?? "" })),
      }),
    onSuccess: () => {
      setDraft({});
      void invalidateCommerce(queries);
    },
  });
  if (!lines.length || !staff.isSuccess) return null;
  const options = staff.data
    .filter((member) => member.active)
    .map((member) => ({ value: member.id, label: member.displayName }));
  const changed = lines.some((line) => draft[line.id] && draft[line.id] !== current(line));
  return (
    <details className="space-y-3">
      <summary className="cursor-pointer py-2 font-medium">{t("commerce.assign.title")}</summary>
      <p className="text-sm text-muted">{t("commerce.assign.help")}</p>
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (changed) save.mutate();
        }}
      >
        {lines.map((line) => (
          <SelectField
            key={line.id}
            label={`${line.description} × ${line.quantity}`}
            value={draft[line.id] ?? current(line)}
            options={[
              ...(current(line) ? [] : [{ value: "", label: t("accounting.unassigned") }]),
              ...options,
            ]}
            onChange={(value) => {
              setDraft((previous) => ({ ...previous, [line.id]: value }));
              save.reset();
            }}
          />
        ))}
        <Button type="submit" variant="secondary" disabled={!online || !changed || save.isPending}>
          {t("commerce.assign.save")}
        </Button>
      </form>
      {save.isSuccess && <p role="status">{t("commerce.assign.saved")}</p>}
      {save.isError && (
        <p role="alert" className="text-danger-fg">
          {t("commerce.assign.error")}
        </p>
      )}
    </details>
  );
}
