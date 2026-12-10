/** The user, this device's preferences, notifications and signing out. */
import { THEMES } from "@sob/contracts";
import { Scroll, signal, Text, View } from "nsh";
import { AlertDialog, NavPage } from "nsh/base";
import { t } from "nsh/i18n";
import { account, signOut } from "../auth/session";
import { api } from "../data/api";
import {
  type Appearance,
  appearance,
  chooseAppearance,
  chooseLanguage,
  chooseTheme,
  type Language,
  language,
  themeId,
} from "../data/preferences";
import { me, permissions, salon } from "../data/workspace";
import { useNav } from "../nav";
import { NotificationSettings, unregisterPush } from "../push/settings";
import {
  ActionButton,
  Avatar,
  Card,
  Divider,
  Row,
  Screen,
  SectionTitle,
  Segmented,
} from "../ui/kit";
import { BusinessSection } from "./business/routes";
import { CatalogSection } from "./catalog/routes";
import { MoneySection } from "./money/routes";
import { SalesSection } from "./sales/routes";
import { SettingsSection } from "./settings/routes";

export function More() {
  const nav = useNav();
  const leaving = signal(false);

  const roleLabel = () => {
    const profile = me();
    if (!profile) return "";
    if (profile.user.role === "owner") return t("roles.owner");
    switch (profile.accessPreset) {
      case "manager":
        return t("roles.manager");
      case "receptionist":
        return t("roles.receptionist");
      case "restricted":
        return t("roles.restricted");
      default:
        return t("roles.professional");
    }
  };

  function pickTheme(id: string) {
    chooseTheme(id);
    // The web follows the same choice; a failure leaves it chosen on this device.
    void api()
      ?.saveAppearance({ themeId: id })
      .catch(() => undefined);
  }

  async function confirmSignOut() {
    const { action } = await AlertDialog.show({
      title: t("more.signOutTitle"),
      description: t("more.signOutMessage"),
      actions: [
        { id: "stay", label: t("common.cancel"), role: "cancel" },
        { id: "leave", label: t("more.signOut"), role: "destructive" },
      ],
    });
    if (action !== "leave") return;
    leaving.set(true);
    try {
      await signOut(unregisterPush);
    } finally {
      leaving.set(false);
    }
  }

  return (
    <NavPage
      testID="more"
      headerTitle={<Text>{t("tabs.more")}</Text>}
      header={
        <View class="border-b border-border px-4 py-3">
          <Text class="text-xl font-semibold text-foreground">{t("tabs.more")}</Text>
        </View>
      }
    >
      <Screen>
        <Scroll class="flex-1" contentClass="p-4 pb-12">
          <If when={me()}>
            {(profile) => (
              <Card class="flex-row items-center gap-3 p-4">
                <Avatar name={profile().user.name} size={48} />
                <View class="flex-1 gap-0.5">
                  <Text class="text-lg font-semibold text-foreground">{profile().user.name}</Text>
                  <Text class="text-sm text-muted-foreground">{profile().user.email}</Text>
                  <Text class="text-sm text-accent-text">
                    {roleLabel()}
                    {salon() ? ` · ${salon()?.name}` : ""}
                  </Text>
                </View>
              </Card>
            )}
          </If>

          <Card class="mt-4">
            <Row
              testID="open-search"
              title={t("search.title")}
              subtitle={t("search.row")}
              onPress={() => nav.push({ kind: "search" })}
            />
          </Card>

          <SectionTitle>{t("more.work")}</SectionTitle>
          <Card>
            <If when={me()?.staffId}>
              <Row
                testID="open-time-clock"
                title={t("more.timeClock")}
                onPress={() => nav.push({ kind: "timeClock" })}
              />
              <Divider />
            </If>
            <If when={permissions()?.editCalendar && permissions()?.clients}>
              <Row
                testID="open-waitlist"
                title={t("more.waitlist")}
                onPress={() => nav.push({ kind: "waitlist" })}
              />
              <Divider />
            </If>
            <If when={permissions()?.clients}>
              <Row
                testID="open-messages"
                title={t("more.messages")}
                onPress={() => nav.push({ kind: "messages" })}
              />
            </If>
          </Card>

          <MoneySection />
          <SalesSection />
          <CatalogSection />
          <BusinessSection />
          <SettingsSection />

          <SectionTitle>{t("more.notifications")}</SectionTitle>
          <NotificationSettings />

          <SectionTitle>{t("more.theme")}</SectionTitle>
          <Card>
            <Each of={THEMES}>
              {(theme, index) => (
                <View>
                  <If when={index() > 0}>
                    <Divider />
                  </If>
                  <Row
                    testID={`theme-${theme().id}`}
                    title={language() === "en" ? theme().name.en : theme().name.es}
                    leading={
                      <View
                        class="h-6 w-6 rounded-full border border-border"
                        style={{ backgroundColor: (theme().light ?? theme().dark)?.accent }}
                      />
                    }
                    selected={themeId() === theme().id}
                    onPress={() => pickTheme(theme().id)}
                  />
                </View>
              )}
            </Each>
          </Card>

          <SectionTitle>{t("more.appearance")}</SectionTitle>
          <Segmented<Appearance>
            options={[
              { value: "system", label: t("more.system") },
              { value: "light", label: t("more.light") },
              { value: "dark", label: t("more.dark") },
            ]}
            value={appearance()}
            onChange={chooseAppearance}
          />

          <SectionTitle>{t("more.language")}</SectionTitle>
          <Segmented<Language>
            options={[
              { value: "system", label: t("more.system") },
              { value: "es", label: "Español" },
              { value: "en", label: "English" },
            ]}
            value={language()}
            onChange={chooseLanguage}
          />

          <SectionTitle>{t("more.account")}</SectionTitle>
          <Card>
            <Row
              title={t("more.server")}
              subtitle={account()?.server.replace(/^https?:\/\//, "")}
            />
          </Card>
          <ActionButton
            testID="sign-out"
            class="mt-6"
            tone="danger"
            label={t("more.signOut")}
            busy={leaving()}
            onPress={() => void confirmSignOut()}
          />
        </Scroll>
      </Screen>
    </NavPage>
  );
}
