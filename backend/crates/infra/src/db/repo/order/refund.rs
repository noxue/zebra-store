//! Refund transactions (`AdminRefundToWallet`, `AdminManualRefund`,
//! `UpdatePaymentFeeRefunded`; RFD-01 … RFD-04, RSL-01).

use chrono::{DateTime, Utc};
use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, Condition, ConnectionTrait, EntityTrait, IntoActiveModel,
    QueryFilter, QueryOrder, QuerySelect, Set,
};
use zs_domain::order::model::{Order, RefundRecord, keys, refund_type};
use zs_domain::order::ports::{RefundDone, RefundRequest};
use zs_domain::order::refund::{payment_fee_refund_amount, plan_refund, refundable_fee_snapshot};
use zs_domain::payment::refund::{
    AdminRefundOptions, GatewayRefundAttempt, GatewayRefundAttemptUpdate, NewGatewayRefundAttempt,
    ReservedGatewayRefund, status as gateway_refund_status,
};
use zs_domain::reseller::ports::OrderRefunded;
use zs_domain::wallet::model::txn_type;
use zs_domain::wallet::ports::BalanceChangeRequest;
use zs_domain::{Error, Id, Result};
use zs_shared::money::Amount;

use super::{consistency, map, ops, wallet};
use crate::db::entity::{
    card_secret_batches, card_secrets, gateway_refund_attempts, order_refund_records, orders,
    payments, product_skus,
};
use crate::db::repo::affiliate::clawback_on_refund;
use crate::db::repo::payment::records::to_domain as payment_to_domain;
use crate::db::repo::reseller::ledger::deduct_refund_in;
use crate::db::repo::support::DbResultExt;

/// Remark of a wallet refund without one (`管理员退款到余额`).
const WALLET_REFUND_REMARK: &str = "管理员退款到余额";
/// Matches the existing refund submission lease; in-flight cancellation is not reclaimed early.
const CANCELLATION_RECLAIM_SECONDS: i64 = 30;

fn gateway_attempt_to_domain(model: gateway_refund_attempts::Model) -> GatewayRefundAttempt {
    let payload = model
        .payload
        .and_then(|value| value.as_object().cloned())
        .unwrap_or_default();
    GatewayRefundAttempt {
        id: model.id,
        order_id: model.order_id,
        payment_id: model.payment_id,
        channel_id: model.channel_id,
        request_date: model.request_date,
        refund_no: model.refund_no,
        provider_ref: model.provider_ref,
        amount: Amount::new(model.amount),
        status: model.status,
        remark: model.remark,
        payment_fee_refunded: model.payment_fee_refunded,
        card_confirmed: model.card_confirmed,
        admin_options: AdminRefundOptions {
            admin_id: model.admin_refund_by,
            force_refund: model.force_refund,
            restock_cards: model.restock_cards,
        },
        payload,
        error: model.error,
        refund_record_id: model.refund_record_id,
        created_at: model.created_at,
        updated_at: model.updated_at,
    }
}

pub(crate) async fn reserve_gateway_refund_in<C: ConnectionTrait>(
    conn: &C,
    input: &NewGatewayRefundAttempt,
) -> Result<ReservedGatewayRefund> {
    // Every competing writer takes the order family first, including payment callbacks.
    // The payment lock then serializes retries without reversing that lock order.
    let order = consistency::lock_family(conn, input.order_id).await?;
    let payment = payments::Entity::find_by_id(input.payment_id)
        .lock_exclusive()
        .one(conn)
        .await
        .dom()?
        .ok_or_else(|| Error::not_found(keys::ORDER_NOT_FOUND))?;
    consistency::ensure_refundable(conn, &order).await?;
    if let Some(existing) = gateway_refund_attempts::Entity::find()
        .filter(gateway_refund_attempts::Column::PaymentId.eq(input.payment_id))
        .filter(gateway_refund_attempts::Column::Status.is_in([
            gateway_refund_status::PREPARING,
            gateway_refund_status::PENDING,
            gateway_refund_status::MANUAL_PREPARING,
            gateway_refund_status::MANUAL_LOCKING,
            gateway_refund_status::MANUAL_AWAITING,
            gateway_refund_status::MANUAL_CANCELING,
            gateway_refund_status::PREPARATION_CANCELING,
            gateway_refund_status::WALLET_CANCELING,
        ]))
        .order_by_desc(gateway_refund_attempts::Column::Id)
        .lock_exclusive()
        .one(conn)
        .await
        .dom()?
    {
        return Ok(ReservedGatewayRefund {
            attempt: gateway_attempt_to_domain(existing),
            created: false,
        });
    }
    // A concurrent retry may have finished while this request was waiting for the payment
    // lock. Treat a matching successful request as the same idempotent operation.
    if let Some(existing) = gateway_refund_attempts::Entity::find()
        .filter(gateway_refund_attempts::Column::PaymentId.eq(input.payment_id))
        .filter(gateway_refund_attempts::Column::Status.eq(gateway_refund_status::SUCCEEDED))
        .filter(gateway_refund_attempts::Column::Amount.eq(input.amount.decimal()))
        .filter(gateway_refund_attempts::Column::Remark.eq(input.remark.clone()))
        .filter(gateway_refund_attempts::Column::PaymentFeeRefunded.eq(input.payment_fee_refunded))
        .filter(gateway_refund_attempts::Column::ForceRefund.eq(input.admin_options.force_refund))
        .filter(gateway_refund_attempts::Column::RestockCards.eq(input.admin_options.restock_cards))
        .order_by_desc(gateway_refund_attempts::Column::Id)
        .lock_exclusive()
        .one(conn)
        .await
        .dom()?
    {
        return Ok(ReservedGatewayRefund {
            attempt: gateway_attempt_to_domain(existing),
            created: false,
        });
    }
    if input.refund_no.starts_with("WR") {
        // Preflight happens before HTTP. Another refund may finish before this lock:
        // reject it here, before persisting an intent that could freeze the cards.
        if input.channel_id != 0
            || payment.channel_id != 0
            || payment.order_id != order.id
            || payment.provider_type != "wallet"
            || payment.channel_type != "balance"
            || payment.status != "success"
            || payment.paid_at.is_none()
            || payment.currency != order.currency
            || Amount::new(payment.amount) != order.total_amount
            || order.parent_id.is_some()
            || order.user_id <= 0
            || order.wallet_paid_amount != order.total_amount
            || order.online_paid_amount != Amount::ZERO
            || order.refunded_amount != Amount::ZERO
            || input.amount != order.total_amount
            || input.payment_fee_refunded
            || input.admin_options != AdminRefundOptions::default()
            || input.initial_status != gateway_refund_status::PREPARING
        {
            return Err(Error::bad_request("error.payment_provider_not_supported"));
        }
        plan_refund(&order, input.amount, 0, input.now)?;
    }
    let model = gateway_refund_attempts::ActiveModel {
        admin_refund_by: Set(input.admin_options.admin_id),
        force_refund: Set(input.admin_options.force_refund),
        restock_cards: Set(input.admin_options.restock_cards),
        order_id: Set(input.order_id),
        payment_id: Set(input.payment_id),
        channel_id: Set(input.channel_id),
        request_date: Set(input.request_date.clone()),
        refund_no: Set(input.refund_no.clone()),
        provider_ref: Set(input.provider_ref.clone()),
        amount: Set(input.amount.decimal()),
        status: Set(input.initial_status.clone()),
        remark: Set(input.remark.clone()),
        payment_fee_refunded: Set(input.payment_fee_refunded),
        card_confirmed: Set(false),
        payload: Set(Some(serde_json::Value::Object(Default::default()))),
        error: Set(String::new()),
        refund_record_id: Set(None),
        created_at: Set(input.now),
        updated_at: Set(input.now),
        ..Default::default()
    }
    .insert(conn)
    .await
    .dom()?;
    Ok(ReservedGatewayRefund {
        attempt: gateway_attempt_to_domain(model),
        created: true,
    })
}

pub(crate) async fn claim_gateway_refund_submission_in<C: ConnectionTrait>(
    conn: &C,
    attempt_id: Id,
    now: DateTime<Utc>,
) -> Result<bool> {
    let attempt = gateway_refund_attempts::Entity::find_by_id(attempt_id)
        .one(conn)
        .await
        .dom()?
        .ok_or_else(|| Error::not_found(keys::ORDER_NOT_FOUND))?;
    let order = consistency::lock_family(conn, attempt.order_id).await?;
    consistency::ensure_refundable(conn, &order).await?;
    let changed = gateway_refund_attempts::Entity::update_many()
        .col_expr(
            gateway_refund_attempts::Column::Status,
            Expr::value(gateway_refund_status::PENDING),
        )
        .col_expr(gateway_refund_attempts::Column::UpdatedAt, Expr::value(now))
        .filter(gateway_refund_attempts::Column::Id.eq(attempt_id))
        .filter(gateway_refund_attempts::Column::Status.eq(gateway_refund_status::PREPARING))
        .exec(conn)
        .await
        .dom()?
        .rows_affected;
    Ok(changed == 1)
}

pub(crate) async fn claim_refund_preparation_cancellation_in<C: ConnectionTrait>(
    conn: &C,
    attempt_id: Id,
    now: DateTime<Utc>,
) -> Result<bool> {
    let attempt = gateway_refund_attempts::Entity::find_by_id(attempt_id)
        .one(conn)
        .await
        .dom()?
        .ok_or_else(|| Error::not_found(keys::ORDER_NOT_FOUND))?;
    let canceling = if attempt.channel_id == 0 && attempt.refund_no.starts_with("WR") {
        gateway_refund_status::WALLET_CANCELING
    } else if attempt.channel_id > 0 && attempt.refund_no.starts_with('R') {
        gateway_refund_status::PREPARATION_CANCELING
    } else {
        return Err(Error::invalid());
    };
    consistency::lock_family(conn, attempt.order_id).await?;
    let changed = gateway_refund_attempts::Entity::update_many()
        .col_expr(
            gateway_refund_attempts::Column::Status,
            Expr::value(canceling),
        )
        .col_expr(gateway_refund_attempts::Column::UpdatedAt, Expr::value(now))
        .filter(gateway_refund_attempts::Column::Id.eq(attempt_id))
        .filter(
            Condition::any()
                .add(gateway_refund_attempts::Column::Status.eq(gateway_refund_status::PREPARING))
                .add(
                    Condition::all()
                        .add(gateway_refund_attempts::Column::Status.eq(canceling))
                        .add(
                            gateway_refund_attempts::Column::UpdatedAt
                                .lte(now - chrono::Duration::seconds(CANCELLATION_RECLAIM_SECONDS)),
                        ),
                ),
        )
        .exec(conn)
        .await
        .dom()?
        .rows_affected;
    Ok(changed == 1)
}

pub(crate) async fn claim_manual_refund_preparation_in<C: ConnectionTrait>(
    conn: &C,
    attempt_id: Id,
    now: DateTime<Utc>,
) -> Result<bool> {
    let stale = now - chrono::Duration::seconds(30);
    let changed = gateway_refund_attempts::Entity::update_many()
        .col_expr(
            gateway_refund_attempts::Column::Status,
            Expr::value(gateway_refund_status::MANUAL_LOCKING),
        )
        .col_expr(gateway_refund_attempts::Column::UpdatedAt, Expr::value(now))
        .filter(gateway_refund_attempts::Column::Id.eq(attempt_id))
        .filter(
            Condition::any()
                .add(
                    gateway_refund_attempts::Column::Status
                        .eq(gateway_refund_status::MANUAL_PREPARING),
                )
                .add(
                    Condition::all()
                        .add(
                            gateway_refund_attempts::Column::Status
                                .eq(gateway_refund_status::MANUAL_LOCKING),
                        )
                        .add(gateway_refund_attempts::Column::UpdatedAt.lte(stale)),
                ),
        )
        .exec(conn)
        .await
        .dom()?
        .rows_affected;
    Ok(changed == 1)
}

pub(crate) async fn claim_manual_refund_cancellation_in<C: ConnectionTrait>(
    conn: &C,
    attempt_id: Id,
    now: DateTime<Utc>,
) -> Result<bool> {
    let stale = now - chrono::Duration::seconds(30);
    let changed = gateway_refund_attempts::Entity::update_many()
        .col_expr(
            gateway_refund_attempts::Column::Status,
            Expr::value(gateway_refund_status::MANUAL_CANCELING),
        )
        .col_expr(gateway_refund_attempts::Column::UpdatedAt, Expr::value(now))
        .filter(gateway_refund_attempts::Column::Id.eq(attempt_id))
        .filter(
            Condition::any()
                .add(
                    gateway_refund_attempts::Column::Status
                        .eq(gateway_refund_status::MANUAL_AWAITING),
                )
                .add(
                    Condition::all()
                        .add(
                            gateway_refund_attempts::Column::Status
                                .eq(gateway_refund_status::MANUAL_CANCELING),
                        )
                        .add(gateway_refund_attempts::Column::UpdatedAt.lte(stale)),
                ),
        )
        .exec(conn)
        .await
        .dom()?
        .rows_affected;
    Ok(changed == 1)
}

pub(crate) async fn get_gateway_refund_attempt_in<C: ConnectionTrait>(
    conn: &C,
    id: Id,
) -> Result<Option<GatewayRefundAttempt>> {
    Ok(gateway_refund_attempts::Entity::find_by_id(id)
        .one(conn)
        .await
        .dom()?
        .map(gateway_attempt_to_domain))
}

pub(crate) async fn list_gateway_refund_attempts_in<C: ConnectionTrait>(
    conn: &C,
    order_id: Id,
) -> Result<Vec<GatewayRefundAttempt>> {
    Ok(gateway_refund_attempts::Entity::find()
        .filter(gateway_refund_attempts::Column::OrderId.eq(order_id))
        .order_by_desc(gateway_refund_attempts::Column::Id)
        .all(conn)
        .await
        .dom()?
        .into_iter()
        .map(gateway_attempt_to_domain)
        .collect())
}

pub(crate) async fn unfinished_gateway_refund_attempts_in<C: ConnectionTrait>(
    conn: &C,
) -> Result<Vec<GatewayRefundAttempt>> {
    Ok(gateway_refund_attempts::Entity::find()
        .filter(
            Condition::any()
                .add(gateway_refund_attempts::Column::Status.is_in([
                    gateway_refund_status::PREPARING,
                    gateway_refund_status::PENDING,
                    gateway_refund_status::MANUAL_PREPARING,
                    gateway_refund_status::MANUAL_LOCKING,
                    gateway_refund_status::MANUAL_CANCELING,
                    gateway_refund_status::PREPARATION_CANCELING,
                    gateway_refund_status::WALLET_CANCELING,
                ]))
                .add(
                    Condition::all()
                        .add(
                            gateway_refund_attempts::Column::Status
                                .eq(gateway_refund_status::SUCCEEDED),
                        )
                        .add(gateway_refund_attempts::Column::CardConfirmed.eq(false)),
                ),
        )
        .order_by_asc(gateway_refund_attempts::Column::Id)
        .all(conn)
        .await
        .dom()?
        .into_iter()
        .map(gateway_attempt_to_domain)
        .collect())
}

pub(crate) async fn mark_gateway_refund_card_confirmed_in<C: ConnectionTrait>(
    conn: &C,
    attempt_id: Id,
) -> Result<()> {
    let changed = gateway_refund_attempts::Entity::update_many()
        .col_expr(
            gateway_refund_attempts::Column::CardConfirmed,
            Expr::value(true),
        )
        .filter(gateway_refund_attempts::Column::Id.eq(attempt_id))
        .filter(gateway_refund_attempts::Column::Status.eq(gateway_refund_status::SUCCEEDED))
        .exec(conn)
        .await
        .dom()?
        .rows_affected;
    if changed == 0 {
        return Err(Error::not_found(keys::ORDER_NOT_FOUND));
    }
    Ok(())
}

pub(crate) async fn update_gateway_refund_attempt_in<C: ConnectionTrait>(
    conn: &C,
    id: Id,
    update: &GatewayRefundAttemptUpdate,
) -> Result<GatewayRefundAttempt> {
    let mut model = gateway_refund_attempts::Entity::find_by_id(id)
        .lock_exclusive()
        .one(conn)
        .await
        .dom()?
        .ok_or_else(|| Error::not_found(keys::ORDER_NOT_FOUND))?
        .into_active_model();
    model.status = Set(update.status.clone());
    model.payload = Set(Some(serde_json::Value::Object(update.payload.clone())));
    model.error = Set(update.error.clone());
    model.updated_at = Set(update.now);
    Ok(gateway_attempt_to_domain(model.update(conn).await.dom()?))
}

/// Root (parent) order id of an order.
fn root_id(order: &Order) -> Id {
    order.parent_id.filter(|p| *p > 0).unwrap_or(order.id)
}

/// Fee that a refund of `amount` gives back, excluding `exclude_record` from the history.
async fn fee_refund<C: ConnectionTrait>(
    conn: &C,
    order: &Order,
    amount: Amount,
    exclude_record: Id,
) -> Result<Amount> {
    let root = root_id(order);
    let payments: Vec<_> = payments::Entity::find()
        .filter(payments::Column::OrderId.eq(root))
        .filter(payments::Column::DeletedAt.is_null())
        .all(conn)
        .await
        .dom()?
        .into_iter()
        .map(payment_to_domain)
        .collect();
    let (paid, fee) = refundable_fee_snapshot(&payments, &order.currency);
    if !paid.is_positive() || !fee.is_positive() {
        return Ok(Amount::ZERO);
    }
    let mut family: Vec<Id> = vec![root];
    family.extend(
        orders::Entity::find()
            .select_only()
            .column(orders::Column::Id)
            .filter(orders::Column::ParentId.eq(root))
            .filter(orders::Column::DeletedAt.is_null())
            .into_tuple::<Id>()
            .all(conn)
            .await
            .dom()?,
    );
    let mut principal_before = Amount::ZERO;
    let mut fee_before = Amount::ZERO;
    for r in order_refund_records::Entity::find()
        .filter(order_refund_records::Column::OrderId.is_in(family))
        .filter(order_refund_records::Column::DeletedAt.is_null())
        .all(conn)
        .await
        .dom()?
    {
        if r.id == exclude_record || !r.payment_fee_refunded {
            continue;
        }
        principal_before += Amount::new(r.amount);
        fee_before += Amount::new(r.payment_fee_refunded_amount);
    }
    Ok(payment_fee_refund_amount(
        paid,
        fee,
        principal_before,
        fee_before,
        amount,
    ))
}

/// Applies a refund inside `conn` (a transaction).
pub(crate) async fn refund_in<C: ConnectionTrait>(
    conn: &C,
    req: &RefundRequest,
) -> Result<RefundDone> {
    let now = req.now;
    let not_found = || Error::not_found(keys::ORDER_NOT_FOUND);
    let order = consistency::lock_family(conn, req.order_id).await?;
    let parent = match order.parent_id.filter(|p| *p > 0) {
        Some(pid) => map::load(conn, pid).await?,
        None => None,
    };
    let gateway_attempt = if let Some(attempt_id) = req.gateway_refund_attempt_id {
        let attempt = gateway_refund_attempts::Entity::find_by_id(attempt_id)
            .lock_exclusive()
            .one(conn)
            .await
            .dom()?
            .ok_or_else(not_found)?;
        if attempt.order_id != order.id || Amount::new(attempt.amount) != req.amount {
            return Err(Error::invalid());
        }
        if attempt.refund_no.starts_with("WR") {
            // The family lock also serializes the payment callback. Revalidate the real
            // wallet payment inside the same transaction that credits the wallet.
            let payment = payments::Entity::find_by_id(attempt.payment_id)
                .one(conn)
                .await
                .dom()?
                .ok_or_else(not_found)?;
            if !req.to_wallet
                || req.payment_fee_refunded
                || attempt.payment_fee_refunded
                || attempt.channel_id != 0
                || payment.channel_id != 0
                || payment.order_id != order.id
                || order.parent_id.is_some()
                || order.user_id <= 0
                || payment.provider_type != "wallet"
                || payment.channel_type != "balance"
                || payment.status != "success"
                || payment.paid_at.is_none()
                || payment.currency != order.currency
                || Amount::new(payment.amount) != order.total_amount
                || order.wallet_paid_amount != order.total_amount
                || order.online_paid_amount != Amount::ZERO
                || Amount::new(payment.fee_amount) != Amount::ZERO
                || req.amount != order.total_amount
                || req.remark != attempt.remark
                || attempt.force_refund
                || attempt.restock_cards
                || (!matches!(
                    attempt.status.as_str(),
                    gateway_refund_status::PENDING | gateway_refund_status::SUCCEEDED
                ))
            {
                return Err(Error::bad_request("error.payment_provider_not_supported"));
            }
        }
        if attempt.refund_no.starts_with("MR") {
            if attempt.refund_record_id.is_none()
                && attempt.status != gateway_refund_status::MANUAL_AWAITING
            {
                return Err(Error::bad_request("error.gateway_refund_pending"));
            }
            let transfer_ref = req.gateway_refund_provider_ref.trim();
            if transfer_ref.is_empty() {
                return Err(Error::invalid());
            }
            if gateway_refund_attempts::Entity::find()
                .filter(gateway_refund_attempts::Column::ProviderRef.eq(transfer_ref))
                .filter(
                    gateway_refund_attempts::Column::Status.eq(gateway_refund_status::SUCCEEDED),
                )
                .filter(gateway_refund_attempts::Column::Id.ne(attempt.id))
                .one(conn)
                .await
                .dom()?
                .is_some()
            {
                return Err(Error::bad_request("error.gateway_refund_pending"));
            }
        }
        if let Some(record_id) = attempt.refund_record_id {
            let record = order_refund_records::Entity::find_by_id(record_id)
                .filter(order_refund_records::Column::DeletedAt.is_null())
                .one(conn)
                .await
                .dom()?
                .ok_or_else(not_found)?;
            return Ok(RefundDone {
                order,
                record: map::refund_to_domain(record),
                transaction: None,
            });
        }
        Some(attempt)
    } else {
        // A wallet or staff-entered refund cannot race an in-flight provider refund.
        // Otherwise both paths can return funds while each sees the old balance.
        let active = gateway_refund_attempts::Entity::find()
            .filter(gateway_refund_attempts::Column::OrderId.is_in([order.id, root_id(&order)]))
            .filter(gateway_refund_attempts::Column::Status.is_in([
                gateway_refund_status::PREPARING,
                gateway_refund_status::PENDING,
                gateway_refund_status::MANUAL_PREPARING,
                gateway_refund_status::MANUAL_LOCKING,
                gateway_refund_status::MANUAL_AWAITING,
                gateway_refund_status::MANUAL_CANCELING,
                gateway_refund_status::PREPARATION_CANCELING,
                gateway_refund_status::WALLET_CANCELING,
            ]))
            .one(conn)
            .await
            .dom()?;
        if active.is_some() {
            return Err(Error::bad_request("error.gateway_refund_pending"));
        }
        None
    };
    consistency::ensure_refundable(conn, &order).await?;
    // A child keeps the checkout split snapshot. The successful payment and
    // wallet/online split belong to its parent.
    let paid_order = parent.as_ref().unwrap_or(&order);
    if gateway_attempt.is_none() && paid_order.online_paid_amount.is_positive() {
        return Err(Error::bad_request("error.gateway_refund_pending"));
    }
    if req.to_wallet && order.user_id == 0 {
        return Err(Error::invalid());
    }
    let forced = gateway_attempt
        .as_ref()
        .is_some_and(|a| a.force_refund && a.admin_refund_by.is_some());
    let plan = plan_refund(
        &order,
        req.amount,
        if forced { 0 } else { req.max_refund_days },
        now,
    )?;
    // LQA-R4: a child refund also counts against its parent, so parent + child refunds
    // can never exceed what the buyer paid, and the parent shows the refunded total.
    if let Some(parent) = &parent
        && req.amount > parent.total_amount - parent.refunded_amount
    {
        return Err(zs_domain::order::refund::refund_exceeded());
    }
    let remark = req.remark.trim().to_owned();

    let transaction = if req.to_wallet {
        let nanos = now
            .timestamp_nanos_opt()
            .unwrap_or_else(|| now.timestamp_micros());
        Some(
            wallet::credit(
                conn,
                &BalanceChangeRequest {
                    user_id: order.user_id,
                    delta: plan.amount,
                    kind: txn_type::ADMIN_REFUND.to_owned(),
                    reference: format!("order:{}:admin_refund:{nanos}", order.id),
                    remark: if remark.is_empty() {
                        WALLET_REFUND_REMARK.to_owned()
                    } else {
                        remark.clone()
                    },
                    currency: order.currency.clone(),
                    operator_admin_id: None,
                    order_id: Some(order.id),
                },
                now,
            )
            .await?,
        )
    } else {
        None
    };

    orders::Entity::update_many()
        .col_expr(
            orders::Column::RefundedAmount,
            Expr::value(plan.new_refunded.decimal()),
        )
        .col_expr(orders::Column::Status, Expr::value(plan.target.as_str()))
        .col_expr(orders::Column::UpdatedAt, Expr::value(now))
        .filter(orders::Column::Id.eq(order.id))
        .exec(conn)
        .await
        .dom()?;
    match order.parent_id {
        None => {
            orders::Entity::update_many()
                .col_expr(orders::Column::Status, Expr::value(plan.target.as_str()))
                .col_expr(orders::Column::UpdatedAt, Expr::value(now))
                .filter(orders::Column::ParentId.eq(order.id))
                .filter(orders::Column::DeletedAt.is_null())
                .filter(orders::Column::Status.ne(plan.target.as_str()))
                .exec(conn)
                .await
                .dom()?;
        }
        Some(parent_id) => {
            if let Some(parent) = &parent {
                let total = (parent.refunded_amount + plan.amount).min(parent.total_amount);
                orders::Entity::update_many()
                    .col_expr(orders::Column::RefundedAmount, Expr::value(total.decimal()))
                    .col_expr(orders::Column::UpdatedAt, Expr::value(now))
                    .filter(orders::Column::Id.eq(parent.id))
                    .exec(conn)
                    .await
                    .dom()?;
            }
            ops::sync_parent(conn, parent_id, now).await?;
        }
    }

    let fee_amount = if !req.to_wallet && req.payment_fee_refunded {
        fee_refund(conn, &order, plan.amount, 0).await?
    } else {
        Amount::ZERO
    };
    let currency = match order.currency.trim().to_ascii_uppercase() {
        c if c.is_empty() => "CNY".to_owned(),
        c => c,
    };
    let record = order_refund_records::ActiveModel {
        user_id: Set(order.user_id),
        guest_email: Set(order.guest_email.clone()),
        order_id: Set(order.id),
        type_: Set(if req.to_wallet {
            refund_type::WALLET
        } else {
            refund_type::MANUAL
        }
        .to_owned()),
        amount: Set(plan.amount.decimal()),
        payment_fee_refunded: Set(!req.to_wallet && req.payment_fee_refunded),
        payment_fee_refunded_amount: Set(fee_amount.decimal()),
        currency: Set(currency),
        remark: Set(remark),
        created_at: Set(now),
        updated_at: Set(now),
        deleted_at: Set(None),
        ..Default::default()
    }
    .insert(conn)
    .await
    .map_err(|e| Error::internal(e).or_internal(keys::ORDER_UPDATE_FAILED))?;

    if let Some(attempt) = &gateway_attempt {
        gateway_refund_attempts::Entity::update_many()
            .col_expr(
                gateway_refund_attempts::Column::Status,
                Expr::value(gateway_refund_status::SUCCEEDED),
            )
            .col_expr(
                gateway_refund_attempts::Column::ProviderRef,
                Expr::value(req.gateway_refund_provider_ref.trim()),
            )
            .col_expr(
                gateway_refund_attempts::Column::Payload,
                Expr::value(serde_json::Value::Object(
                    req.gateway_refund_payload.clone(),
                )),
            )
            .col_expr(
                gateway_refund_attempts::Column::RefundRecordId,
                Expr::value(record.id),
            )
            .col_expr(
                gateway_refund_attempts::Column::Error,
                Expr::value(String::new()),
            )
            .col_expr(gateway_refund_attempts::Column::UpdatedAt, Expr::value(now))
            .filter(gateway_refund_attempts::Column::Id.eq(attempt.id))
            .exec(conn)
            .await
            .dom()?;
    }

    if let Some(attempt) = &gateway_attempt
        && attempt.force_refund
        && attempt.restock_cards
        && let Some(admin_id) = attempt.admin_refund_by
    {
        restock_cards_in(conn, &order, req.amount, record.id, admin_id, now).await?;
    }

    let reason = if req.to_wallet {
        "order_refunded_to_wallet"
    } else {
        "order_refunded_manual"
    };
    if req.to_wallet || order.user_id > 0 {
        clawback_on_refund(
            conn,
            order.id,
            order.total_amount,
            plan.amount,
            plan.refunded_before,
            reason,
            now,
        )
        .await?;
    }
    // LQA-R4: the reseller snapshot and profit entry live on the parent (the order
    // the buyer paid); a child refund claws back proportionally against the parent.
    let (profit_order, refunded_before) = match &parent {
        Some(p) => (p, p.refunded_amount),
        None => (&order, plan.refunded_before),
    };
    deduct_refund_in(
        conn,
        &OrderRefunded {
            order_id: profit_order.id,
            order_no: profit_order.order_no.clone(),
            reseller_id: profit_order.reseller_id.or(order.reseller_id),
            order_currency: profit_order.currency.clone(),
            order_total_amount: profit_order.total_amount,
            refund_record_id: record.id,
            refund_type: record.type_.clone(),
            refund_amount: plan.amount,
            refund_currency: record.currency.clone(),
            refunded_before,
        },
        now,
        req.reseller_confirm_days,
    )
    .await?;

    let updated = map::load(conn, order.id)
        .await?
        .ok_or_else(|| Error::not_found(keys::ORDER_NOT_FOUND))?;
    Ok(RefundDone {
        order: updated,
        record: map::refund_to_domain(record),
        transaction,
    })
}

/// Runs after provider success inside the refund transaction and its idempotency gate.
async fn restock_cards_in<C: ConnectionTrait>(
    conn: &C,
    order: &Order,
    amount: Amount,
    record_id: Id,
    admin_id: Id,
    now: DateTime<Utc>,
) -> Result<()> {
    let mut targets = zs_domain::order::refund::restock_targets(order, amount)?;
    targets.sort_by_key(|target| target.sku_id);
    for target in targets {
        // Serialize credential returns for each SKU, including codes received directly upstream.
        if product_skus::Entity::find_by_id(target.sku_id)
            .lock_exclusive()
            .one(conn)
            .await
            .dom()?
            .is_none()
        {
            tracing::warn!(
                sku_id = target.sku_id,
                refund_record_id = record_id,
                "refund_restock_sku_missing"
            );
            continue;
        }
        let mut new_cards = Vec::new();
        for secret in &target.cards {
            let existing = card_secrets::Entity::find()
                .filter(card_secrets::Column::ProductId.eq(target.product_id))
                .filter(card_secrets::Column::SkuId.eq(target.sku_id))
                .filter(card_secrets::Column::Secret.eq(secret.clone()))
                .filter(card_secrets::Column::DeletedAt.is_null())
                .lock_exclusive()
                .all(conn)
                .await
                .dom()?;
            if existing.is_empty() {
                new_cards.push(secret.clone());
                continue;
            }
            // Never duplicate an existing available credential or reactivate another buyer's card.
            if existing
                .iter()
                .any(|card| card.order_id != Some(target.order_id))
            {
                continue;
            }
            if let Some(card) = existing.first() {
                card_secrets::Entity::update_many()
                    .col_expr(card_secrets::Column::Status, Expr::value("available"))
                    .col_expr(
                        card_secrets::Column::OrderId,
                        Expr::value(Option::<i64>::None),
                    )
                    .col_expr(
                        card_secrets::Column::ReservedAt,
                        Expr::value(Option::<DateTime<Utc>>::None),
                    )
                    .col_expr(
                        card_secrets::Column::UsedAt,
                        Expr::value(Option::<DateTime<Utc>>::None),
                    )
                    .col_expr(card_secrets::Column::UpdatedAt, Expr::value(now))
                    .filter(card_secrets::Column::Id.eq(card.id))
                    .filter(card_secrets::Column::OrderId.eq(target.order_id))
                    .filter(card_secrets::Column::Status.is_in(["used", "reserved"]))
                    .exec(conn)
                    .await
                    .dom()?;
            }
        }
        if new_cards.is_empty() {
            continue;
        }
        let batch = card_secret_batches::ActiveModel {
            product_id: Set(target.product_id),
            sku_id: Set(target.sku_id),
            batch_no: Set(format!("REFUND-{record_id}-{}", target.order_id)),
            source: Set("manual_preconverted".into()),
            total_count: Set(i32::try_from(new_cards.len()).map_err(Error::internal)?),
            note: Set(format!("refund_restock:{}:{record_id}", order.order_no)),
            created_by: Set(Some(admin_id)),
            created_at: Set(now),
            updated_at: Set(now),
            ..Default::default()
        }
        .insert(conn)
        .await
        .dom()?;
        for secret in new_cards {
            card_secrets::ActiveModel {
                product_id: Set(target.product_id),
                sku_id: Set(target.sku_id),
                batch_id: Set(Some(batch.id)),
                secret: Set(secret),
                status: Set("available".into()),
                created_at: Set(now),
                updated_at: Set(now),
                ..Default::default()
            }
            .insert(conn)
            .await
            .dom()?;
        }
    }
    Ok(())
}

/// Switches the fee-refunded flag of a manual refund (lock order, then record; RFD-01).
pub(crate) async fn set_fee_flag_in<C: ConnectionTrait>(
    conn: &C,
    record_id: Id,
    refunded: bool,
    now: DateTime<Utc>,
) -> Result<RefundRecord> {
    let not_found = || Error::not_found(keys::ORDER_NOT_FOUND);
    let initial = order_refund_records::Entity::find_by_id(record_id)
        .filter(order_refund_records::Column::DeletedAt.is_null())
        .one(conn)
        .await
        .dom()?
        .ok_or_else(not_found)?;
    if initial.type_ != refund_type::MANUAL {
        return Err(Error::bad_request(keys::ORDER_STATUS_INVALID));
    }
    let order = map::load_locked(conn, initial.order_id)
        .await?
        .ok_or_else(not_found)?;
    let record = order_refund_records::Entity::find_by_id(record_id)
        .filter(order_refund_records::Column::DeletedAt.is_null())
        .lock_exclusive()
        .one(conn)
        .await
        .dom()?
        .ok_or_else(not_found)?;
    if record.order_id != order.id {
        return Err(not_found());
    }
    let amount = if refunded {
        fee_refund(conn, &order, Amount::new(record.amount), record.id).await?
    } else {
        Amount::ZERO
    };
    order_refund_records::Entity::update_many()
        .col_expr(
            order_refund_records::Column::PaymentFeeRefunded,
            Expr::value(refunded),
        )
        .col_expr(
            order_refund_records::Column::PaymentFeeRefundedAmount,
            Expr::value(amount.decimal()),
        )
        .col_expr(order_refund_records::Column::UpdatedAt, Expr::value(now))
        .filter(order_refund_records::Column::Id.eq(record.id))
        .exec(conn)
        .await
        .dom()?;
    let mut out = map::refund_to_domain(record);
    out.payment_fee_refunded = refunded;
    out.payment_fee_refunded_amount = amount;
    out.updated_at = now;
    Ok(out)
}

/// Refund records of the given orders, oldest first.
pub(crate) async fn records_of<C: ConnectionTrait>(
    conn: &C,
    order_ids: &[Id],
) -> Result<Vec<RefundRecord>> {
    if order_ids.is_empty() {
        return Ok(Vec::new());
    }
    Ok(order_refund_records::Entity::find()
        .filter(order_refund_records::Column::OrderId.is_in(order_ids.to_vec()))
        .filter(order_refund_records::Column::DeletedAt.is_null())
        .order_by_asc(order_refund_records::Column::CreatedAt)
        .order_by_asc(order_refund_records::Column::Id)
        .all(conn)
        .await
        .dom()?
        .into_iter()
        .map(map::refund_to_domain)
        .collect())
}
