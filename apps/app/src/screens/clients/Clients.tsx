/** The client directory: search by name, phone or email, page through, open one or add one. */
import { type AdminClient, CLIENT_SEGMENTS, type ClientSegment } from "@sob/contracts";
import { computed, effect, List, resource, Scroll, signal, Text, untracked, View } from "nsh";
import { Button, Input, NavPage } from "nsh/base";
import { t } from "nsh/i18n";
import { Haptics } from "nsh/mobile";
import { requireApi } from "../../data/api";
import { displayLocale } from "../../data/preferences";
import { permissions, timeZone } from "../../data/workspace";
import { useNav } from "../../nav";
import { Avatar, EmptyState, ErrorState, Loading, Screen } from "../../ui/kit";
import { Chip } from "../booking/parts";
import { ClientFormSheet, type ClientFormValues, EMPTY_CLIENT_FORM } from "./ClientForm";
import { clientsChanged } from "./changes";
import { formatShortDate } from "./dates";

const PAGE_SIZE = 30;
const SEARCH_DELAY_MS = 300;

interface Query {
  search: string;
  page: number;
  segment: ClientSegment | null;
}

export function Clients() {
  const nav = useNav();
  const open = (id: string) => nav.push({ kind: "client", id });
  const canSee = () => permissions()?.clients === true;
  const canEdit = () => permissions()?.editClients === true;

  const typed = signal("");
  const query = signal<Query>({ search: "", page: 1, segment: null });
  const creating = signal(false);

  // What is typed reaches the API once typing pauses.
  effect(() => {
    const search = typed().trim();
    const timer = setTimeout(() => {
      if (query().search !== search) query.set({ ...untracked(query), search, page: 1 });
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  });

  let collected: AdminClient[] = [];
  const directory = resource(
    () => (canSee() ? query() : null),
    async (current, { signal: abort }) => {
      const result = await requireApi().admin.clients.list(
        {
          search: current.search || undefined,
          segment: current.segment ?? undefined,
          page: current.page,
          pageSize: PAGE_SIZE,
          sort: "name",
          order: "asc",
        },
        abort,
      );
      // A later page adds below the ones shown; the first (a refresh, a new search) starts over.
      const kept =
        current.page === 1
          ? []
          : collected.filter((c) => !result.clients.some((r) => r.id === c.id));
      collected = [...kept, ...result.clients];
      return { ...result, clients: collected };
    },
  );
  const clients = computed(() => directory()?.clients ?? []);
  // Automatic groups computed by the server; the strip still works without the counts.
  const segments = resource(
    () => (canSee() ? true : null),
    (_, { signal: abort }) => requireApi().admin.clients.segments(undefined, abort),
  );
  function chooseSegment(segment: ClientSegment | null) {
    Haptics.selection();
    query.set({ ...untracked(query), segment, page: 1 });
  }
  function segmentLabel(segment: ClientSegment): string {
    const counts = segments();
    const name = t(`clients.segments.${segment}`, { days: counts?.lapsedDays ?? 60 });
    const count = counts?.segments.find((entry) => entry.segment === segment)?.count;
    return count === undefined ? name : `${name} · ${count}`;
  }
  const hasMore = computed(() => {
    const current = directory();
    return current ? current.page * current.pageSize < current.total : false;
  });

  function loadMore() {
    if (!hasMore() || directory.loading()) return;
    query.set({ ...query(), page: query().page + 1 });
  }

  function refresh() {
    if (untracked(query).page === 1) void directory.refetch();
    else query.set({ ...untracked(query), page: 1 });
  }

  // A client changed or deleted on their page: the directory loads again.
  let seenChange = untracked(clientsChanged);
  effect(() => {
    const changed = clientsChanged();
    if (changed === seenChange) return;
    seenChange = changed;
    untracked(refresh);
  });

  async function create(values: ClientFormValues, id: string) {
    const created = await requireApi().admin.clients.create({
      id,
      name: values.name.trim(),
      phone: values.phone.trim() || null,
      email: values.email.trim() || null,
      notes: values.notes.trim() || null,
    });
    Haptics.notification("success");
    creating.set(false);
    refresh();
    open(created.id);
  }

  // The id is chosen once per sheet: a retry after a lost answer does not add the client twice.
  let pendingId = crypto.randomUUID();
  function startCreating() {
    pendingId = crypto.randomUUID();
    creating.set(true);
  }

  const addButton = (
    <If when={canEdit()}>
      <Button
        testID="client-add"
        accessibilityLabel={t("clients.add")}
        onPress={startCreating}
        class="h-11 min-w-11 items-center justify-center rounded-full px-2 active:bg-muted"
      >
        <Text class="text-2xl font-light text-accent-text">+</Text>
      </Button>
    </If>
  );

  return (
    <NavPage
      testID="clients"
      headerTitle={<Text>{t("tabs.clients")}</Text>}
      headerRight={addButton}
      header={
        <View class="flex-row items-center justify-between border-b border-border px-4 py-3">
          <Text class="text-xl font-semibold text-foreground">{t("tabs.clients")}</Text>
          {addButton}
        </View>
      }
    >
      <Screen>
        <If when={permissions()} else={<Loading />}>
          <If
            when={canSee()}
            else={
              <EmptyState
                title={t("clients.noAccessTitle")}
                message={t("clients.noAccessMessage")}
              />
            }
          >
            <View class="px-4 pb-2 pt-3">
              <Input
                testID="client-search"
                accessibilityLabel={t("clients.search")}
                value={typed()}
                onChange={(event) => typed.set(event.value)}
                placeholder={t("clients.search")}
                returnKeyType="search"
                autoCapitalize="none"
                autoCorrect={false}
                class="min-h-12 rounded-(--radius-lg) border border-input bg-card px-3 text-base text-foreground"
              />
            </View>
            <Scroll horizontal scrollbar={false} contentClass="gap-2 px-4 pb-2">
              <Chip
                testID="client-segment-all"
                selected={query().segment === null}
                onPress={() => chooseSegment(null)}
              >
                <Text
                  class={`text-sm font-semibold ${query().segment === null ? "text-primary-foreground" : "text-foreground"}`}
                >
                  {t("clients.segments.all")}
                </Text>
              </Chip>
              <Each of={CLIENT_SEGMENTS}>
                {(segment) => (
                  <Chip
                    testID={`client-segment-${segment()}`}
                    selected={query().segment === segment()}
                    onPress={() => chooseSegment(segment())}
                  >
                    <Text
                      class={`text-sm font-semibold ${query().segment === segment() ? "text-primary-foreground" : "text-foreground"}`}
                    >
                      {segmentLabel(segment())}
                    </Text>
                  </Chip>
                )}
              </Each>
            </Scroll>
            <If
              when={!(directory.error() && !directory())}
              else={<ErrorState error={directory.error()} onRetry={directory.refetch} />}
            >
              <If when={directory()} else={<Loading />}>
                <List
                  testID="clients-list"
                  each={clients()}
                  keyExtractor={(client) => client.id}
                  estimatedItemSize={72}
                  refreshing={
                    directory.loading() && query().page === 1 && directory() !== undefined
                  }
                  onRefresh={refresh}
                  onLoadMore={loadMore}
                  style={{ flex: 1 }}
                  contentClass="px-4 pb-6"
                  separator={() => <View class="ml-14 h-px bg-border" />}
                  empty={() => (
                    <If
                      when={query().search || query().segment}
                      else={
                        <EmptyState
                          title={t("clients.emptyTitle")}
                          message={t("clients.emptyMessage")}
                        />
                      }
                    >
                      <EmptyState
                        title={t("clients.noResultsTitle")}
                        message={
                          query().search
                            ? t("clients.noResultsMessage", { query: query().search })
                            : t("clients.segments.empty")
                        }
                      />
                    </If>
                  )}
                  footer={() => (
                    <If when={hasMore()}>
                      <View class="items-center py-4">
                        <Text class="text-sm text-muted-foreground">
                          {t("clients.loadingMore")}
                        </Text>
                      </View>
                    </If>
                  )}
                >
                  {(client) => (
                    <Button
                      testID={`client-${client().id}`}
                      onPress={() => open(client().id)}
                      class="min-h-16 flex-row items-center gap-3 py-3 active:bg-muted"
                    >
                      <Avatar name={client().name} size={44} />
                      <View class="flex-1 gap-0.5">
                        <Text class="text-base font-medium text-foreground line-clamp-1">
                          {client().name}
                        </Text>
                        <Text class="text-sm text-muted-foreground line-clamp-1">
                          {subtitle(client())}
                        </Text>
                      </View>
                      <Text class="text-lg text-muted-foreground">›</Text>
                    </Button>
                  )}
                </List>
              </If>
            </If>
          </If>
        </If>
      </Screen>
      <ClientFormSheet
        open={creating()}
        title={t("clients.form.newTitle")}
        submitLabel={t("clients.form.create")}
        initial={prefill(typed())}
        onClose={() => creating.set(false)}
        onSave={(values) => create(values, pendingId)}
      />
    </NavPage>
  );
}

/** A new client starts from what was searched: a phone, an email or a name. */
function prefill(searched: string): ClientFormValues {
  const text = searched.trim();
  if (/^\+?[\d\s-]{3,}$/.test(text)) return { ...EMPTY_CLIENT_FORM, phone: text };
  if (text.includes("@")) return { ...EMPTY_CLIENT_FORM, email: text };
  return { ...EMPTY_CLIENT_FORM, name: text };
}

/** The phone (else the email), and when they last came. */
function subtitle(client: AdminClient): string {
  const contact = client.phone ?? client.email;
  const visit = client.lastVisitAt
    ? t("clients.lastVisit", {
        date: formatShortDate(client.lastVisitAt, displayLocale(), timeZone()),
      })
    : t("clients.noVisits");
  return contact ? `${contact} · ${visit}` : visit;
}
