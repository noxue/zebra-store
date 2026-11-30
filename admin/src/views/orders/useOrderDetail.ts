import { reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminAPI } from '@/api/admin'
import type { AdminOrder, AdminProcurementOrder } from '@/api/types'
import { errorMessage } from '@/api/client'
import { confirmAction } from '@/utils/confirm'
import { downloadBlob } from '@/utils/download'
import { canManualRefund, canRefundToWallet, checkRefundAmount, refundableAmountValue } from './orderUtils'

export type RefundTab = 'original' | 'wallet' | 'manual'

/** State + actions of the order detail dialog (fetch, refunds, fulfillment download). */
export function useOrderDetail(opts: { maxRefundDays: () => number; onChanged: () => void }) {
  const { t } = useI18n()

  const loading = ref(false)
  const error = ref('')
  const order = ref<AdminOrder | null>(null)
  const procurement = ref<AdminProcurementOrder | null>(null)
  let seq = 0

  const refundTab = ref<RefundTab>('wallet')
  const wallet = reactive({ amount: '', remark: '', submitting: false, error: '', success: '' })
  const original = reactive({ amount: '', remark: '', forceRefund: false, restockCards: false, submitting: false, error: '', success: '' })
  const manual = reactive({ amount: '', reason: '', transferRef: '', paymentFeeRefunded: true, submitting: false, error: '', success: '' })
  const downloading = ref(false)

  const defaultRefundTab = (o: AdminOrder | null): RefundTab =>
    o?.user_id && Number(o?.online_paid_amount ?? 0) === 0 ? 'wallet' : (o?.original_refund_supported || o?.refund_mode === 'automatic') ? 'original' : 'manual'

  const resetForms = () => {
    Object.assign(wallet, { amount: '', remark: '', error: '', success: '' })
    Object.assign(original, { amount: '', remark: '', forceRefund: false, restockCards: false, error: '', success: '' })
    Object.assign(manual, { amount: '', reason: '', transferRef: '', paymentFeeRefunded: true, error: '', success: '' })
  }

  const fetchDetail = async (orderId: number, keepTab = false) => {
    const current = ++seq
    loading.value = true
    error.value = ''
    order.value = null
    procurement.value = null
    try {
      const res = await adminAPI.getOrder(orderId)
      if (current !== seq) return
      order.value = res.data
      if (!keepTab) refundTab.value = defaultRefundTab(res.data)
      try {
        const proc = await adminAPI.getProcurementOrders({ order_no: res.data?.order_no, page_size: 1 })
        if (current === seq && Array.isArray(proc.data) && proc.data.length > 0) procurement.value = proc.data[0] ?? null
      } catch {
        // procurement order may not exist
      }
    } catch (err) {
      if (current === seq) error.value = errorMessage(err, t('admin.orders.detailFetchFailed'))
    } finally {
      if (current === seq) loading.value = false
    }
  }

  // Only read the order while the gateway reconciles the already submitted attempt.
  const pendingOrderId = () => {
    const o = order.value
    return o && ['preparing', 'pending'].includes(o.refund_attempt?.status ?? '') ? o.id : null
  }
  watch(pendingOrderId, (id, _oldId, onCleanup) => {
    if (!id) return
    const orderId = id
    let active = true
    let timer = window.setTimeout(refresh, 10000)
    async function refresh() {
      try {
        const result = await adminAPI.getOrder(orderId, { silent: true })
        if (!active || pendingOrderId() !== id) return
        order.value = result.data
        if (!pendingOrderId()) {
          original.success = ''
          opts.onChanged()
        }
      } catch {
        // A later read can recover from a temporary network failure.
      } finally {
        if (active && pendingOrderId() === id) timer = window.setTimeout(refresh, 10000)
      }
    }
    onCleanup(() => { active = false; window.clearTimeout(timer) })
  })

  const open = (seed: AdminOrder | null) => {
    resetForms()
    refundTab.value = defaultRefundTab(seed)
    if (seed?.id) void fetchDetail(seed.id)
  }

  const close = () => {
    seq++
    order.value = null
    procurement.value = null
    error.value = ''
    loading.value = false
    refundTab.value = 'wallet'
    resetForms()
  }

  const amountError = (raw: string) => {
    const check = checkRefundAmount(raw, refundableAmountValue(order.value))
    if (check === 'invalid') return t('admin.orders.refundInvalidAmount')
    if (check === 'exceeded') return t('admin.orders.refundExceeded')
    return ''
  }

  const submitWallet = async () => {
    const o = order.value
    if (!o) return
    wallet.error = ''
    wallet.success = ''
    if (!canRefundToWallet(o, opts.maxRefundDays())) {
      wallet.error = t('admin.orders.refundNoRemaining')
      return
    }
    const invalid = amountError(wallet.amount)
    if (invalid) {
      wallet.error = invalid
      return
    }
    wallet.submitting = true
    try {
      await adminAPI.refundOrderToWallet(o.id, { amount: wallet.amount.trim(), remark: wallet.remark.trim() || undefined })
      await fetchDetail(o.id, true)
      wallet.success = order.value?.refund_state === 'syncing' ? t('admin.orders.refundState.syncing') : t('admin.orders.refundSuccess')
      wallet.amount = ''
      wallet.remark = ''
      opts.onChanged()
    } catch (err) {
      wallet.error = errorMessage(err, t('admin.orders.refundFailed'))
    } finally {
      wallet.submitting = false
    }
  }

  const submitManual = async () => {
    const o = order.value
    if (!o) return
    manual.error = ''
    manual.success = ''
    if (!canManualRefund(o, opts.maxRefundDays())) {
      manual.error = t('admin.orders.refundNoRemaining')
      return
    }
    const invalid = amountError(manual.amount)
    if (invalid) {
      manual.error = invalid
      return
    }
    manual.submitting = true
    try {
      await adminAPI.prepareManualRefundOrder(o.id, {
        amount: manual.amount.trim(),
        remark: manual.reason.trim() || undefined,
        payment_fee_refunded: manual.paymentFeeRefunded,
      })
      await fetchDetail(o.id, true)
      manual.success = t('admin.orders.manualRefundPrepared')
      manual.amount = ''
      manual.reason = ''
      manual.paymentFeeRefunded = true
      opts.onChanged()
    } catch (err) {
      manual.error = errorMessage(err, t('admin.orders.refundFailed'))
    } finally {
      manual.submitting = false
    }
  }

  const confirmManual = async () => {
    const o = order.value
    const attempt = o?.refund_attempt
    if (!o || !attempt || attempt.status !== 'manual_awaiting') return
    manual.error = ''
    manual.success = ''
    if (!manual.transferRef.trim()) {
      manual.error = t('admin.orders.manualTransferRefRequired')
      return
    }
    manual.submitting = true
    try {
      await adminAPI.confirmManualRefundOrder(o.id, {
        attempt_id: attempt.id,
        transfer_ref: manual.transferRef.trim(),
      })
      await fetchDetail(o.id, true)
      manual.success = t('admin.orders.manualRefundSuccess')
      manual.transferRef = ''
      opts.onChanged()
    } catch (err) {
      manual.error = errorMessage(err, t('admin.orders.refundFailed'))
    } finally {
      manual.submitting = false
    }
  }

  const cancelManual = async () => {
    const o = order.value
    const attempt = o?.refund_attempt
    if (!o || !attempt || attempt.status !== 'manual_awaiting') return
    manual.error = ''
    manual.success = ''
    manual.submitting = true
    try {
      const response = await adminAPI.cancelManualRefundOrder(o.id, { attempt_id: attempt.id })
      await fetchDetail(o.id, true)
      manual.success = response.data?.attempt?.status === 'manual_canceled'
        ? t('admin.orders.manualRefundCanceled')
        : t('admin.orders.originalRefundPending')
      opts.onChanged()
    } catch (err) {
      manual.error = errorMessage(err, t('admin.orders.refundFailed'))
    } finally {
      manual.submitting = false
    }
  }

  const submitOriginal = async () => {
    const o = order.value
    if (!o) return
    original.error = ''
    original.success = ''
    if (!canManualRefund(o, original.forceRefund ? 0 : opts.maxRefundDays())) {
      original.error = t('admin.orders.refundNoRemaining')
      return
    }
    const invalid = amountError(original.amount)
    if (invalid) {
      original.error = invalid
      return
    }
    if (original.restockCards && (!original.forceRefund || Number(original.amount) !== Number(o.total_amount) || Number(o.refunded_amount || 0) !== 0)) {
      original.error = t('admin.orders.restockFullOnly')
      return
    }
    if (original.forceRefund && !await confirmAction({
      title: t('admin.orders.forceRefund'),
      description: t(original.restockCards ? 'admin.orders.forceRefundConfirmRestock' : 'admin.orders.forceRefundConfirm'),
      variant: 'destructive',
    })) return
    const requestSeq = seq
    original.submitting = true
    try {
      const response = await adminAPI.originalRefundOrder(o.id, {
        amount: original.amount.trim(),
        remark: original.remark.trim() || undefined,
        payment_fee_refunded: false,
        force_refund: original.forceRefund,
        restock_cards: original.forceRefund && original.restockCards,
      })
      if (requestSeq !== seq) return
      await fetchDetail(o.id, true)
      if (response.data?.attempt?.status === 'failed') {
        if (!order.value?.refund_failures?.some(row => row.id === response.data.attempt.id)) original.error = t('admin.orders.refundFailed')
      }
      else original.success = response.data?.attempt?.status === 'succeeded'
        ? t('admin.orders.originalRefundSuccess')
        : t('admin.orders.originalRefundPending')
      opts.onChanged()
    } catch (err) {
      if (requestSeq !== seq) return
      original.error = errorMessage(err, t('admin.orders.refundFailed'))
      try {
        const updated = (await adminAPI.getOrder(o.id, { silent: true })).data
        if (requestSeq !== seq || !updated) return
        order.value = updated
        const attempt = updated.refund_attempt
        if (attempt && attempt.id !== o.refund_attempt?.id &&
          (pendingOrderId() || attempt.status === 'succeeded' || updated.refund_failures?.some(row => row.id === attempt.id))) {
          original.error = ''
          if (attempt.status === 'succeeded') original.success = t('admin.orders.originalRefundSuccess')
          opts.onChanged()
        }
      } catch {
        // Keep the submission error when the order cannot be read.
      }
    } finally {
      original.submitting = false
    }
  }

  const downloadFulfillment = async (orderId: number, orderNo: string) => {
    if (downloading.value) return
    downloading.value = true
    try {
      const res = await adminAPI.downloadFulfillment(orderId)
      const blob = new Blob([res.data], { type: 'text/plain; charset=utf-8' })
      downloadBlob(blob, `fulfillment-${orderNo}.txt`)
    } catch {
      /* already notified */
    } finally {
      downloading.value = false
    }
  }

  return {
    loading,
    error,
    order,
    procurement,
    refundTab,
    wallet,
    original,
    manual,
    downloading,
    open,
    close,
    fetchDetail,
    submitWallet,
    submitManual,
    confirmManual,
    cancelManual,
    submitOriginal,
    downloadFulfillment,
  }
}
