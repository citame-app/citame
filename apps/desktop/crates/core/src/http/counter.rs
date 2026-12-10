//! Counter setup, cancellation fees, receipt email and sale attribution. Online only: the server
//! owns the drawer, the fee and the delivery, so none of these are queued.
use super::*;
use crate::billing::counter::{
    CancellationFee, CancellationFeeList, CounterKind, CounterMethod, CounterSetup,
    LineAttribution, counter_method_name, receipt_email, waiver_reason,
};

const COUNTER_METHODS: &str = "/admin/commerce/counter-methods";

impl HttpTransport {
    /// Every counter method of the salon, enabled or not, in its order.
    pub fn counter_methods(&self) -> Result<Vec<CounterMethod>, TransportError> {
        #[derive(serde::Deserialize)]
        struct List {
            methods: Vec<CounterMethod>,
        }
        let list: List = read_response(self.get(&self.agent, COUNTER_METHODS, None)?, false)?;
        Ok(list.methods)
    }

    /// Adds a salon method such as Bizum; it starts enabled.
    pub fn create_counter_method(
        &self,
        name: &str,
        kind: CounterKind,
    ) -> Result<CounterMethod, TransportError> {
        let name = counter_method_name(name)
            .ok_or_else(|| TransportError::BadRequest("Write a method name".into()))?;
        let created: CounterMethod = self.post_json(
            COUNTER_METHODS,
            &serde_json::json!({ "name": name, "kind": kind }),
        )?;
        if created.kind != kind || created.builtin.is_some() {
            return Err(TransportError::Server(
                "Unexpected counter method acknowledgement".into(),
            ));
        }
        Ok(created)
    }

    /// Renames (none restores a built-in name) or turns a method on or off.
    pub fn update_counter_method(
        &self,
        id: uuid::Uuid,
        name: Option<Option<&str>>,
        enabled: Option<bool>,
    ) -> Result<CounterMethod, TransportError> {
        let mut changes = serde_json::Map::new();
        if let Some(name) = name {
            let value = match name {
                Some(name) => serde_json::Value::String(
                    counter_method_name(name)
                        .ok_or_else(|| TransportError::BadRequest("Write a method name".into()))?,
                ),
                None => serde_json::Value::Null,
            };
            changes.insert("name".into(), value);
        }
        if let Some(enabled) = enabled {
            changes.insert("enabled".into(), enabled.into());
        }
        if changes.is_empty() {
            return Err(TransportError::BadRequest("Nothing to change".into()));
        }
        let updated: CounterMethod =
            self.patch_json(&format!("{COUNTER_METHODS}/{id}"), &changes)?;
        if updated.id != id || enabled.is_some_and(|enabled| updated.enabled != enabled) {
            return Err(TransportError::Server(
                "Unexpected counter method acknowledgement".into(),
            ));
        }
        Ok(updated)
    }

    pub fn counter_setup(&self) -> Result<CounterSetup, TransportError> {
        read_response(
            self.get(&self.agent, "/admin/commerce/capabilities", None)?,
            false,
        )
    }

    /// Pending fees, or every fee of one appointment so its details can show the outcome.
    pub fn cancellation_fees(
        &self,
        appointment: Option<uuid::Uuid>,
    ) -> Result<Vec<CancellationFee>, TransportError> {
        let path = match appointment {
            Some(id) => format!("/admin/commerce/cancellation-fees?status=all&appointmentId={id}"),
            None => "/admin/commerce/cancellation-fees".to_owned(),
        };
        let list: CancellationFeeList = read_response(self.get(&self.agent, &path, None)?, false)?;
        if !list.valid()
            || appointment.is_some_and(|id| list.fees.iter().any(|fee| fee.appointment_id != id))
        {
            return Err(TransportError::Server("Invalid cancellation fees".into()));
        }
        Ok(list.fees)
    }

    /// Opens (or reopens) the counter receipt that collects the fee.
    pub fn charge_cancellation_fee(
        &self,
        fee: &CancellationFee,
    ) -> Result<AppointmentCheckout, TransportError> {
        let receipt = self.post_json(
            &format!("/admin/commerce/cancellation-fees/{}/checkout", fee.id),
            &serde_json::json!({ "idempotencyKey": uuid::Uuid::now_v7() }),
        )?;
        let receipt = validate_checkout(receipt, None, None)?;
        if receipt.total_cents != fee.amount_cents {
            return Err(TransportError::Server(
                "Unexpected cancellation fee receipt".into(),
            ));
        }
        Ok(receipt)
    }

    pub fn waive_cancellation_fee(
        &self,
        fee: uuid::Uuid,
        reason: &str,
    ) -> Result<CancellationFee, TransportError> {
        let reason = waiver_reason(reason)
            .ok_or_else(|| TransportError::BadRequest("Write why the fee is waived".into()))?;
        let waived: CancellationFee = self.post_json(
            &format!("/admin/commerce/cancellation-fees/{fee}/waive"),
            &serde_json::json!({ "reason": reason }),
        )?;
        if waived.id != fee {
            return Err(TransportError::Server(
                "Unexpected waiver acknowledgement".into(),
            ));
        }
        Ok(waived)
    }

    /// The client's address, offered as the default recipient.
    pub fn receipt_recipient(&self, receipt: uuid::Uuid) -> Result<Option<String>, TransportError> {
        #[derive(serde::Deserialize)]
        struct Recipient {
            email: Option<String>,
        }
        let recipient: Recipient = read_response(
            self.get(
                &self.agent,
                &format!("/admin/commerce/checkouts/{receipt}/email"),
                None,
            )?,
            false,
        )?;
        Ok(recipient.email)
    }

    /// Queues the receipt email; returns the address it goes to.
    pub fn email_receipt(
        &self,
        receipt: uuid::Uuid,
        email: &str,
    ) -> Result<String, TransportError> {
        #[derive(serde::Deserialize)]
        struct Queued {
            status: String,
            email: String,
        }
        let email = receipt_email(email)
            .ok_or_else(|| TransportError::BadRequest("Invalid email address".into()))?;
        let queued: Queued = self.post_json(
            &format!("/admin/commerce/checkouts/{receipt}/email"),
            &serde_json::json!({ "email": email }),
        )?;
        if queued.status != "queued" || !queued.email.eq_ignore_ascii_case(&email) {
            return Err(TransportError::Server(
                "Unexpected email acknowledgement".into(),
            ));
        }
        Ok(queued.email)
    }

    /// Credits receipt lines to other professionals; the amounts and the invoice stay as they are.
    pub fn reassign_checkout_lines(
        &self,
        checkout: &AppointmentCheckout,
        lines: &[LineAttribution],
    ) -> Result<AppointmentCheckout, TransportError> {
        if lines.is_empty()
            || !lines.iter().all(|line| {
                checkout
                    .lines
                    .iter()
                    .any(|candidate| candidate.id == line.id)
            })
        {
            return Err(TransportError::BadRequest("Choose receipt lines".into()));
        }
        let id = parse_id(&checkout.id)?;
        let appointment = checkout
            .appointment_id
            .as_deref()
            .map(parse_id)
            .transpose()?;
        let updated = self.put_json(
            &format!("/admin/commerce/checkouts/{id}/attribution"),
            &serde_json::json!({ "lines": lines }),
        )?;
        let updated = validate_checkout(updated, appointment, checkout.external_balance)?;
        if updated.total_cents != checkout.total_cents
            || !lines.iter().all(|line| {
                updated.lines.iter().any(|candidate| {
                    candidate.id == line.id && candidate.staff_id == Some(line.staff_id)
                })
            })
        {
            return Err(TransportError::Server(
                "Unexpected attribution acknowledgement".into(),
            ));
        }
        Ok(updated)
    }
}
