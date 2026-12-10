/**
 * What a client has bought from the sales area, for the client's page: their passes and
 * memberships with sessions left, their points and stamp card, and a way to sell them a pass.
 * Renders nothing without the commerce permission.
 *
 * Gift cards are not listed: the API cannot list them by buyer (only by label or code).
 */
import { resource, signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { requireApi } from "../../data/api";
import { permissions } from "../../data/workspace";
import { useNav } from "../../nav";
import { ActionButton, Card, Divider, ErrorState, Loading, Row, SectionTitle } from "../../ui/kit";
import { PassRow, PassSaleForm } from "./Passes";
import { FormSheet } from "./shared";

export function ClientSalesSummary(props: { clientId: string; name?: string }) {
  return (
    <If when={permissions()?.commerce}>
      <Summary clientId={props.clientId} name={props.name} />
    </If>
  );
}

function Summary(props: { clientId: string; name?: string }) {
  const nav = useNav();
  const selling = signal(false);
  const passes = resource(
    () => props.clientId,
    (id) => requireApi().passes.list("admin", 1, "", undefined, id),
  );
  const points = resource(
    () => props.clientId,
    (id) => requireApi().rewards.statement("admin", id, 1),
  );
  const stamps = resource(
    () => (permissions()?.clients ? props.clientId : null),
    (id) => requireApi().rewards.stampCards(id),
  );
  const openCard = () =>
    stamps()?.cards.find((c) => ["active", "queued", "completed", "issued"].includes(c.state));
  const rewardsLine = () => {
    const parts: string[] = [];
    const statement = points();
    if (statement) parts.push(t("sales.summary.points", { points: statement.availablePoints }));
    const card = openCard();
    if (card)
      parts.push(
        card.state === "completed" || card.state === "issued"
          ? t("sales.summary.rewardReady", { reward: card.program.reward.name })
          : t("sales.stamps.progress", { stamps: card.stamps, goal: card.program.goal }),
      );
    return parts.join(" · ");
  };

  return (
    <View testID="client-sales-summary">
      <SectionTitle>{t("sales.summary.passes")}</SectionTitle>
      <If
        when={!passes.error()}
        else={<ErrorState error={passes.error()} onRetry={passes.refetch} />}
      >
        <If when={passes()} else={<Loading />}>
          {(loaded) => (
            <Card class="px-4">
              <If
                when={loaded().passes.length > 0}
                else={
                  <Text class="py-3 text-sm text-muted-foreground">
                    {t("sales.summary.noPasses")}
                  </Text>
                }
              >
                <Each of={loaded().passes}>
                  {(pass, index) => (
                    <View>
                      <If when={index() > 0}>
                        <View class="h-px bg-border" />
                      </If>
                      <PassRow pass={pass()} showClient={false} />
                    </View>
                  )}
                </Each>
              </If>
            </Card>
          )}
        </If>
      </If>
      <If when={props.name}>
        <ActionButton
          class="mt-2"
          testID="summary-sell-pass"
          tone="secondary"
          label={t("sales.passes.sell")}
          onPress={() => selling.set(true)}
        />
      </If>

      <SectionTitle>{t("sales.rewards.title")}</SectionTitle>
      <Card>
        <Row
          testID="summary-rewards"
          title={
            points.loading() && !points()
              ? t("sales.summary.loading")
              : points.error()
                ? t("sales.summary.rewardsUnavailable")
                : rewardsLine() || t("sales.summary.noRewards")
          }
          subtitle={t("sales.summary.rewardsHint")}
          onPress={() =>
            nav.push({ kind: "sales.clientRewards", clientId: props.clientId, name: props.name })
          }
        />
        <Divider />
        <Row
          title={t("sales.gift.title")}
          subtitle={t("sales.summary.giftHint")}
          onPress={() => nav.push({ kind: "sales.giftCards" })}
        />
      </Card>

      <FormSheet open={selling()} title={t("sales.passes.sell")} onClose={() => selling.set(false)}>
        <PassSaleForm
          client={props.name ? { id: props.clientId, name: props.name } : undefined}
          onClose={() => selling.set(false)}
          onSold={(checkoutId) => {
            selling.set(false);
            void passes.refetch();
            nav.push({ kind: "money.receipt", id: checkoutId });
          }}
        />
      </FormSheet>
    </View>
  );
}
