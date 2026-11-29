//! `order` endpoints: cart, checkout, storefront orders (user and guest), admin orders,
//! refunds and manual delivery, and the channel (Telegram bot) order / payment API.

mod admin;
mod channel;
mod channel_account;
pub mod common;
mod guest;
mod renewal;
mod user;

use super::{RouteSet, Routes};

/// Routes of the `order` group.
pub fn routes() -> RouteSet {
    RouteSet {
        public: Routes::new("/public")
            .post("/renewals/lookup", renewal::public)
            .get("/products/by-id/{id}/renewal-service", renewal::capability),
        user: user::routes().post("/orders/{order_no}/renewals/lookup", renewal::member),
        guest: guest::routes().post("/orders/{order_no}/renewals/lookup", renewal::guest),
        admin: admin::routes(),
        channel: channel::routes().merge(channel_account::routes()),
        ..RouteSet::default()
    }
}
