import type { Order } from '@/api/types'
import { fulfillmentDeliveryLines } from './orderPayment'

const portal = 'https://ip.xiaodianpu.cc'
const cardPattern = /(?:^|[^A-Za-z0-9_-])(SC2\.[A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/g

export const extractCards = (text: string) => [...text.matchAll(cardPattern)].map(match => match[1]!)

export function orderCards(order: Order) {
  const fulfillment = order.fulfillment
  return [...new Set([fulfillment?.payload ?? '', ...fulfillmentDeliveryLines(fulfillment)]
    .flatMap(extractCards))]
}

export interface RenewalTarget { card: string; ip: string; expires: number }

export async function lookupTargets(productId: number, cards: string[], orders: string[], signal: AbortSignal) {
  const targets: RenewalTarget[] = []
  for (let i = 0; i < cards.length; i += 12) {
    const batch = cards.slice(i, i + 12)
    const response = await fetch(portal + '/api/v1/portal/renewal-targets', {
      method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ product_id: productId, cards: batch, order_nos: orders }),
    })
    if (!response.ok) throw new Error('lookup')
    const body = await response.json()
    if (!Array.isArray(body.targets)) throw new Error('response')
    for (const row of body.targets) {
      const card = batch[row.index]
      if (typeof card === 'string' && typeof row.ip === 'string' && row.ip && Number.isSafeInteger(row.expires_unix) && row.expires_unix * 1000 > Date.now()) {
        targets.push({ card, ip: row.ip, expires: row.expires_unix })
      }
    }
  }
  return targets
}

/** Only the newly opened portal window receives the selected card. Nothing is put in its URL. */
export function openRenewalPortal(target: RenewalTarget, slug: string, failed: () => void) {
  const tab = window.open(portal + '/#renew', '_blank')
  if (!tab) { failed(); return () => {} }
  const cancel = () => { window.removeEventListener('message', ready); window.clearTimeout(timer) }
  const ready = (event: MessageEvent) => {
    if (event.source !== tab || event.origin !== portal || event.data?.type !== 'ip-renewal-ready' || typeof event.data.nonce !== 'string') return
    tab.postMessage({ type: 'ip-renewal-selection', nonce: event.data.nonce, card: target.card, ip: target.ip, slug }, portal)
    cancel()
  }
  const timer = window.setTimeout(() => { cancel(); failed() }, 25000)
  window.addEventListener('message', ready)
  return cancel
}
