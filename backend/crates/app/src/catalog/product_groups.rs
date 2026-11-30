//! Storefront presentation groups. Each selected SKU retains its own order and fulfillment identity.
use super::{ProductService, PublicProduct, ResellerTenant};
use std::collections::HashMap;
use zs_domain::catalog::facets::{Facet, FacetFilters, FacetKey, FacetSet};
use zs_domain::{Error, Id, Result};
use zs_shared::i18n::LOCALES;
use zs_shared::page::{Page, PageRequest};

struct City<'a> {
    country: &'a Facet,
    city: &'a Facet,
    kind: &'a Facet,
    line: &'a Facet,
}

fn city(facets: &FacetSet) -> Option<City<'_>> {
    let find = |key| facets.entries().iter().find(|f| f.key == key);
    Some(City {
        country: find(FacetKey::Country)?,
        city: find(FacetKey::City)?,
        kind: find(FacetKey::IpType)?,
        line: find(FacetKey::Line)?,
    })
}

type Members = Vec<(Id, FacetSet)>;
fn groups(index: Vec<(Id, Id, FacetSet)>) -> Vec<Members> {
    let mut by_city = std::collections::BTreeMap::new();
    let mut groups: Vec<Members> = Vec::new();
    for (id, category, facets) in index {
        if let Some(c) = city(&facets) {
            let key = (
                category,
                c.country.value_id.clone(),
                c.city.value_id.clone(),
            );
            let i = *by_city.entry(key).or_insert_with(|| {
                groups.push(Vec::new());
                groups.len() - 1
            });
            groups[i].push((id, facets));
        } else {
            groups.push(vec![(id, facets)]);
        }
    }
    groups
}

fn assemble(
    members: Members,
    products: &mut HashMap<Id, PublicProduct>,
) -> Result<Option<PublicProduct>> {
    let mut offers = Vec::new();
    for (id, facets) in members {
        if let Some(p) = products.remove(&id) {
            offers.push((p, facets));
        }
    }
    offers.sort_by_key(|(p, _)| p.id);
    let Some((first, facets)) = offers.first() else {
        return Ok(None);
    };
    let Some(c) = city(facets) else {
        return Ok(offers.pop().map(|(p, _)| p));
    };
    let mut view = offers
        .iter()
        .map(|(p, _)| p)
        .min_by_key(|p| {
            (
                p.is_sold_out,
                p.promotion_price_amount.unwrap_or(p.price_amount),
                p.id,
            )
        })
        .cloned()
        .ok_or_else(Error::invalid)?;
    view.id = first.id;
    view.slug.clone_from(&first.slug);
    for locale in LOCALES {
        view.title.insert(
            locale.into(),
            format!(
                "{} · {}",
                c.country.label.resolve(locale),
                c.city.label.resolve(locale)
            )
            .into(),
        );
    }
    view.skus.clear();
    for (p, f) in offers {
        let dims = city(&f).ok_or_else(Error::invalid)?;
        for sku in &p.skus {
            let mut choice = sku.clone();
            choice
                .spec_values
                .insert("IP类型".into(), serde_json::to_value(&dims.kind.label)?);
            choice
                .spec_values
                .insert("线路".into(), serde_json::to_value(&dims.line.label)?);
            view.skus.push(choice);
        }
        view.purchase_offers.push(p);
    }
    Ok(Some(view))
}

impl ProductService {
    pub async fn grouped_catalog(
        &self,
        tenant: &ResellerTenant,
        category: &str,
        search: &str,
        page: PageRequest,
        facets: &FacetFilters,
    ) -> Result<Page<PublicProduct>> {
        let mut filter = self
            .public_filter_for(tenant, category, search, page, facets)
            .await?;
        let groups = groups(self.d.products.browse_index(&filter).await?);
        let total = groups.len() as u64;
        let page_groups: Vec<_> = groups
            .into_iter()
            .skip(usize::try_from(page.offset()).unwrap_or(usize::MAX))
            .take(page.page_size as usize)
            .collect();
        let ids: Vec<_> = page_groups
            .iter()
            .flat_map(|g| g.iter().map(|(id, _)| *id))
            .collect();
        let mut products = HashMap::new();
        // Bound each database IN-list independently of the number of variants in a city.
        for batch in ids.chunks(100) {
            filter.page = PageRequest::new(Some(1), Some(batch.len() as u64));
            filter.include_ids = Some(batch.to_owned());
            let mut rows = self.d.products.list(&filter).await?.items;
            self.apply_stock(&mut rows).await?;
            let views = if let Some(id) = tenant.reseller_id.filter(|_| tenant.is_reseller()) {
                self.reseller_views(id, rows).await?
            } else {
                self.decorate_public(rows).await?
            };
            products.extend(views.into_iter().map(|p| (p.id, p)));
        }
        let mut items = Vec::new();
        for members in page_groups {
            if let Some(p) = assemble(members, &mut products)? {
                items.push(p);
            }
        }
        Ok(Page { items, total })
    }

    pub async fn city_detail(
        &self,
        tenant: &ResellerTenant,
        product: PublicProduct,
        facets: &FacetSet,
    ) -> Result<PublicProduct> {
        let Some(c) = city(facets) else {
            return Ok(product);
        };
        let filters = FacetFilters::try_from(vec![
            (FacetKey::Country, c.country.value_id.clone()),
            (FacetKey::City, c.city.value_id.clone()),
        ])
        .map_err(|_| Error::invalid())?;
        let mut result = self
            .grouped_catalog(
                tenant,
                &product.category_id.to_string(),
                "",
                PageRequest::new(Some(1), Some(100)),
                &filters,
            )
            .await?;
        if let Some(i) = result
            .items
            .iter()
            .position(|group| group.purchase_offers.iter().any(|p| p.id == product.id))
        {
            let mut group = result.items.swap_remove(i);
            group.related_posts = product.related_posts;
            return Ok(group);
        }
        Ok(product)
    }
}
