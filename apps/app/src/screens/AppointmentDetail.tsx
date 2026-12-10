/** One appointment: who, when, what, and the day's actions on it (done, no-show, cancel). */
import type { AppointmentTransition, CalendarAppointment } from "@sob/contracts";
import { resource, Scroll, signal, Text, View } from "nsh";
import { AlertDialog, NavPage } from "nsh/base";
import { t } from "nsh/i18n";
import { Haptics } from "nsh/mobile";
import { requireApi } from "../data/api";
import { appointmentsChanged, onAppointmentsChanged } from "../data/changes";
import { displayLocale } from "../data/preferences";
import { permissions, timeZone } from "../data/workspace";
import { formatDateTime, formatMoney, formatTime } from "../format";
import { useNav } from "../nav";
import {
  ActionButton,
  Avatar,
  Card,
  Divider,
  ErrorState,
  failureText,
  Loading,
  Pill,
  Row,
  Screen,
  SectionTitle,
} from "../ui/kit";
import { statusLabel, statusTone } from "./status";

export function AppointmentDetail(props: { appointmentId: string; onChanged?: () => void }) {
  const entry = resource(
    () => props.appointmentId,
    (id, { signal: abort }) => requireApi().appointments.calendarEntry(id, abort),
  );
  onAppointmentsChanged(() => entry.refetch());
  const nav = useNav();
  const pending = signal<AppointmentTransition | null>(null);
  const failure = signal<string | null>(null);

  async function transition(appointment: CalendarAppointment, status: AppointmentTransition) {
    if (status === "cancelled") {
      const { action } = await AlertDialog.show({
        title: t("appointment.cancelTitle"),
        description: t("appointment.cancelMessage", { client: appointment.clientName }),
        actions: [
          { id: "keep", label: t("appointment.keep"), role: "cancel" },
          { id: "cancel", label: t("appointment.cancel"), role: "destructive" },
        ],
      });
      if (action !== "cancel") return;
    }
    pending.set(status);
    failure.set(null);
    try {
      await requireApi().appointments.update(appointment.id, {
        version: appointment.version,
        status,
      });
      Haptics.notification("success");
      appointmentsChanged();
      props.onChanged?.();
    } catch (error) {
      Haptics.notification("error");
      failure.set(failureText(error));
      // A stale version means someone else changed it: show what it is now.
      void entry.refetch();
    } finally {
      pending.set(null);
    }
  }

  return (
    <NavPage testID="appointment" headerTitle={<Text>{t("appointment.title")}</Text>}>
      <Screen>
        <If
          when={entry()}
          else={
            <If when={entry.error()} else={<Loading />}>
              <ErrorState error={entry.error()} onRetry={entry.refetch} />
            </If>
          }
        >
          {(appointment) => (
            <Scroll class="flex-1" contentClass="p-4 pb-10">
              <View class="flex-row items-center gap-3 pb-2">
                <Avatar name={appointment().clientName} size={52} />
                <View class="flex-1 gap-1">
                  <Text class="text-xl font-semibold text-foreground">
                    {appointment().clientName}
                  </Text>
                  <Pill
                    label={statusLabel(appointment().status)}
                    tone={statusTone(appointment().status)}
                  />
                </View>
              </View>

              <SectionTitle>{t("appointment.when")}</SectionTitle>
              <Card>
                <Row
                  title={formatDateTime(appointment().startsAt, displayLocale(), timeZone())}
                  subtitle={t("appointment.until", {
                    time: formatTime(appointment().endsAt, displayLocale(), timeZone()),
                  })}
                />
              </Card>

              <SectionTitle>{t("appointment.services")}</SectionTitle>
              <Card>
                <Each of={appointment().services}>
                  {(service, index) => (
                    <View>
                      <If when={index() > 0}>
                        <Divider />
                      </If>
                      <Row
                        title={service().name}
                        subtitle={t("agenda.minutes", { count: service().durationMinutes })}
                        trailing={
                          <Text class="text-base text-foreground">
                            {service().priceDisplayLabel ??
                              formatMoney(
                                service().priceCents,
                                service().currency,
                                displayLocale(),
                              )}
                          </Text>
                        }
                      />
                    </View>
                  )}
                </Each>
              </Card>

              <If when={appointment().notes}>
                <SectionTitle>{t("appointment.notes")}</SectionTitle>
                <Card class="p-4">
                  <Text class="text-base text-foreground">{appointment().notes}</Text>
                </Card>
              </If>

              <If
                when={
                  permissions()?.commerce &&
                  appointment().status !== "cancelled" &&
                  !appointment().externallySettled &&
                  appointment().services.length > 0
                }
              >
                <View class="pt-6">
                  <ActionButton
                    testID="appointment-checkout"
                    tone={appointment().status === "booked" ? "secondary" : "primary"}
                    label={t("money.checkout.viewReceipt")}
                    onPress={() =>
                      nav.push({ kind: "money.checkout", appointmentId: appointment().id })
                    }
                  />
                </View>
              </If>

              <If when={failure()}>
                <View
                  class="mt-5 rounded-(--radius-lg) bg-danger-soft p-3"
                  accessibilityLiveRegion="assertive"
                >
                  <Text class="text-sm text-danger-fg">{failure()}</Text>
                </View>
              </If>

              <If when={appointment().status === "booked" && !appointment().sourceCopy}>
                <View class="gap-3 pt-6">
                  <ActionButton
                    testID="complete"
                    label={t("appointment.complete")}
                    busy={pending() === "completed"}
                    disabled={pending() !== null}
                    onPress={() => void transition(appointment(), "completed")}
                  />
                  <ActionButton
                    testID="reschedule"
                    tone="secondary"
                    label={t("appointment.reschedule")}
                    disabled={pending() !== null}
                    onPress={() =>
                      nav.push({ kind: "reschedule", appointmentId: appointment().id })
                    }
                  />
                  <View class="flex-row gap-3">
                    <ActionButton
                      class="flex-1"
                      tone="secondary"
                      label={t("appointment.noShow")}
                      busy={pending() === "no_show"}
                      disabled={pending() !== null}
                      onPress={() => void transition(appointment(), "no_show")}
                    />
                    <ActionButton
                      class="flex-1"
                      tone="danger"
                      label={t("appointment.cancel")}
                      busy={pending() === "cancelled"}
                      disabled={pending() !== null}
                      onPress={() => void transition(appointment(), "cancelled")}
                    />
                  </View>
                </View>
              </If>
              <If when={appointment().sourceCopy}>
                <Text class="pt-6 text-center text-sm text-muted-foreground">
                  {t("appointment.readOnlyImport")}
                </Text>
              </If>
            </Scroll>
          )}
        </If>
      </Screen>
    </NavPage>
  );
}
