//! Durable original-route gateway refund attempts.

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::Map;
use zs_shared::money::Amount;

use crate::{Id, Result};

pub mod status {
    pub const PREPARING: &str = "preparing";
    pub const PENDING: &str = "pending";
    pub const PREPARATION_CANCELING: &str = "prepare_canceling";
    pub const WALLET_CANCELING: &str = "wallet_canceling";
    pub const MANUAL_PREPARING: &str = "manual_preparing";
    pub const MANUAL_LOCKING: &str = "manual_locking";
    pub const MANUAL_AWAITING: &str = "manual_awaiting";
    pub const MANUAL_CANCELING: &str = "manual_canceling";
    pub const MANUAL_CANCELED: &str = "manual_canceled";
    pub const FAILED: &str = "failed";
    pub const SUCCEEDED: &str = "succeeded";
}

/// Administrator-only approval; persisted independently of provider response payloads.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct AdminRefundOptions {
    pub admin_id: Option<Id>,
    pub force_refund: bool,
    pub restock_cards: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct GatewayRefundAttempt {
    pub id: Id,
    pub order_id: Id,
    pub payment_id: Id,
    pub channel_id: Id,
    pub request_date: String,
    pub refund_no: String,
    pub provider_ref: String,
    pub amount: Amount,
    pub status: String,
    pub remark: String,
    pub payment_fee_refunded: bool,
    pub card_confirmed: bool,
    pub admin_options: AdminRefundOptions,
    pub payload: Map<String, serde_json::Value>,
    pub error: String,
    pub refund_record_id: Option<Id>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

impl GatewayRefundAttempt {
    /// A cancelled card preparation never reached the payment provider. Older online
    /// attempts recorded the converter conflict as text and left provider payload empty.
    pub fn buyer_can_retry_preparation(&self) -> bool {
        self.status == status::FAILED
            && self.remark == "buyer_requested_refund"
            && self.admin_options == AdminRefundOptions::default()
            && !self.card_confirmed
            && self.refund_record_id.is_none()
            && !self.payment_fee_refunded
            && (self.error == "card_refund_preparation_canceled"
                || (self.channel_id > 0
                    && self.refund_no.starts_with('R')
                    && self.payload.is_empty()
                    && self.error == "error.internal_error: card converter returned HTTP 409"))
    }

    /// Wallet returns share the durable refund ledger, but never call an online gateway.
    pub fn is_wallet(&self) -> bool {
        self.channel_id == 0 && self.refund_no.starts_with("WR")
    }
}

#[derive(Debug, Clone)]
pub struct NewGatewayRefundAttempt {
    pub order_id: Id,
    pub payment_id: Id,
    pub channel_id: Id,
    pub request_date: String,
    pub refund_no: String,
    pub provider_ref: String,
    pub amount: Amount,
    pub remark: String,
    pub payment_fee_refunded: bool,
    pub now: DateTime<Utc>,
    pub initial_status: String,
    pub admin_options: AdminRefundOptions,
}

#[derive(Debug, Clone)]
pub struct GatewayRefundAttemptUpdate {
    pub status: String,
    pub payload: Map<String, serde_json::Value>,
    pub error: String,
    pub now: DateTime<Utc>,
}

#[derive(Debug, Clone)]
pub struct ReservedGatewayRefund {
    pub attempt: GatewayRefundAttempt,
    pub created: bool,
}

/// Persistence for gateway refund attempts. `reserve` serializes per-payment requests and
/// returns an existing pending attempt instead of creating another refund at the provider.
#[async_trait]
pub trait GatewayRefundStore: Send + Sync {
    async fn reserve(&self, input: &NewGatewayRefundAttempt) -> Result<ReservedGatewayRefund>;
    /// Exactly one worker may switch a prepared attempt to pending before submitting it.
    async fn claim_submission(&self, id: Id) -> Result<bool>;
    async fn get(&self, id: Id) -> Result<Option<GatewayRefundAttempt>>;
    async fn list_for_order(&self, order_id: Id) -> Result<Vec<GatewayRefundAttempt>>;
    async fn update(
        &self,
        id: Id,
        update: &GatewayRefundAttemptUpdate,
    ) -> Result<GatewayRefundAttempt>;
}
