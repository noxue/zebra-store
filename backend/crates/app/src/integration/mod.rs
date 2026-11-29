//! `integration` use cases: API credentials, the supplier APIs we serve
//! (legacy compatibility on `/upstream`, `zebra-store` on `/zs`), site connections through
//! protocol adapters, product mappings + sync, procurement, inbound supplier events,
//! downstream callbacks and reconciliation.

pub mod card_converter;
pub mod connection;
pub mod credential;
pub mod downstream;
pub mod inbound;
pub mod mapping;
pub mod procurement;
pub mod provide;
pub mod reconciliation;
pub mod renewal;
pub mod supplier;
pub mod zs_supplier;

use std::sync::Arc;

use async_trait::async_trait;
use zs_domain::integration::hooks::IntegrationOrderEvents;
use zs_domain::{Id, Result};

use crate::identity::rate_limit::RateLimiter;

/// Services of the `integration` group.
#[derive(Clone)]
pub struct IntegrationServices {
    pub card_converters: card_converter::CardConverterService,
    pub credentials: credential::CredentialService,
    pub connections: connection::ConnectionService,
    pub mappings: mapping::MappingService,
    pub procurement: procurement::ProcurementService,
    pub downstream: downstream::DownstreamService,
    pub reconciliation: reconciliation::ReconciliationService,
    pub supplier: supplier::SupplierService,
    /// Protocol-neutral inbound supplier callbacks / events.
    pub inbound: inbound::InboundService,
    /// The `zebra-store` protocol we serve.
    pub zs: zs_supplier::ZsSupplier,
    /// Port the order group calls on payment / status changes.
    pub order_events: Arc<dyn IntegrationOrderEvents>,
    /// `/upstream/*` limiter keyed by `IP|API key` (60 / min).
    pub api_limiter: RateLimiter,
    /// `/upstream/callback` and `/zs/events` limiter keyed by IP.
    pub callback_limiter: RateLimiter,
    /// `/zs/*` limiter keyed by API key (120 / min).
    pub zs_limiter: RateLimiter,
}

impl std::fmt::Debug for IntegrationServices {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("IntegrationServices")
    }
}

/// [`IntegrationOrderEvents`] backed by the procurement, downstream, mapping and
/// zebra-store event services.
#[derive(Clone)]
pub struct OrderEvents {
    pub procurement: procurement::ProcurementService,
    pub downstream: downstream::DownstreamService,
    pub mappings: mapping::MappingService,
    pub zs: zs_supplier::ZsSupplier,
    pub card_converters: card_converter::CardConverterService,
    pub settings: Arc<dyn zs_domain::settings::SettingsStore>,
}

impl std::fmt::Debug for OrderEvents {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("OrderEvents")
    }
}

impl OrderEvents {
    async fn zs_event(&self, order_id: Id) {
        if let Err(error) = self.zs.order_changed(order_id).await {
            tracing::warn!(%error, order_id, "zs order event failed");
        }
    }
}

#[async_trait]
impl IntegrationOrderEvents for OrderEvents {
    async fn stock_recovery_receipts(
        &self,
        order: &zs_domain::order::model::Order,
    ) -> Result<std::collections::HashMap<Id, zs_domain::integration::hooks::StockRecoveryReceipt>>
    {
        self.procurement.stock_recovery_receipts(order).await
    }

    async fn can_stop_procurement_for_refund(
        &self,
        order: &zs_domain::order::model::Order,
    ) -> Result<bool> {
        self.procurement.can_stop_for_refund(order).await
    }

    async fn stop_procurement_for_refund(
        &self,
        order: &zs_domain::order::model::Order,
    ) -> Result<()> {
        self.procurement.stop_for_refund(order).await
    }

    async fn prepare_refund(
        &self,
        order: &zs_domain::order::model::Order,
        refund_no: &str,
    ) -> Result<bool> {
        self.card_converters.prepare_refund(order, refund_no).await
    }

    async fn confirm_refund(
        &self,
        order: &zs_domain::order::model::Order,
        refund_no: &str,
    ) -> Result<()> {
        self.card_converters.confirm_refund(order, refund_no).await
    }

    async fn cancel_refund(
        &self,
        order: &zs_domain::order::model::Order,
        refund_no: &str,
    ) -> Result<()> {
        self.card_converters.cancel_refund(order, refund_no).await
    }

    async fn requires_converter(&self, order: &zs_domain::order::model::Order) -> Result<bool> {
        self.card_converters.has_binding(order).await
    }

    async fn convert_delivery(
        &self,
        order: &zs_domain::order::model::Order,
        delivery: &zs_domain::integration::hooks::UpstreamDelivery,
    ) -> Result<zs_domain::integration::hooks::UpstreamDelivery> {
        let site_config = self
            .settings
            .get(zs_domain::settings::keys::SITE_CONFIG)
            .await?
            .unwrap_or_default();
        let brand = site_config.get("brand").cloned().unwrap_or_default();
        let domain = if order.reseller_domain.trim().is_empty() {
            brand
                .get("site_url")
                .and_then(serde_json::Value::as_str)
                .unwrap_or_default()
                .to_owned()
        } else {
            order.reseller_domain.clone()
        };
        let name = brand
            .get("site_name")
            .and_then(serde_json::Value::as_str)
            .unwrap_or_default();
        self.card_converters
            .convert_delivery(
                order,
                delivery,
                serde_json::json!({"domain":domain,"name":name}),
            )
            .await
    }

    async fn order_paid(&self, order_id: Id) -> Result<()> {
        let created = self.procurement.create_for_order(order_id).await;
        self.downstream.enqueue_for_order(order_id).await;
        self.zs_event(order_id).await;
        created.map(|_| ())
    }

    async fn order_status_changed(&self, order_id: Id) -> Result<()> {
        self.downstream.enqueue_for_order(order_id).await;
        self.zs_event(order_id).await;
        Ok(())
    }

    async fn ensure_upstream_stock(&self, sku_id: Id, quantity: i32) -> Result<()> {
        self.mappings.ensure_upstream_stock(sku_id, quantity).await
    }

    async fn procurement_issues(
        &self,
        local_order_ids: &[Id],
    ) -> Result<std::collections::HashMap<Id, String>> {
        self.procurement.issues(local_order_ids).await
    }
}
