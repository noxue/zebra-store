import type { Order, SiteConfig } from '@/api/types'

export function renewalService(config: SiteConfig | null | undefined, categoryId: number | null | undefined) {
  if (!categoryId) return null
  const service = config?.category_renewal_services?.[categoryId]
  if (!service || !Number.isSafeInteger(service.converter_id) || service.converter_id <= 0) return null
  try {
    const url = new URL(service.portal_url)
    return url.protocol === 'https:' && !url.username && !url.password ? url : null
  } catch { return null }
}

export function deliveredItems(order: Order): { no: string; id: number }[] {
  if (order.canceled_at || (order.refund_state && order.refund_state !== 'none') || Number(order.refunded_amount || 0) > 0) return []
  if (order.children?.length) return order.children.flatMap(deliveredItems)
  if (!['delivered', 'completed'].includes(order.status)) return []
  return (order.items ?? []).flatMap(item => item.product_id ? [{ no: order.order_no, id: item.product_id }] : [])
}

export function openRenewalPortal(portal: URL, reference: string, productUrl: string | null, failed: () => void) {
  const tab = window.open(portal.href, '_blank')
  if (!tab) { failed(); return () => { } }
  const cancel = () => { window.removeEventListener('message', ready); window.clearTimeout(timer) }
  const ready = (event: MessageEvent) => {
    if (event.source !== tab || event.origin !== portal.origin || event.data?.type !== 'zebra.renewal.ready.v1' || typeof event.data.nonce !== 'string') return
    tab.postMessage({ type: 'zebra.renewal.selection.v1', nonce: event.data.nonce, reference, product_url: productUrl }, portal.origin)
    cancel()
  }
  const timer = window.setTimeout(() => { cancel(); failed() }, 25000)
  window.addEventListener('message', ready)
  return cancel
}
