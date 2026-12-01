//! Merchant-authorized renewal discovery for a tenant's visible products and delivered orders.
use crate::{Services, order::query::Viewer};
use serde::Deserialize;
use zs_domain::{
    Error, Id, Result,
    catalog::storefront::PublicProduct,
    integration::card_converter::{RenewalLookup, RenewalResult},
    order::model::OrderStatus,
    reseller::tenant::ResellerTenant,
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Lookup {
    category_id: Id,
    product_id: Option<Id>,
    credential: Option<String>,
    locator: Option<String>,
    #[serde(default)]
    targets: bool,
    #[serde(default)]
    offset: usize,
}

impl std::fmt::Debug for Lookup {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Lookup").finish_non_exhaustive()
    }
}
struct Registration {
    converter: Id,
    accepts_locator: bool,
}

async fn registration(s: &Services, category: Id) -> zs_domain::Result<Option<Registration>> {
    let config = s.content.settings.get("site_config").await?;
    let registered = config.and_then(|c| {
        let service = c
            .get("category_renewal_services")?
            .get(category.to_string())?;
        service["portal_url"]
            .as_str()
            .filter(|v| v.starts_with("https://"))?;
        Some(Registration {
            converter: service["converter_id"].as_i64().filter(|id| *id > 0)?,
            accepts_locator: service["locator_label"]
                .as_str()
                .is_some_and(|v| !v.trim().is_empty()),
        })
    });
    let Some(registered) = registered else {
        return Ok(None);
    };
    match s
        .integration
        .card_converters
        .get(registered.converter)
        .await
    {
        Ok(c) => Ok(c.enabled.then_some(registered)),
        Err(e) if e.is_not_found() => Ok(None),
        Err(e) => Err(e),
    }
}

async fn eligible(s: &Services, p: &PublicProduct, converter: Id) -> zs_domain::Result<bool> {
    let mut any = false;
    for sku in &p.skus {
        if !sku.is_active {
            continue;
        }
        any = true;
        if !s
            .integration
            .card_converters
            .bound_to(p.id, sku.id, converter)
            .await?
        {
            return Ok(false);
        }
    }
    Ok(any)
}

pub async fn capability(s: &Services, tenant: &ResellerTenant, id: Id) -> Result<bool> {
    let p = s.catalog.product.get_public_by_id_for(tenant, id).await?;
    let Some(converter) = registration(s, p.category_id).await? else {
        return Ok(false);
    };
    eligible(s, &p, converter.converter).await
}

pub async fn lookup(
    s: &Services,
    tenant: &ResellerTenant,
    q: Lookup,
    owner: Option<(Viewer, String)>,
) -> Result<RenewalResult> {
    let credential = q
        .credential
        .as_deref()
        .map(str::trim)
        .filter(|c| !c.is_empty());
    let locator = q.locator.as_deref().map(str::trim);
    if locator.is_some_and(|v| {
        v.is_empty()
            || v.len() > 128
            || v.chars().any(char::is_control)
            || owner.is_some()
            || q.credential.is_some()
            || q.targets
            || q.offset != 0
            || q.product_id.is_some()
    }) {
        return Err(Error::invalid());
    }
    if q.category_id <= 0
        || credential.is_some_and(|c| c.len() > 4096)
        || (owner.is_none() && credential.is_none() && locator.is_none())
        || (q.targets && q.product_id.is_none())
        || (!q.targets && q.offset != 0)
    {
        return Err(Error::invalid());
    }
    let Some(converter) = registration(s, q.category_id).await? else {
        return Ok(RenewalResult::default());
    };
    if locator.is_some() && !converter.accepts_locator {
        return Ok(RenewalResult::default());
    }
    let converter = converter.converter;
    let orders = &s.order.service;
    let mut verified = None;
    if let Some((viewer, no)) = owner {
        let order = orders.read_owned_order(&viewer, tenant, &no).await?;
        let [item] = order.items.as_slice() else {
            return Ok(RenewalResult::default());
        };
        if !order.children.is_empty()
            || !matches!(
                order.status,
                OrderStatus::Delivered | OrderStatus::Completed
            )
            || !order.refunded_amount.is_zero()
            || orders.public_refund_state(order.id).await? != "none"
            || q.product_id != Some(item.product_id)
            || !s
                .integration
                .card_converters
                .bound_to(item.product_id, item.sku_id, converter)
                .await?
        {
            return Ok(RenewalResult::default());
        }
        if let Some(parent) = order.parent_id
            && orders.public_refund_state(parent).await? != "none"
        {
            return Ok(RenewalResult::default());
        }
        if order.fulfillment.as_ref().is_none_or(|f| {
            f.status != "delivered"
                || f.logistics
                    .get("card_converter_id")
                    .is_some_and(|v| v.as_i64() != Some(converter))
        }) {
            return Ok(RenewalResult::default());
        }
        verified = Some(order.order_no);
    }
    if let Some(id) = q.product_id
        && !visible(s, tenant, id, q.category_id, converter).await?
    {
        return Ok(RenewalResult::default());
    }
    let result = if verified.is_some() && credential.is_none() && !q.targets {
        RenewalResult {
            product_id: q.product_id,
            ..Default::default()
        }
    } else {
        let request = RenewalLookup {
            locator: locator.map(str::to_owned),
            credential: credential.map(str::to_owned),
            order_no: verified,
            product_id: q.product_id,
            targets: q.targets,
            offset: q.offset,
        };
        s.integration
            .card_converters
            .renewal_lookup(converter, &request)
            .await?
    };
    let Some(id) = result.product_id else {
        return Ok(RenewalResult::default());
    };
    if q.product_id.is_some_and(|expected| expected != id)
        || (q.product_id.is_none() && !visible(s, tenant, id, q.category_id, converter).await?)
    {
        return Ok(RenewalResult::default());
    }
    // A public locator can only reveal the already-public catalog offer.
    if locator.is_some() {
        let mut ids = result.eligible_sku_ids;
        if ids
            .as_ref()
            .is_some_and(|v| v.len() > 512 || v.iter().any(|id| *id <= 0))
        {
            return Err(Error::invalid());
        }
        if let Some(choices) = &mut ids {
            let product = s.catalog.product.get_public_by_id_for(tenant, id).await?;
            choices.retain(|id| {
                product
                    .skus
                    .iter()
                    .any(|sku| sku.id == *id && sku.is_active)
            });
        }
        return Ok(RenewalResult {
            eligible_sku_ids: ids,
            product_id: Some(id),
            ..Default::default()
        });
    }
    if result.targets.len() > 32
        || result.next_offset.is_some_and(|n| n <= q.offset)
        || result.targets.iter().any(|r| {
            r.reference.is_empty()
                || r.reference.len() > 8192
                || r.label.len() > 512
                || r.eligible_sku_ids
                    .as_ref()
                    .is_some_and(|ids| ids.len() > 512 || ids.iter().any(|id| *id <= 0))
        })
    {
        return Err(Error::invalid());
    }
    Ok(result)
}
async fn visible(
    s: &Services,
    tenant: &ResellerTenant,
    id: Id,
    category: Id,
    converter: Id,
) -> zs_domain::Result<bool> {
    match s.catalog.product.get_public_by_id_for(tenant, id).await {
        Ok(p) if p.category_id == category => eligible(s, &p, converter).await,
        Ok(_) => Ok(false),
        Err(e) if e.is_not_found() => Ok(false),
        Err(e) => Err(e),
    }
}
