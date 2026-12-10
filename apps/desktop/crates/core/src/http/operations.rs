//! Cash drawers, provider payouts, internal consumption and the monthly message counter. Online
//! only: the server owns the drawers, reads the provider and counts the deliveries, so none of
//! these are queued.
use super::*;
use crate::billing::CashSession;
use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CashDrawers {
    pub sessions: Vec<CashSession>,
    #[serde(default)]
    pub closed: Vec<CashSession>,
    pub max_open: u32,
    #[serde(default)]
    pub per_staff: bool,
    #[serde(default)]
    pub can_reopen: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderPayout {
    pub id: String,
    pub amount_cents: i64,
    pub currency: String,
    pub status: String,
    pub arrival_date: Option<String>,
    pub created_at: String,
    #[serde(default)]
    pub description: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderBalance {
    pub available_cents: i64,
    pub pending_cents: i64,
}

/// `provider` lists the gateway's payouts, `manual` means the bank settlement file is imported
/// on the web, and `none` means no card gateway is configured.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderPayouts {
    pub mode: String,
    pub provider: Option<String>,
    #[serde(default)]
    pub environment: Option<String>,
    #[serde(default)]
    pub balance: Option<ProviderBalance>,
    #[serde(default)]
    pub payouts: Vec<ProviderPayout>,
    #[serde(default)]
    pub next_cursor: Option<String>,
}

/// Messages sent on one channel this month and last month.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelUsage {
    pub channel: String,
    pub current: u32,
    pub previous: u32,
}

/// This month's messages of one source (a campaign, an automation, appointment notices…).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageUsageSource {
    pub kind: String,
    pub id: Option<uuid::Uuid>,
    pub name: Option<String>,
    pub channel: String,
    pub count: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageUsage {
    pub month: String,
    pub previous_month: String,
    pub channels: Vec<ChannelUsage>,
    #[serde(default)]
    pub sources: Vec<MessageUsageSource>,
}

impl MessageUsage {
    pub fn total(&self) -> u32 {
        self.channels.iter().map(|row| row.current).sum()
    }
}

/// One product consumed by the salon itself, taken out of stock without a sale.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InternalUseLine {
    pub product_id: uuid::Uuid,
    pub quantity: u32,
}

impl HttpTransport {
    pub fn cash_drawers(&self) -> Result<CashDrawers, TransportError> {
        read_response(
            self.get(&self.agent, "/admin/commerce/cash-sessions/drawers", None)?,
            false,
        )
    }

    /// Reopens a closed drawer; the server checks the permission and audits the reason.
    pub fn reopen_cash_session(
        &self,
        id: uuid::Uuid,
        reason: &str,
    ) -> Result<CashSession, TransportError> {
        let reason = reason.trim();
        if !(3..=300).contains(&reason.chars().count()) {
            return Err(TransportError::Server("Invalid reopen reason".into()));
        }
        let path = format!("/admin/commerce/cash-sessions/{id}/reopen");
        let session: CashSession =
            self.post_json(&path, &serde_json::json!({ "reason": reason }))?;
        if session.id != id || session.closed_at.is_some() {
            return Err(TransportError::Server(
                "Unexpected cash register acknowledgement".into(),
            ));
        }
        Ok(session)
    }

    pub fn provider_payouts(&self, after: Option<&str>) -> Result<ProviderPayouts, TransportError> {
        let path = match after {
            Some(cursor) if valid_payout_id(cursor) => {
                format!("/admin/commerce/payouts?after={cursor}")
            }
            Some(_) => return Err(TransportError::Server("Invalid payout cursor".into())),
            None => "/admin/commerce/payouts".to_owned(),
        };
        read_response(self.get(&self.agent, &path, None)?, false)
    }

    /// Sends this month's counter, or the given `YYYY-MM` month's.
    pub fn message_usage(&self, month: Option<&str>) -> Result<MessageUsage, TransportError> {
        let path = match month {
            Some(month) if valid_month(month) => format!("/admin/marketing/usage?month={month}"),
            Some(_) => return Err(TransportError::Server("Invalid month".into())),
            None => "/admin/marketing/usage".to_owned(),
        };
        read_response(self.get(&self.agent, &path, None)?, false)
    }

    pub fn record_internal_use(
        &self,
        lines: &[InternalUseLine],
        reason: &str,
        staff_id: Option<uuid::Uuid>,
        idempotency_key: uuid::Uuid,
    ) -> Result<serde_json::Value, TransportError> {
        if lines.is_empty() || lines.len() > 50 || lines.iter().any(|line| line.quantity == 0) {
            return Err(TransportError::Server("Invalid internal use".into()));
        }
        self.post_json(
            "/admin/inventory/internal-use",
            &serde_json::json!({
                "lines": lines,
                "reason": reason.trim(),
                "staffId": staff_id,
                "idempotencyKey": idempotency_key,
            }),
        )
    }
}

pub fn valid_payout_id(value: &str) -> bool {
    value.strip_prefix("po_").is_some_and(|rest| {
        (6..=255).contains(&rest.len()) && rest.bytes().all(|b| b.is_ascii_alphanumeric())
    })
}

pub fn valid_month(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 7
        && bytes[4] == b'-'
        && bytes[..4].iter().chain(&bytes[5..]).all(u8::is_ascii_digit)
        && matches!(value[5..].parse::<u8>(), Ok(1..=12))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_payout_cursors_and_months() {
        assert!(valid_payout_id("po_1Abc23XYZ"));
        assert!(!valid_payout_id("po_1&x=y"));
        assert!(!valid_payout_id("tr_123456"));
        assert!(valid_month("2026-12"));
        assert!(!valid_month("2026-13"));
        assert!(!valid_month("26-12"));
    }

    #[test]
    fn reads_the_message_counter() {
        let usage: MessageUsage = serde_json::from_value(serde_json::json!({
            "month": "2026-12",
            "previousMonth": "2026-11",
            "channels": [
                { "channel": "email", "current": 3, "previous": 1 },
                { "channel": "sms", "current": 2, "previous": 0 },
                { "channel": "whatsapp", "current": 1, "previous": 4 }
            ],
            "sources": [{ "kind": "campaign", "id": null, "name": "Navidad", "channel": "sms", "count": 2 }]
        }))
        .unwrap();
        assert_eq!(usage.total(), 6);
        assert_eq!(usage.sources[0].count, 2);
    }
}
