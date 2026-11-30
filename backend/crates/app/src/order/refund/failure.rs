//! Administrator-facing details from each terminal refund attempt.
use chrono::{DateTime, Utc};
use regex::Regex;
use serde::Serialize;
use std::sync::LazyLock;
use zs_domain::Id;
use zs_domain::payment::refund::{GatewayRefundAttempt, status};
use zs_shared::money::Amount;

#[derive(Debug, Serialize)]
pub struct AdminRefundFailure {
    pub id: Id,
    pub amount: Amount,
    pub created_at: DateTime<Utc>,
    pub stage: &'static str,
    pub message: String,
    pub code: String,
}

impl AdminRefundFailure {
    pub fn from_attempt(attempt: &GatewayRefundAttempt) -> Option<Self> {
        if attempt.status != status::FAILED {
            return None;
        }
        let text = |key: &str| {
            attempt
                .payload
                .get(key)
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
        };
        let failure_code = |key: &str| {
            let code = text(key);
            !code.is_empty()
                && code.len() <= 64
                && !matches!(code, "00000000" | "00000100" | "SUCCESS")
                && !code.bytes().all(|c| c == b'0')
                && code
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
        };
        let code = ["bank_code", "sub_resp_code", "resp_code"]
            .into_iter()
            .find(|k| failure_code(k))
            .map(text)
            .unwrap_or("");
        // A successful query can report a failed refund. Its response description
        // describes the query itself, so use it only with an actual response error.
        let bank = ["bank_message", "bank_desc"]
            .into_iter()
            .map(text)
            .find(|s| !s.is_empty());
        let message = bank
            .or_else(|| {
                failure_code("sub_resp_code")
                    .then(|| text("sub_resp_desc"))
                    .filter(|s| !s.is_empty())
            })
            .or_else(|| failure_code("resp_code").then(|| text("resp_desc")));
        let card_check = matches!(
            attempt.error.as_str(),
            "card_refund_preparation_canceled"
                | "error.internal_error: card converter returned HTTP 409"
                | "error.card_converter_refund_review_required"
        );
        let (stage, reason) = if card_check {
            ("card_check", "")
        } else if let Some(reason) = message.filter(|s| !s.is_empty()) {
            ("channel", reason)
        } else if !attempt.error.is_empty() {
            ("internal", attempt.error.as_str())
        } else {
            ("channel", "")
        };
        Some(Self {
            id: attempt.id,
            amount: attempt.amount,
            created_at: attempt.created_at,
            stage,
            message: display_message(reason),
            code: code.to_owned(),
        })
    }
}

fn display_message(message: &str) -> String {
    // Some receipts prefix the human-readable reason with a merchant account ID.
    static PRIVATE_VALUES: LazyLock<Option<Regex>> = LazyLock::new(|| {
        Regex::new(r"(?i)(bearer\s+|(?:token|secret|password|api[_-]?key)\s*[:=]\s*)\S+|https?://\S+|[\w.+%-]+@[\w.-]+\.[a-z]{2,}|[a-z0-9_./+=-]{20,}|[0-9]{8,}").ok()
    });
    let Some(pattern) = PRIVATE_VALUES.as_ref() else {
        return String::new();
    };
    let message = message.split_whitespace().collect::<Vec<_>>().join(" ");
    let safe = pattern.replace_all(&message, "…");
    safe.trim_start_matches(['…', ' ', ':', '：'])
        .chars()
        .take(300)
        .collect()
}
