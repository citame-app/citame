//! "Tasas de cancelación" in Por cobrar: late-cancellation and no-show fees the deposit did not
//! cover. Staff charge them at the counter or waive them with a reason; cards are never charged
//! automatically.
use super::*;
use sob_core::billing::counter::{CancellationFee, CancellationFeeKind, waiver_reason};

#[derive(Default)]
pub(in crate::root) struct FeeDesk {
    fees: Vec<CancellationFee>,
    request: Option<Arc<()>>,
    waiving: Option<Waiver>,
    busy: Option<Uuid>,
    error: Option<Key>,
}

struct Waiver {
    fee: Uuid,
    reason: Entity<TextField>,
    _changed: Subscription,
}

#[cfg(test)]
impl FeeDesk {
    pub(super) fn set_fees(&mut self, fees: Vec<CancellationFee>) {
        self.fees = fees;
        self.request = None;
    }

    pub(super) fn is_waiving(&self, fee: Uuid) -> bool {
        self.waiving
            .as_ref()
            .is_some_and(|waiver| waiver.fee == fee)
    }
}

impl Root {
    pub(super) fn load_cancellation_fees(&mut self, cx: &mut Context<Self>) {
        let transport = self
            .svc
            .transport()
            .filter(|_| self.status.connectivity == Connectivity::Online);
        let Overlay::Unpaid(desk) = &mut self.overlay else {
            return;
        };
        let Some(transport) = transport else {
            return;
        };
        let request = Arc::new(());
        desk.fees.request = Some(request.clone());
        cx.spawn(async move |root, cx| {
            let result = cx
                .background_executor()
                .spawn(async move { transport.cancellation_fees(None) })
                .await;
            let _ = root.update(cx, |root, cx| {
                let Overlay::Unpaid(desk) = &mut root.overlay else {
                    return;
                };
                if !desk
                    .fees
                    .request
                    .as_ref()
                    .is_some_and(|actual| Arc::ptr_eq(actual, &request))
                {
                    return;
                }
                desk.fees.request = None;
                match result {
                    Ok(fees) => desk.fees.fees = fees,
                    // Staff without sales access simply do not see the section.
                    Err(TransportError::Forbidden(_)) => desk.fees.fees.clear(),
                    Err(_) => desk.fees.error = Some(Key::CancellationFeeFailed),
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn charge_cancellation_fee(&mut self, id: Uuid, cx: &mut Context<Self>) {
        let transport = self
            .svc
            .transport()
            .filter(|_| self.status.connectivity == Connectivity::Online);
        let revision = self
            .svc
            .store
            .live_view_revision("commerce")
            .unwrap_or_default();
        let Overlay::Unpaid(desk) = &mut self.overlay else {
            return;
        };
        let (Some(transport), None) = (transport, desk.fees.busy) else {
            return;
        };
        let Some(fee) = desk.fees.fees.iter().find(|fee| fee.id == id).cloned() else {
            return;
        };
        desk.fees.busy = Some(id);
        desk.fees.error = None;
        cx.notify();
        cx.spawn(async move |root, cx| {
            let result = cx
                .background_executor()
                .spawn(async move { transport.charge_cancellation_fee(&fee) })
                .await;
            let _ = root.update(cx, |root, cx| {
                let Overlay::Unpaid(desk) = &mut root.overlay else {
                    return;
                };
                if desk.fees.busy != Some(id) {
                    return;
                }
                desk.fees.busy = None;
                match result {
                    Ok(receipt) => {
                        root.overlay = Overlay::WalkInReceipt(
                            checkout::CheckoutReview::from_receipt(receipt, revision, cx),
                        );
                        root.svc.wake(Wake::Manual);
                    }
                    Err(_) => desk.fees.error = Some(Key::CancellationFeeFailed),
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn start_fee_waiver(&mut self, id: Uuid, cx: &mut Context<Self>) {
        let placeholder = self.t(Key::CancellationFeeReason);
        let Overlay::Unpaid(desk) = &mut self.overlay else {
            return;
        };
        if desk.fees.busy.is_some() {
            return;
        }
        let reason = cx.new(|cx| TextField::new(placeholder, false, cx));
        let changed = cx.observe(&reason, |_, _, cx| cx.notify());
        desk.fees.waiving = Some(Waiver {
            fee: id,
            reason,
            _changed: changed,
        });
        desk.fees.error = None;
        cx.notify();
    }

    fn confirm_fee_waiver(&mut self, cx: &mut Context<Self>) {
        let transport = self
            .svc
            .transport()
            .filter(|_| self.status.connectivity == Connectivity::Online);
        let Overlay::Unpaid(desk) = &mut self.overlay else {
            return;
        };
        let (Some(transport), None) = (transport, desk.fees.busy) else {
            return;
        };
        let Some(waiver) = &desk.fees.waiving else {
            return;
        };
        let Some(reason) = waiver_reason(waiver.reason.read(cx).text()) else {
            return;
        };
        let id = waiver.fee;
        desk.fees.busy = Some(id);
        cx.notify();
        cx.spawn(async move |root, cx| {
            let result = cx
                .background_executor()
                .spawn(async move { transport.waive_cancellation_fee(id, &reason) })
                .await;
            let _ = root.update(cx, |root, cx| {
                let Overlay::Unpaid(desk) = &mut root.overlay else {
                    return;
                };
                if desk.fees.busy != Some(id) {
                    return;
                }
                desk.fees.busy = None;
                match result {
                    Ok(_) => {
                        desk.fees.waiving = None;
                        desk.fees.fees.retain(|fee| fee.id != id);
                    }
                    Err(_) => desk.fees.error = Some(Key::CancellationFeeFailed),
                }
                cx.notify();
            });
        })
        .detach();
    }

    pub(super) fn render_cancellation_fees(
        &self,
        desk: &Desk,
        cx: &mut Context<Self>,
    ) -> gpui::Div {
        let fees = &desk.fees;
        if fees.fees.is_empty() && fees.error.is_none() {
            return div();
        }
        let can_waive = self.counter_setup.permissions.refunds;
        let amount = |key, cents: u32| {
            i18n::fill(
                self.t(key),
                &[("amount", &self.amount_label(cents.into(), "EUR"))],
            )
        };
        div()
            .debug_selector(|| "cancellation-fees".to_owned())
            .flex()
            .flex_col()
            .gap_2()
            .child(
                div()
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(self.t(Key::CancellationFees)),
            )
            .when_some(fees.error, |view, key| {
                view.child(
                    div()
                        .text_sm()
                        .text_color(theme::conflict_fg())
                        .child(self.t(key)),
                )
            })
            .children(fees.fees.iter().map(|fee| {
                let id = fee.id;
                let busy = fees.busy == Some(id);
                let waiving = fees.waiving.as_ref().filter(|waiver| waiver.fee == id);
                let kind = match fee.kind {
                    CancellationFeeKind::LateCancellation => Key::CancellationFeeLate,
                    CancellationFeeKind::NoShow => Key::CancellationFeeNoShow,
                };
                let starts = fee.starts_at.with_timezone(&self.tz);
                div()
                    .flex()
                    .flex_col()
                    .gap_1()
                    .p_2()
                    .border_1()
                    .border_color(theme::line_soft())
                    .rounded(theme::radius_md())
                    .child(div().font_weight(FontWeight::MEDIUM).child(format!(
                        "{} · {}",
                        fee.client_name,
                        self.t(kind)
                    )))
                    .child(div().text_sm().child(format!(
                        "{} {} · {}",
                        i18n::date_label(self.locale, starts.date_naive()),
                        starts.format("%H:%M"),
                        fee.service_names.join(", ")
                    )))
                    .when(fee.covered_cents > 0, |view| {
                        view.child(
                            div()
                                .text_sm()
                                .child(amount(Key::CancellationFeeCovered, fee.covered_cents)),
                        )
                    })
                    .child(div().child(amount(Key::CancellationFeeDue, fee.amount_cents)))
                    .child(if busy {
                        div().child(self.t(Key::CheckoutLoading))
                    } else if let Some(waiver) = waiving {
                        let valid = waiver_reason(waiver.reason.read(cx).text()).is_some();
                        div()
                            .flex()
                            .flex_col()
                            .gap_2()
                            .child(self.label(Key::CancellationFeeReason))
                            .child(waiver.reason.clone())
                            .child(
                                div()
                                    .flex()
                                    .gap_2()
                                    .when(valid, |view| {
                                        view.child(
                                            self.button(
                                                SharedString::from(format!(
                                                    "fee-waive-confirm-{id}"
                                                )),
                                                self.t(Key::CancellationFeeConfirmWaive),
                                                Kind::Danger,
                                                cx.listener(|root, _, _, cx| {
                                                    root.confirm_fee_waiver(cx)
                                                }),
                                            )
                                            .debug_selector(move || {
                                                format!("fee-waive-confirm-{id}")
                                            }),
                                        )
                                    })
                                    .child(self.button(
                                        SharedString::from(format!("fee-waive-cancel-{id}")),
                                        self.t(Key::Back),
                                        Kind::Ghost,
                                        cx.listener(|root, _, _, cx| {
                                            if let Overlay::Unpaid(desk) = &mut root.overlay {
                                                desk.fees.waiving = None;
                                                cx.notify();
                                            }
                                        }),
                                    )),
                            )
                    } else {
                        div()
                            .flex()
                            .flex_wrap()
                            .gap_2()
                            .child(
                                self.button(
                                    SharedString::from(format!("fee-charge-{id}")),
                                    self.t(Key::CancellationFeeCharge),
                                    Kind::Primary,
                                    cx.listener(move |root, _, _, cx| {
                                        root.charge_cancellation_fee(id, cx)
                                    }),
                                )
                                .debug_selector(move || format!("fee-charge-{id}")),
                            )
                            .when(can_waive, |view| {
                                view.child(
                                    self.button(
                                        SharedString::from(format!("fee-waive-{id}")),
                                        self.t(Key::CancellationFeeWaive),
                                        Kind::Ghost,
                                        cx.listener(move |root, _, _, cx| {
                                            root.start_fee_waiver(id, cx)
                                        }),
                                    )
                                    .debug_selector(move || format!("fee-waive-{id}")),
                                )
                            })
                    })
            }))
    }
}
