import { permissionsFor, type StaffAccessPreset, type UserRole } from "@sob/contracts";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "~/components/ui/button";
import { Sheet } from "~/components/ui/sheet";
import { useI18n } from "~/i18n/react";
import { api } from "~/lib/api/instance";
import { AccountingView } from "./accounting-view";
import { CashRegister } from "./cash-drawers";
import { CheckoutPanel } from "./checkout-panel";
import type { InventoryNavigation } from "./inventory-navigation";
import { InventoryView } from "./inventory-view";
import { PayoutsView } from "./payouts-view";
import { PointOfSale, type PosPreset } from "./point-of-sale";
import { RewardsView } from "./rewards-view";
import { Transactions } from "./transactions";

export const COMMERCE_VIEWS = [
  "sale",
  "transactions",
  "cash",
  "inventory",
  "accounting",
  "payouts",
  "rewards",
] as const;
export type CommerceViewName = (typeof COMMERCE_VIEWS)[number];

export function CommerceView({
  role,
  accessPreset,
  userId,
  staffId,
  view,
  onViewChange,
  checkoutId,
  bankPaymentId,
  rewardClientId,
  onCheckoutChange,
  inventoryNavigation,
  onInventoryNavigation,
}: {
  role: UserRole;
  userId?: string;
  staffId?: string | null;
  accessPreset?: StaffAccessPreset | null;
  view?: CommerceViewName;
  onViewChange?: (view: CommerceViewName) => void;
  checkoutId?: string;
  bankPaymentId?: string;
  rewardClientId?: string;
  onCheckoutChange?: (id: string | null) => void;
  inventoryNavigation?: InventoryNavigation;
  onInventoryNavigation?: (navigation: InventoryNavigation, replace?: boolean) => void;
}) {
  const { t } = useI18n();
  const permissions = permissionsFor(role, accessPreset);
  const viewerScope = JSON.stringify([userId, staffId, role, accessPreset]);
  const [localView, setLocalView] = useState<CommerceViewName>("sale");
  const [localSelected, setLocalSelected] = useState<string | null>(null);
  const [benefitsTab, setBenefitsTab] = useState<"gift" | "packages" | "memberships" | "loyalty">(
    "gift",
  );
  const [salePreset, setSalePreset] = useState<PosPreset>();
  const active = view ?? localView;
  const selected = checkoutId ?? localSelected;
  const navigate = (next: CommerceViewName) => {
    if (onViewChange) onViewChange(next);
    else setLocalView(next);
  };
  const open = (id: string | null) => {
    if (onCheckoutChange) onCheckoutChange(id);
    else setLocalSelected(id);
  };
  const sales = useQuery({
    queryKey: ["commerce", "sales"],
    queryFn: () => api().commerce.list({ pageSize: 100 }),
  });
  const entries: { value: CommerceViewName; label: string }[] = [
    { value: "sale", label: t("pos.sale") },
    { value: "transactions", label: t("pos.transactions") },
    ...(permissions.manageCash ? [{ value: "cash" as const, label: t("pos.registers") }] : []),
    ...(permissions.readInventory
      ? [{ value: "inventory" as const, label: t("inventory.title") }]
      : []),
    {
      value: "accounting",
      label: t(permissions.financialReports ? "accounting.title" : "accounting.own"),
    },
    ...(permissions.financialReports
      ? [{ value: "payouts" as const, label: t("payouts.title") }]
      : []),
    { value: "rewards", label: t("rewards.title") },
  ];
  return (
    <div className="commerce-workbench">
      <nav className="commerce-section-nav" aria-label={t("commerce.title")}>
        {entries.map((entry) => (
          <button
            type="button"
            key={entry.value}
            aria-pressed={active === entry.value}
            onClick={() => navigate(entry.value)}
          >
            {entry.label}
          </button>
        ))}
      </nav>
      {active !== "sale" && (
        <Button variant="ghost" className="mb-4" onClick={() => navigate("sale")}>
          {t("commerce.back")}
        </Button>
      )}
      <div hidden={active !== "sale"}>
        <PointOfSale
          role={role}
          accessPreset={accessPreset}
          viewerScope={viewerScope}
          sales={sales.data?.checkouts ?? []}
          onCreated={(id) => open(id)}
          preset={salePreset}
          onBenefits={(tab) => {
            setBenefitsTab(tab);
            navigate("rewards");
          }}
        />
      </div>
      {active === "transactions" && <Transactions onOpen={(id) => open(id)} />}
      {active === "cash" && permissions.manageCash && <CashRegister />}
      {active === "payouts" && permissions.financialReports && <PayoutsView />}
      {active === "inventory" && permissions.readInventory && (
        <InventoryView
          role={role}
          accessPreset={accessPreset}
          userId={userId}
          navigation={inventoryNavigation}
          onNavigation={onInventoryNavigation}
          onSell={(product) => {
            setSalePreset({ key: crypto.randomUUID(), product });
            navigate("sale");
          }}
        />
      )}
      {active === "accounting" && (
        <AccountingView role={permissions.financialReports ? "owner" : role} />
      )}
      {active === "rewards" && (
        <RewardsView
          key={rewardClientId ?? benefitsTab}
          initialTab={rewardClientId ? "stamps" : benefitsTab}
          stampClientId={rewardClientId}
          mode="admin"
          role={role}
          accessPreset={accessPreset}
        />
      )}
      <Sheet
        open={Boolean(selected)}
        onOpenChange={(value) => {
          if (!value) open(null);
        }}
        title={t("commerce.receipt")}
        size="lg"
      >
        {selected && (
          <CheckoutPanel
            key={JSON.stringify([selected, viewerScope])}
            viewerScope={viewerScope}
            id={selected}
            mode="admin"
            role={role}
            bankPaymentId={bankPaymentId}
          />
        )}
      </Sheet>
    </div>
  );
}
