//! Server-side smart client segments (`/admin/clients/segments`, `/ids`, `/:id/lifetime`).
use super::{HttpTransport, TransportError, parse_id, read_response};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Segment {
    New,
    Loyal,
    Birthday,
    Lapsed,
    NeverBooked,
    Today,
    GiftCard,
    Pass,
    Blocked,
}

impl Segment {
    pub const ALL: [Self; 9] = [
        Self::New,
        Self::Loyal,
        Self::Birthday,
        Self::Lapsed,
        Self::NeverBooked,
        Self::Today,
        Self::GiftCard,
        Self::Pass,
        Self::Blocked,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::New => "new",
            Self::Loyal => "loyal",
            Self::Birthday => "birthday",
            Self::Lapsed => "lapsed",
            Self::NeverBooked => "never_booked",
            Self::Today => "today",
            Self::GiftCard => "gift_card",
            Self::Pass => "pass",
            Self::Blocked => "blocked",
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
pub struct SegmentCount {
    pub segment: Segment,
    pub count: u32,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SegmentCounts {
    pub lapsed_days: u32,
    pub segments: Vec<SegmentCount>,
}

impl SegmentCounts {
    pub fn count(&self, segment: Segment) -> Option<u32> {
        self.segments
            .iter()
            .find(|entry| entry.segment == segment)
            .map(|entry| entry.count)
    }
}

#[derive(Clone, Debug, Deserialize)]
pub struct ClientIds {
    pub ids: Vec<String>,
    pub total: u32,
}

/// Completed visits and, with financial access, net collected over the client's lifetime.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Lifetime {
    pub visits: u32,
    pub net_cents: Option<i64>,
}

impl HttpTransport {
    pub fn client_segment_counts(&self) -> Result<SegmentCounts, TransportError> {
        read_response(
            self.get(&self.agent, "/admin/clients/segments", None)?,
            false,
        )
    }

    pub fn client_segment_ids(&self, segment: Segment) -> Result<ClientIds, TransportError> {
        read_response(
            self.get(
                &self.agent,
                &format!("/admin/clients/ids?segment={}", segment.as_str()),
                None,
            )?,
            false,
        )
    }

    pub fn client_lifetime(&self, id: &str) -> Result<Lifetime, TransportError> {
        read_response(
            self.get(
                &self.agent,
                &format!("/admin/clients/{}/lifetime", parse_id(id)?),
                None,
            )?,
            false,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn segment_payloads_parse() {
        let counts: SegmentCounts = serde_json::from_str(
            r#"{"lapsedDays":60,"segments":[{"segment":"never_booked","count":4},{"segment":"gift_card","count":1}]}"#,
        )
        .unwrap();
        assert_eq!(counts.count(Segment::NeverBooked), Some(4));
        assert_eq!(counts.count(Segment::Loyal), None);
        let lifetime: Lifetime = serde_json::from_str(r#"{"visits":3,"netCents":null}"#).unwrap();
        assert_eq!((lifetime.visits, lifetime.net_cents), (3, None));
        assert!(Segment::ALL.iter().all(|segment| {
            serde_json::to_string(segment).unwrap() == format!("\"{}\"", segment.as_str())
        }));
    }
}
