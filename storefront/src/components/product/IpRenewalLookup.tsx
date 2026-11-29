import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { extractCards, lookupTargets, openRenewalPortal, orderCards, type RenewalTarget } from '@/utils/ipRenewalTargets'
import { useI18n } from 'vue-i18n'
import { RotateCw } from 'lucide-vue-next'
import { categoryAPI, productAPI } from '@/api/catalog'
import { guestOrderAPI, userOrderAPI } from '@/api/order'
import type { Order, Product } from '@/api/types'
import { isFulfillmentTruncated } from '@/utils/orderPayment'
import { ApiError } from '@/api/client'
import { useUserAuthStore } from '@/stores/userAuth'
import { useAppStore } from '@/stores/app'
import { Button, Input, Modal } from '@/components/ui'
import { useLocalized } from '@/composables/useLocalized'
import { activeSkus } from '@/utils/productPricing'
import { catalogTemplate } from '@/utils/catalogTemplates'
import { createCategoryMap } from '@/utils/category'

/** Split orders retain each delivered line's own order number for card matching. */
export function deliveredItems(order: Order): { no: string; id: number; cards: string[]; truncated: boolean }[] {
  if (order.canceled_at || (order.refund_state && order.refund_state !== 'none')) return []
  if (order.children?.length) return order.children.flatMap(deliveredItems)
  if (!['delivered', 'completed'].includes(order.status) || Number(order.refunded_amount || 0) > 0) return []
  const cards = orderCards(order)
  return (order.items ?? []).flatMap(item => item.product_id ? [{ no: order.order_no, id: item.product_id, cards, truncated: !!order.fulfillment?.payload_truncated || isFulfillmentTruncated(order.fulfillment) }] : [])
}

const cardProduct = async (card: string, orderNos: string[], signal: AbortSignal) => {
  const response = await fetch('https://ip.xiaodianpu.cc/api/v1/portal/renewal-product', {
    method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ card, order_nos: orderNos }),
  })
  if (response.status === 429 || response.status >= 500) throw new Error('unavailable')
  if (!response.ok) return null
  const body = await response.json()
  return Number.isSafeInteger(body.product_id) && body.product_id > 0 ? body.product_id as number : null
}

export const IpRenewalLookup = defineComponent({
  setup() {
    const { t } = useI18n()
    const { getLocalizedText } = useLocalized()
    const auth = useUserAuthStore()
    const app = useAppStore()
    const route = useRoute()
    const open = ref(route.query.renewal === '1'), busy = ref(false), guest = ref(false)
    const orderNo = ref(''), card = ref(''), email = ref(''), password = ref('')
    const feedback = ref(''), matches = ref<Product[]>([])
    const guestOrder = computed(() => !!orderNo.value.trim() && (!auth.isAuthenticated || guest.value))
    const ready = computed(() => (orderNo.value.trim() || card.value.trim()) && (!guestOrder.value || (email.value.trim() && password.value.trim())))
    let current: AbortController | undefined
    let records: ReturnType<typeof deliveredItems> = []
    let download: ((no: string) => Promise<Blob>) | undefined
    let providedCard = ''
    let cancelHandoff: (() => void) | undefined
    const targetProduct = ref(0), finding = ref(false)
    const targetStatus = ref(''), targets = ref<RenewalTarget[]>([])
    let orderChallenge = ''
    const portalOrigin = 'https://ip.xiaodianpu.cc'
    function acceptChallenge(event: MessageEvent) {
      if (event.origin === portalOrigin && event.source === window.opener && event.data?.type === 'ip-order-challenge' && typeof event.data.nonce === 'string') orderChallenge = event.data.nonce
    }
    onMounted(() => {
      if (route.query.renewal !== '1' || !window.opener) return
      window.addEventListener('message', acceptChallenge)
      window.opener.postMessage({ type: 'ip-order-lookup-ready' }, portalOrigin)
    })
    onBeforeUnmount(() => window.removeEventListener('message', acceptChallenge))
    function reset() {
      cancelHandoff?.()
      records = []; providedCard = ''; download = undefined
      targets.value = []; targetProduct.value = 0; targetStatus.value = ''; finding.value = false
      current?.abort()
      current = undefined
      busy.value = false
      matches.value = []
      feedback.value = ''
    }
    function close() {
      reset()
      open.value = false
      orderNo.value = card.value = email.value = password.value = ''
      guest.value = false
    }
    onBeforeUnmount(close)
    async function search() {
      if (!ready.value || busy.value) return
      reset()
      const request = new AbortController()
      current = request
      busy.value = true
      const no = orderNo.value.trim(), secret = card.value.trim()
      try {
        let entries: ReturnType<typeof deliveredItems> = []
        if (no) {
          const options = { silentBusinessError: true }
          const response = guestOrder.value
            ? await guestOrderAPI.detail(no, { email: email.value.trim(), order_password: password.value }, options)
            : await userOrderAPI.detail(no, options)
          if (request.signal.aborted) return
          entries = deliveredItems(response.data)
          if (!entries.length) { feedback.value = 'empty'; return }
        }
        let ids = [...new Set(entries.map(item => item.id))]
        if (secret) {
          const id = await cardProduct(secret, [...new Set(entries.map(item => item.no))], request.signal)
          ids = id && (!no || ids.includes(id)) ? [id] : []
        }
        if (request.signal.aborted) return
        if (ids.length) {
          const catalog = createCategoryMap((await categoryAPI.list()).data)
          const results = await Promise.all(ids.map(async id => {
            try { return (await productAPI.byId(id)).data }
            catch (error) { if (error instanceof ApiError && error.httpStatus === 404) return null; throw error }
          }))
          if (request.signal.aborted) return
          matches.value = results.filter((p): p is Product => !!p && activeSkus(p).length > 0 &&
            catalogTemplate(catalog.get(p.category_id ?? p.category?.id ?? 0) ?? p.category ?? undefined, catalog, app.config?.category_list_templates) === 'ip')
        }
        feedback.value = matches.value.length ? 'matched' : 'empty'
        if (matches.value.length) {
          records = entries.filter(item => matches.value.some(p => p.id === item.id))
          if (!secret && records.some(item => item.truncated)) {
            const credentials = guestOrder.value ? { email: email.value.trim(), order_password: password.value } : undefined
            download = order => credentials ? guestOrderAPI.downloadFulfillment(order, credentials) : userOrderAPI.downloadFulfillment(order)
          }
          providedCard = secret
          card.value = password.value = ''
        }
      } catch (err) {
        if (!request.signal.aborted) feedback.value = err instanceof ApiError && [401, 403, 404].includes(err.httpStatus) ? 'empty' : 'retry'
      } finally {
        if (current === request) busy.value = false
      }
    }
    async function findOriginal(p: Product) {
      current?.abort()
      const request = new AbortController()
      current = request
      targets.value = []
      targetStatus.value = ''
      targetProduct.value = p.id
      finding.value = true
      const lines = records.filter(item => item.id === p.id)
      try {
        const ownedCards = new Set(lines.flatMap(item => item.cards))
        if (download) {
          for (const no of new Set(lines.filter(item => item.truncated).map(item => item.no))) {
            const full = await (await download(no)).text()
            if (request.signal.aborted) return
            for (const value of extractCards(full)) ownedCards.add(value)
          }
        }
        const candidates = providedCard ? [providedCard] : [...ownedCards]
        const found = await lookupTargets(p.id, candidates, [...new Set(lines.map(item => item.no))], request.signal)
        if (request.signal.aborted) return
        targets.value = found
        targetStatus.value = found.length ? 'pick' : 'noTarget'
      } catch {
        if (!request.signal.aborted) targetStatus.value = 'retry'
      } finally { if (current === request) finding.value = false }
    }
    function useTarget(target: RenewalTarget, p: Product) {
      cancelHandoff?.()
      if (orderChallenge && window.opener && !window.opener.closed) {
        window.opener.postMessage({ type: 'ip-renewal-selection', nonce: orderChallenge, card: target.card, ip: target.ip, slug: p.slug }, portalOrigin)
        close()
        window.close()
        return
      }
      cancelHandoff = openRenewalPortal(target, p.slug, () => { targetStatus.value = 'popup' })
    }
    const field = (label: string, value: typeof card, type: string, max: number) => <label class="grid gap-1 text-sm font-medium text-fg">
      {t('ipRenewal.' + label)}
      <Input type={type} maxlength={max} autocomplete="off" modelValue={value.value} onUpdate:modelValue={next => { reset(); value.value = next }} />
    </label>
    return () => <>
      <Button size="sm" variant="outline" class="min-h-11" onClick={() => { open.value = true }}><RotateCw aria-hidden="true" class="size-4" />{t('ipRenewal.title')}</Button>
      <Modal open={open.value} sheet title={t('ipRenewal.title')} onClose={close}>
        <form class="grid gap-3" onSubmit={e => { e.preventDefault(); void search() }}>
          <p class="text-sm text-muted">{t('ipRenewal.hint')}</p>
          {field('order', orderNo, 'text', 128)}
          {auth.isAuthenticated && orderNo.value && <label class="flex min-h-11 items-center gap-2"><input type="checkbox" checked={guest.value} onChange={() => { reset(); guest.value = !guest.value }} />{t('ipRenewal.guest')}</label>}
          {guestOrder.value && <>{field('email', email, 'email', 254)}{field('password', password, 'password', 128)}</>}
          {field('card', card, 'password', 256)}
          <Button type="submit" disabled={!ready.value || busy.value} loading={busy.value}>{t('ipRenewal.search')}</Button>
        </form>
        {feedback.value && <p role="status" class="mt-4 text-sm text-fg">{t('ipRenewal.' + feedback.value)}</p>}
        {matches.value.map(p => <div key={p.id} class="mt-2 grid gap-2 rounded-zs border border-line p-3">
          <strong>{getLocalizedText(p.title)}</strong>
          <span class="text-sm text-muted">{activeSkus(p).map(s => s.spec_values?.['周期']).map(value => typeof value === 'string' ? value : value && typeof value === 'object' ? getLocalizedText(value as Record<string, unknown>) : '').filter(Boolean).join(' / ')}</span>
          <Button variant="outline" disabled={finding.value} onClick={() => void findOriginal(p)}>{t('ipRenewal.findTarget')}</Button>
          {targetProduct.value === p.id && <div aria-live="polite" class="grid gap-2">
            <span class="text-sm text-muted">{t('ipRenewal.' + (finding.value ? 'looking' : targetStatus.value || 'looking'))}</span>
            {targets.value.map(item => <button type="button" class="grid min-h-11 gap-1 rounded-zs-sm border border-primary/30 bg-primary-soft p-3 text-start" onClick={() => useTarget(item, p)}>
              <strong>{item.ip}</strong><small>{t('ipRenewal.until', { date: new Date(item.expires * 1000).toLocaleDateString(app.locale) })}</small>
              <span class="text-sm text-primary-text">{t('ipRenewal.renewThis')}</span>
            </button>)}
          </div>}
          <Button variant="soft" to={{ name: 'product-detail', params: { slug: p.slug } }} onClick={close}>{t('catalogBrowse.choosePlan')}</Button>
        </div>)}
      </Modal>
    </>
  },
})
