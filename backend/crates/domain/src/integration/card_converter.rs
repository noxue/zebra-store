//! Configuration and protocol-neutral types for third-party card converters.

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{Id, Result};

#[derive(Debug, Clone, Serialize)]
pub struct Converter {
    pub id: Id,
    pub name: String,
    pub base_url: String,
    pub enabled: bool,
    pub token_configured: bool,
    pub types: Vec<ConverterType>,
    pub health: String,
    pub consecutive_failures: i32,
    pub last_checked_at: Option<DateTime<Utc>>,
    pub last_error: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    #[serde(skip)]
    pub token_enc: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConverterType {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    /// Dynamic converter-specific settings, rendered as a form by the shop admin.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fields: Vec<ConverterField>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConverterField {
    pub key: String,
    pub label: String,
    #[serde(default)]
    pub required: bool,
    /// `text`, `number`, `boolean`, or `select`.
    #[serde(default = "default_field_kind")]
    pub kind: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub options: Vec<String>,
}

fn default_field_kind() -> String {
    "text".to_owned()
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Binding {
    pub id: Id,
    pub product_id: Id,
    /// 0 means the product default; a positive SKU id overrides it.
    pub sku_id: Id,
    pub converter_id: Id,
    #[serde(skip_serializing)]
    pub type_id: String,
    pub extra_template: Value,
    /// Current dependencies are checked when bindings are listed; never persisted.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub issues: Vec<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Default)]
pub struct ConverterInput {
    pub name: String,
    pub base_url: String,
    /// Empty on update means keep the current token.
    pub token: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ExchangeItem {
    pub index: usize,
    pub upstream_card: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ExchangeRequest {
    pub order_no: String,
    pub items: Vec<ExchangeItem>,
    pub extra: Value,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExchangeResultItem {
    pub index: usize,
    pub card: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExchangeResponse {
    pub items: Vec<ExchangeResultItem>,
}

/// One refund operation against a previously converted order. The selected cards must be
/// exactly the system cards whose value is being returned to the buyer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConverterRefundRequest {
    pub order_no: String,
    pub refund_no: String,
    pub cards: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConverterRefundRef {
    pub order_no: String,
    pub refund_no: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConverterRefundStatus {
    pub status: String,
    #[serde(default)]
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ConverterEvent {
    pub id: Id,
    pub converter_id: Id,
    pub event_type: String,
    pub status: String,
    pub error_code: String,
    pub duration_ms: i64,
    pub order_no: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone)]
pub struct NewConverterEvent {
    pub converter_id: Id,
    pub event_type: String,
    pub status: String,
    pub error_code: String,
    pub duration_ms: i64,
    pub order_no: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConverterSource {
    pub id: Id,
    pub name: String,
    pub protocol: String,
}

#[derive(Debug, Clone)]
pub struct BindingDependencies {
    pub product_exists: bool,
    pub sku_available: bool,
    pub converter_enabled: bool,
    pub sources: Vec<ConverterSource>,
    pub product_changed: bool,
    pub sku_changed: bool,
    pub source_changed: bool,
    pub site_changed: bool,
}

#[async_trait]
pub trait ConverterRepo: Send + Sync {
    async fn binding_dependencies(&self, binding: &Binding) -> Result<BindingDependencies>;
    async fn source_for_order(&self, order_id: Id) -> Result<Option<ConverterSource>>;
    /// Used local cards, import-batch notes, and preconverted status, in card id order.
    async fn local_card_notes(&self, order_id: Id) -> Result<Vec<(String, String, bool)>>;
    async fn list(&self) -> Result<Vec<Converter>>;
    async fn get(&self, id: Id) -> Result<Option<Converter>>;
    async fn save(&self, converter: &Converter) -> Result<Converter>;
    async fn delete(&self, id: Id) -> Result<()>;
    async fn bindings(&self, product_id: Option<Id>) -> Result<Vec<Binding>>;
    async fn get_binding(&self, product_id: Id, sku_id: Id) -> Result<Option<Binding>>;
    async fn save_binding(&self, binding: &Binding) -> Result<Binding>;
    async fn delete_binding(&self, product_id: Id, sku_id: Id) -> Result<()>;
    async fn health_result(
        &self,
        id: Id,
        ok: bool,
        at: DateTime<Utc>,
        safe_error: &str,
    ) -> Result<(Converter, bool)>;
    async fn record_event(&self, event: &NewConverterEvent) -> Result<()>;
    async fn events(&self, converter_id: Id, limit: u64) -> Result<Vec<ConverterEvent>>;
}

/// Optional renewal protocol. Only an authenticated merchant can assert ownership of an order.
#[derive(Serialize)]
pub struct RenewalLookup {
    /// Public product discovery only. Never proves ownership or authorizes a target.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub locator: Option<String>,
    pub credential: Option<String>,
    pub order_no: Option<String>,
    pub product_id: Option<Id>,
    pub targets: bool,
    pub offset: usize,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub struct RenewalResult {
    /// Public catalog choices compatible with the supplied service locator.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub eligible_sku_ids: Option<Vec<Id>>,
    pub product_id: Option<Id>,
    #[serde(default)]
    pub targets: Vec<RenewalTarget>,
    pub next_offset: Option<usize>,
}

#[derive(Serialize, Deserialize)]
pub struct RenewalTarget {
    /// Store SKU IDs quoted for this specific service. An empty list means no eligible plan.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub eligible_sku_ids: Option<Vec<Id>>,
    pub label: String,
    pub expires_unix: i64,
    /// Opaque to Store, passed only to the registered customer portal.
    pub reference: String,
}

impl std::fmt::Debug for RenewalLookup {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RenewalLookup").finish_non_exhaustive()
    }
}

impl std::fmt::Debug for RenewalTarget {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RenewalTarget").finish_non_exhaustive()
    }
}

#[async_trait]
pub trait ConverterHttp: Send + Sync {
    async fn renewal_lookup(
        &self,
        _base: &str,
        _token: &str,
        _query: &RenewalLookup,
    ) -> Result<RenewalResult> {
        Err(crate::Error::bad_request(
            "error.card_converter_request_invalid",
        ))
    }

    async fn health(&self, base_url: &str, token: &str) -> Result<()>;
    async fn exchange(
        &self,
        base_url: &str,
        token: &str,
        request: &ExchangeRequest,
    ) -> Result<ExchangeResponse>;

    async fn prepare_refund(
        &self,
        base_url: &str,
        token: &str,
        request: &ConverterRefundRequest,
    ) -> Result<ConverterRefundStatus>;
    async fn confirm_refund(
        &self,
        base_url: &str,
        token: &str,
        reference: &ConverterRefundRef,
    ) -> Result<ConverterRefundStatus>;
    async fn cancel_refund(
        &self,
        base_url: &str,
        token: &str,
        reference: &ConverterRefundRef,
    ) -> Result<ConverterRefundStatus>;
    async fn refund_status(
        &self,
        base_url: &str,
        token: &str,
        reference: &ConverterRefundRef,
    ) -> Result<ConverterRefundStatus>;
}
