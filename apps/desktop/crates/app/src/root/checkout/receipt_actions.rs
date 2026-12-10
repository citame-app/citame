//! Counter setup (payment methods, tips, footer), the receipt email and "Assign sale". All online:
//! the server decides the recipient, the rate limit and who may reassign a sale.
use super::*;
use sob_core::billing::counter::{CounterChoice, CounterSetup, LineAttribution, receipt_email};

pub(super) struct EmailEditor {
    field: Entity<TextField>,
    _changed: Subscription,
    busy: bool,
    sent: Option<String>,
    failed: Option<Key>,
}

pub(super) struct AssignEditor {
    lines: Vec<(Uuid, Option<Uuid>)>,
    busy: bool,
    failed: bool,
}

/// The name shown for a counter payment choice.
pub(super) fn choice_label(root: &Root, choice: &CounterChoice) -> String {
    choice
        .name
        .clone()
        .unwrap_or_else(|| root.t(tender_label(choice.tender)).to_owned())
}

impl Root {
    /// Reloads the methods, tips switch and footer the salon set; the last known setup stays in
    /// use while offline.
    pub(in crate::root) fn refresh_counter_setup(&mut self, cx: &mut Context<Self>) {
        let Some(transport) = self
            .svc
            .transport()
            .filter(|_| self.status.connectivity == Connectivity::Online)
        else {
            return;
        };
        let session = self.svc.session.clone();
        cx.spawn(async move |root, cx| {
            let setup = cx
                .background_executor()
                .spawn(async move { transport.counter_setup() })
                .await;
            let _ = root.update(cx, |root, cx| {
                if !Arc::ptr_eq(&session, &root.svc.session) {
                    return;
                }
                if let Ok(setup) = setup {
                    root.apply_counter_setup(setup, cx);
                }
            });
        })
        .detach();
    }

    pub(in crate::root) fn apply_counter_setup(
        &mut self,
        setup: CounterSetup,
        cx: &mut Context<Self>,
    ) {
        if *self.counter_setup != setup {
            let choices = setup.choices();
            self.counter_setup = Arc::new(setup);
            if let Some(CheckoutReview::Receipt(form)) = self.checkout_review_mut()
                && form.request.is_none()
                && form
                    .counter
                    .as_ref()
                    .is_some_and(|choice| !choices.contains(choice))
            {
                form.counter = None;
                form.selected = None;
            }
            cx.notify();
        }
    }

    fn open_receipt_email(&mut self, cx: &mut Context<Self>) {
        let Some(transport) = self.svc.transport() else {
            return;
        };
        let placeholder = self.t(Key::ReceiptEmailAddress);
        let Some(CheckoutReview::Receipt(form)) = self.checkout_review_mut() else {
            return;
        };
        let Ok(id) = form.receipt.id.parse::<Uuid>() else {
            return;
        };
        let field = cx.new(|cx| TextField::new(placeholder, false, cx));
        let changed = cx.observe(&field, |_, _, cx| cx.notify());
        form.email = Some(EmailEditor {
            field: field.clone(),
            _changed: changed,
            busy: false,
            sent: None,
            failed: None,
        });
        cx.notify();
        cx.spawn(async move |root, cx| {
            let recipient = cx
                .background_executor()
                .spawn(async move { transport.receipt_recipient(id) })
                .await;
            let _ = root.update(cx, |_, cx| {
                if let Ok(Some(email)) = recipient {
                    field.update(cx, |field, cx| {
                        if field.text().is_empty() {
                            field.set_text(&email, cx);
                        }
                    });
                }
            });
        })
        .detach();
    }

    fn send_receipt_email(&mut self, cx: &mut Context<Self>) {
        let Some(transport) = self
            .svc
            .transport()
            .filter(|_| self.status.connectivity == Connectivity::Online)
        else {
            return;
        };
        let Some(CheckoutReview::Receipt(form)) = self.checkout_review_mut() else {
            return;
        };
        let Ok(id) = form.receipt.id.parse::<Uuid>() else {
            return;
        };
        let Some(editor) = form.email.as_mut().filter(|editor| !editor.busy) else {
            return;
        };
        let Some(address) = receipt_email(editor.field.read(cx).text()) else {
            editor.failed = Some(Key::ReceiptEmailInvalid);
            cx.notify();
            return;
        };
        editor.busy = true;
        editor.failed = None;
        editor.sent = None;
        cx.notify();
        cx.spawn(async move |root, cx| {
            let result = cx
                .background_executor()
                .spawn(async move { transport.email_receipt(id, &address) })
                .await;
            let _ = root.update(cx, |root, cx| {
                let Some(CheckoutReview::Receipt(form)) = root.checkout_review_mut() else {
                    return;
                };
                if form.receipt.id.parse::<Uuid>().ok() != Some(id) {
                    return;
                }
                if let Some(editor) = form.email.as_mut() {
                    editor.busy = false;
                    match result {
                        Ok(email) => editor.sent = Some(email),
                        Err(_) => editor.failed = Some(Key::ReceiptEmailFailed),
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }

    pub(super) fn render_receipt_email(
        &self,
        form: &ReceiptForm,
        cx: &mut Context<Self>,
    ) -> gpui::Div {
        let online = self.status.connectivity == Connectivity::Online;
        if form.receipt.status == "void" || !online || !form.is_idle() {
            return div();
        }
        let Some(editor) = &form.email else {
            return div().child(
                self.button(
                    "receipt-email",
                    self.t(Key::ReceiptEmail),
                    Kind::Ghost,
                    cx.listener(|root, _, _, cx| root.open_receipt_email(cx)),
                )
                .debug_selector(|| "receipt-email".to_owned()),
            );
        };
        div()
            .flex()
            .flex_col()
            .gap_2()
            .child(self.label(Key::ReceiptEmailAddress))
            .child(editor.field.clone())
            .when_some(editor.failed, |view, key| {
                view.child(
                    div()
                        .text_sm()
                        .text_color(theme::conflict_fg())
                        .child(self.t(key)),
                )
            })
            .when_some(editor.sent.as_ref(), |view, email| {
                view.child(
                    div()
                        .debug_selector(|| "receipt-email-sent".to_owned())
                        .text_sm()
                        .child(i18n::fill(
                            self.t(Key::ReceiptEmailSent),
                            &[("email", email)],
                        )),
                )
            })
            .child(if editor.busy {
                div().child(self.t(Key::CheckoutLoading))
            } else {
                div().child(self.button(
                    "receipt-email-send",
                    self.t(Key::ReceiptEmailSend),
                    Kind::Primary,
                    cx.listener(|root, _, _, cx| root.send_receipt_email(cx)),
                ))
            })
    }

    fn open_assign_sale(&mut self, cx: &mut Context<Self>) {
        let Some(CheckoutReview::Receipt(form)) = self.checkout_review_mut() else {
            return;
        };
        form.assign = Some(AssignEditor {
            lines: form
                .receipt
                .lines
                .iter()
                .map(|line| (line.id, line.staff_id))
                .collect(),
            busy: false,
            failed: false,
        });
        cx.notify();
    }

    fn assign_line(&mut self, line: Uuid, staff: Uuid, cx: &mut Context<Self>) {
        if let Some(CheckoutReview::Receipt(form)) = self.checkout_review_mut()
            && let Some(editor) = form.assign.as_mut().filter(|editor| !editor.busy)
            && let Some(entry) = editor.lines.iter_mut().find(|(id, _)| *id == line)
        {
            entry.1 = Some(staff);
            cx.notify();
        }
    }

    fn save_assign_sale(&mut self, cx: &mut Context<Self>) {
        let Some(transport) = self
            .svc
            .transport()
            .filter(|_| self.status.connectivity == Connectivity::Online)
        else {
            return;
        };
        let Some(CheckoutReview::Receipt(form)) = self.checkout_review_mut() else {
            return;
        };
        let receipt = form.receipt.clone();
        let Some(editor) = form.assign.as_mut().filter(|editor| !editor.busy) else {
            return;
        };
        let changes: Vec<_> = editor
            .lines
            .iter()
            .filter_map(|(id, staff)| {
                let staff = (*staff)?;
                let current = receipt.lines.iter().find(|line| line.id == *id)?.staff_id;
                (current != Some(staff)).then_some(LineAttribution {
                    id: *id,
                    staff_id: staff,
                })
            })
            .collect();
        if changes.is_empty() {
            form.assign = None;
            cx.notify();
            return;
        }
        editor.busy = true;
        editor.failed = false;
        cx.notify();
        let session = self.svc.session.clone();
        cx.spawn(async move |root, cx| {
            let reviewed = receipt.clone();
            let result = cx
                .background_executor()
                .spawn(async move { transport.reassign_checkout_lines(&receipt, &changes) })
                .await;
            let _ = root.update(cx, |root, cx| {
                if !Arc::ptr_eq(&session, &root.svc.session) {
                    return;
                }
                let Some(CheckoutReview::Receipt(form)) = root.checkout_review_mut() else {
                    return;
                };
                if !Arc::ptr_eq(&form.receipt, &reviewed) {
                    return;
                }
                match result {
                    Ok(updated) => {
                        form.receipt = Arc::new(updated);
                        form.assign = None;
                    }
                    Err(_) => {
                        if let Some(editor) = form.assign.as_mut() {
                            editor.busy = false;
                            editor.failed = true;
                        }
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }

    pub(super) fn render_assign_sale(
        &self,
        form: &ReceiptForm,
        cx: &mut Context<Self>,
    ) -> gpui::Div {
        let online = self.status.connectivity == Connectivity::Online;
        if !self.counter_setup.permissions.manage_commissions
            || form.receipt.status == "void"
            || form.receipt.lines.is_empty()
            || !online
            || !form.is_idle()
        {
            return div();
        }
        let Some(editor) = &form.assign else {
            return div().child(
                self.button(
                    "assign-sale",
                    self.t(Key::AssignSale),
                    Kind::Ghost,
                    cx.listener(|root, _, _, cx| root.open_assign_sale(cx)),
                )
                .debug_selector(|| "assign-sale".to_owned()),
            );
        };
        let staff: Vec<(Uuid, String)> = self
            .staff
            .iter()
            .filter(|staff| staff.active)
            .filter_map(|staff| Some((staff.id.parse().ok()?, staff.display_name.clone())))
            .collect();
        div()
            .flex()
            .flex_col()
            .gap_2()
            .child(
                div()
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(self.t(Key::AssignSale)),
            )
            .child(div().text_sm().child(self.t(Key::AssignSaleHelp)))
            .children(form.receipt.lines.iter().map(|line| {
                let chosen = editor
                    .lines
                    .iter()
                    .find(|(id, _)| *id == line.id)
                    .and_then(|(_, staff)| *staff);
                let line_id = line.id;
                div()
                    .flex()
                    .flex_col()
                    .gap_1()
                    .child(format!("{} × {}", line.quantity, line.description))
                    .child(div().flex().flex_wrap().gap_2().children(staff.iter().map(
                        |(id, name)| {
                            let staff_id = *id;
                            self.chip(
                                SharedString::from(format!("assign-{line_id}-{staff_id}")),
                                name.clone(),
                                chosen == Some(staff_id),
                                cx.listener(move |root, _, _, cx| {
                                    root.assign_line(line_id, staff_id, cx)
                                }),
                            )
                        },
                    )))
            }))
            .when(editor.failed, |view| {
                view.child(
                    div()
                        .text_sm()
                        .text_color(theme::conflict_fg())
                        .child(self.t(Key::AssignSaleFailed)),
                )
            })
            .child(if editor.busy {
                div().child(self.t(Key::CheckoutLoading))
            } else {
                div().child(self.button(
                    "assign-sale-save",
                    self.t(Key::AssignSaleSave),
                    Kind::Primary,
                    cx.listener(|root, _, _, cx| root.save_assign_sale(cx)),
                ))
            })
    }
}
