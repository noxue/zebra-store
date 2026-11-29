//! Routes for merchant-authorized renewal discovery.
use super::common::{GuestRead, GuestViewer, TenantCtx};
use crate::{
    extract::Body,
    middleware::auth::CurrentUser,
    response::{ApiResult, Data, ok},
    state::AppState,
};
use axum::{
    extract::{Path, State},
    http::{HeaderValue, header},
    response::{IntoResponse, Response},
};
use zs_app::{
    integration::renewal::{self as service, Lookup},
    order::query::Viewer,
};
use zs_domain::Id;

pub(super) async fn capability(
    State(s): State<AppState>,
    tenant: TenantCtx,
    Path(id): Path<Id>,
) -> ApiResult<Data<bool>> {
    ok(service::capability(&s.svc, &tenant.0, id).await?)
}
async fn private_lookup(
    s: &AppState,
    tenant: TenantCtx,
    q: Lookup,
    owner: Option<(Viewer, String)>,
) -> ApiResult<Response> {
    let result = service::lookup(&s.svc, &tenant.0, q, owner).await?;
    let mut response = Data(result).into_response();
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-store"),
    );
    Ok(response)
}
pub(super) async fn public(
    _: GuestRead,
    State(s): State<AppState>,
    tenant: TenantCtx,
    Body(q): Body<Lookup>,
) -> ApiResult<Response> {
    private_lookup(&s, tenant, q, None).await
}
pub(super) async fn member(
    _: GuestRead,
    State(s): State<AppState>,
    CurrentUser(user): CurrentUser,
    tenant: TenantCtx,
    Path(no): Path<String>,
    Body(q): Body<Lookup>,
) -> ApiResult<Response> {
    private_lookup(&s, tenant, q, Some((Viewer::User(user.id), no))).await
}
pub(super) async fn guest(
    _: GuestRead,
    State(s): State<AppState>,
    GuestViewer(viewer): GuestViewer,
    tenant: TenantCtx,
    Path(no): Path<String>,
    Body(q): Body<Lookup>,
) -> ApiResult<Response> {
    private_lookup(&s, tenant, q, Some((viewer, no))).await
}
