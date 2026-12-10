/**
 * Clients' reviews: read them, reply in the centre's name, publish them on the booking site or hide
 * them with a reason. Every change sends the version shown; a review changed meanwhile reloads.
 */
import type { ReviewPrivate } from "@sob/contracts";
import { computed, List, resource, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { t } from "nsh/i18n";
import { Haptics } from "nsh/mobile";
import { failureKind, requireApi } from "../../data/api";
import { displayLocale } from "../../data/preferences";
import { permissions, timeZone } from "../../data/workspace";
import { formatDateTime } from "../../format";
import {
  ActionButton,
  EmptyState,
  ErrorState,
  failureText,
  Loading,
  Pill,
  type PillTone,
  Segmented,
} from "../../ui/kit";
import {
  confirm,
  Field,
  FormMessage,
  FormSheet,
  Notice,
  Page,
  SheetActions,
  useSave,
} from "./parts";

type Filter = "pending" | "published" | "hidden" | "all";
type Status = ReviewPrivate["status"];

const STATUS: Record<Status, { label: () => string; tone: PillTone }> = {
  pending: { label: () => t("business.reviews.pending"), tone: "warning" },
  published: { label: () => t("business.reviews.published"), tone: "success" },
  hidden: { label: () => t("business.reviews.hidden"), tone: "neutral" },
  withdrawn: { label: () => t("business.reviews.withdrawn"), tone: "neutral" },
};

type Editing = { review: ReviewPrivate; kind: "reply" | "hide" } | null;

export function Reviews() {
  const canSee = () => permissions()?.editCatalog === true;
  const filter = signal<Filter>("pending");
  const before = signal<string | undefined>(undefined);
  const editing = signal<Editing>(null);
  const pending = signal<string | null>(null);
  const notice = signal<{ id: string; text: string } | null>(null);

  let collected: ReviewPrivate[] = [];
  const list = resource(
    () => (canSee() ? { filter: filter(), before: before() } : null),
    async (query) => {
      const result = await requireApi().reviews.admin({
        ...(query.filter === "all" ? {} : { status: query.filter }),
        ...(query.before ? { before: query.before } : {}),
      });
      collected = query.before ? [...collected, ...result.reviews] : result.reviews;
      return { ...result, reviews: collected };
    },
  );
  const reviews = computed(() => list()?.reviews ?? []);

  function reload() {
    if (before() === undefined) void list.refetch();
    else before.set(undefined);
  }

  async function moderate(review: ReviewPrivate, status: "published" | "hidden", reason?: string) {
    await requireApi().reviews.moderate(review.id, {
      version: review.version,
      status,
      ...(reason ? { reason } : {}),
    });
  }

  async function publish(review: ReviewPrivate) {
    const ok = await confirm({
      title: t("business.reviews.publishTitle"),
      message: t("business.reviews.publishMessage", { name: review.publicName ?? "" }),
      action: t("business.reviews.publish"),
    });
    if (!ok) return;
    pending.set(review.id);
    notice.set(null);
    try {
      await moderate(review, "published");
      Haptics.notification("success");
    } catch (error) {
      Haptics.notification("error");
      notice.set({ id: review.id, text: failureText(error) });
    } finally {
      pending.set(null);
      reload();
    }
  }

  return (
    <Page testID="business-reviews" title={t("business.reviews.title")}>
      <If
        when={canSee()}
        else={
          <If when={permissions()} else={<Loading />}>
            <EmptyState
              title={t("business.noAccessTitle")}
              message={t("business.marketing.noAccess")}
            />
          </If>
        }
      >
        <View class="px-4 pt-3">
          <Segmented<Filter>
            options={[
              { value: "pending", label: t("business.reviews.pendingTab") },
              { value: "published", label: t("business.reviews.publishedTab") },
              { value: "hidden", label: t("business.reviews.hiddenTab") },
              { value: "all", label: t("business.reviews.all") },
            ]}
            value={filter()}
            onChange={(value) => {
              before.set(undefined);
              filter.set(value);
            }}
          />
        </View>
        <If
          when={!(list.error() && !list())}
          else={<ErrorState error={list.error()} onRetry={reload} />}
        >
          <If when={list()} else={<Loading />}>
            <List
              testID="reviews-list"
              each={reviews()}
              keyExtractor={(review) => review.id}
              estimatedItemSize={200}
              refreshing={list.loading() && list() !== undefined}
              onRefresh={reload}
              onLoadMore={() => {
                const next = list()?.nextBefore;
                if (next && !list.loading()) before.set(next);
              }}
              style={{ flex: 1 }}
              contentClass="p-4 gap-3"
              empty={() => (
                <EmptyState
                  title={t("business.reviews.emptyTitle")}
                  message={t("business.reviews.emptyMessage")}
                />
              )}
            >
              {(review) => (
                <View
                  testID={`review-${review().id}`}
                  class="gap-2 rounded-(--radius-xl) border border-border bg-card p-4"
                >
                  <View class="flex-row items-center justify-between gap-3">
                    <View class="flex-1 gap-0.5">
                      <Text class="text-base font-semibold text-foreground">
                        {review().publicName ?? t("business.reviews.anonymous")}
                      </Text>
                      <Text
                        class="text-base text-accent-text"
                        accessibilityLabel={t("business.reviews.stars", {
                          count: String(review().rating ?? 0),
                        })}
                      >
                        {stars(review().rating)}
                      </Text>
                    </View>
                    <Pill
                      label={STATUS[review().status].label()}
                      tone={STATUS[review().status].tone}
                    />
                  </View>
                  <If when={review().body}>
                    <Text class="text-base text-foreground">{review().body}</Text>
                  </If>
                  <Text class="text-xs text-muted-foreground">
                    {[
                      formatDateTime(review().createdAt, displayLocale(), timeZone()),
                      review()
                        .services.map((s) => s.name)
                        .join(" · "),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                  <If when={review().status === "hidden" && review().moderationReason}>
                    <Text class="text-sm text-muted-foreground">
                      {t("business.reviews.hiddenBecause", {
                        reason: review().moderationReason ?? "",
                      })}
                    </Text>
                  </If>
                  <If when={review().reply}>
                    <View class="gap-0.5 rounded-(--radius-lg) bg-muted p-3">
                      <Text class="text-xs font-semibold text-muted-foreground">
                        {t("business.reviews.yourReply")}
                      </Text>
                      <Text class="text-sm text-foreground">{review().reply}</Text>
                    </View>
                  </If>
                  <If when={notice()?.id === review().id}>
                    <Notice text={notice()?.text ?? ""} />
                  </If>
                  <If when={review().status !== "withdrawn" && review().body}>
                    <View class="flex-row flex-wrap gap-2 pt-1">
                      <If when={review().status === "published"}>
                        <ActionButton
                          testID={`reply-${review().id}`}
                          class="flex-1"
                          tone="secondary"
                          label={
                            review().reply
                              ? t("business.reviews.editReply")
                              : t("business.reviews.reply")
                          }
                          disabled={pending() !== null}
                          onPress={() => editing.set({ review: review(), kind: "reply" })}
                        />
                      </If>
                      <If when={review().status !== "published"}>
                        <ActionButton
                          testID={`publish-${review().id}`}
                          class="flex-1"
                          label={t("business.reviews.publish")}
                          busy={pending() === review().id}
                          disabled={pending() !== null || !review().sourceEligible}
                          onPress={() => void publish(review())}
                        />
                      </If>
                      <If when={review().status !== "hidden"}>
                        <ActionButton
                          testID={`hide-${review().id}`}
                          class="flex-1"
                          tone="secondary"
                          label={t("business.reviews.hide")}
                          disabled={pending() !== null}
                          onPress={() => editing.set({ review: review(), kind: "hide" })}
                        />
                      </If>
                    </View>
                    <If when={review().status !== "published" && !review().sourceEligible}>
                      <Text class="text-xs text-muted-foreground">
                        {t("business.reviews.notEligible")}
                      </Text>
                    </If>
                  </If>
                </View>
              )}
            </List>
          </If>
        </If>
        <FormSheet
          open={editing() !== null}
          title={
            editing()?.kind === "hide"
              ? t("business.reviews.hideTitle")
              : t("business.reviews.replyTitle")
          }
          onClose={() => editing.set(null)}
        >
          <If when={editing()}>
            {(current) => (
              <ReviewForm
                editing={current()}
                onClose={() => editing.set(null)}
                onSaved={() => {
                  editing.set(null);
                  reload();
                }}
                onConflict={(id, text) => {
                  editing.set(null);
                  notice.set({ id, text });
                  reload();
                }}
                moderate={moderate}
              />
            )}
          </If>
        </FormSheet>
      </If>
    </Page>
  );
}

function stars(rating: number | null): string {
  const value = rating ?? 0;
  return "★".repeat(value) + "☆".repeat(5 - value);
}

function ReviewForm(props: {
  editing: NonNullable<Editing>;
  onClose: () => void;
  onSaved: () => void;
  onConflict: (id: string, text: string) => void;
  moderate: (
    review: ReviewPrivate,
    status: "published" | "hidden",
    reason?: string,
  ) => Promise<void>;
}) {
  const review = props.editing.review;
  const hiding = props.editing.kind === "hide";
  const text = signal(hiding ? "" : (review.reply ?? ""));
  const save = useSave(failureText);

  async function submit(remove = false) {
    await save.run(async () => {
      const value = text().trim();
      try {
        if (hiding) {
          if (value.length < 1) throw new FormMessage(t("business.reviews.reasonRequired"));
          await props.moderate(review, "hidden", value);
        } else if (remove) {
          const ok = await confirm({
            title: t("business.reviews.removeReplyTitle"),
            message: t("business.reviews.removeReplyMessage"),
            action: t("business.reviews.removeReply"),
            destructive: true,
          });
          if (!ok) return false;
          await requireApi().reviews.reply(review.id, review.version, null);
        } else {
          if (!value) throw new FormMessage(t("business.reviews.replyRequired"));
          if (value === (review.reply ?? ""))
            throw new FormMessage(t("business.reviews.noChanges"));
          await requireApi().reviews.reply(review.id, review.version, value);
        }
      } catch (error) {
        if (failureKind(error) === "conflict") {
          Haptics.notification("error");
          props.onConflict(review.id, failureText(error));
          return false;
        }
        throw error;
      }
      props.onSaved();
      return true;
    });
  }

  return (
    <View class="gap-4">
      <If when={!hiding}>
        <View class="gap-1 rounded-(--radius-lg) bg-muted p-3">
          <Text class="text-sm font-semibold text-foreground">{review.publicName ?? ""}</Text>
          <Text class="text-sm text-foreground line-clamp-4">{review.body ?? ""}</Text>
        </View>
      </If>
      <Field
        testID="review-text"
        label={hiding ? t("business.reviews.reason") : t("business.reviews.replyLabel")}
        value={text()}
        onChange={text.set}
        multiline
        maxLength={hiding ? 300 : 1000}
        placeholder={
          hiding ? t("business.reviews.reasonPlaceholder") : t("business.reviews.replyPlaceholder")
        }
        hint={hiding ? t("business.reviews.reasonHint") : t("business.reviews.replyHint")}
      />
      <SheetActions
        testID="review-save"
        saveLabel={hiding ? t("business.reviews.hide") : t("business.reviews.sendReply")}
        destructive={hiding}
        busy={save.busy()}
        failure={save.failure()}
        onSave={() => void submit()}
        onCancel={props.onClose}
      />
      <If when={!hiding && review.reply}>
        <Button
          testID="review-remove-reply"
          onPress={() => void submit(true)}
          disabled={save.busy()}
          class="min-h-12 items-center justify-center rounded-(--radius-lg) active:bg-muted"
        >
          <Text class="text-base font-semibold text-danger-fg">
            {t("business.reviews.removeReply")}
          </Text>
        </Button>
      </If>
    </View>
  );
}
