import { computed, defineComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { deliveredItems, openRenewalPortal, renewalService } from '@/utils/renewalService'
import { useI18n } from 'vue-i18n'
import { RotateCw } from 'lucide-vue-next'
import { productAPI } from '@/api/catalog'
import { guestOrderAPI, userOrderAPI, renewalAPI, type GuestCredentials } from '@/api/order'
import type { Product, RenewalResult, RenewalTarget } from '@/api/types'
import { ApiError } from '@/api/client'
import { useUserAuthStore } from '@/stores/userAuth'
import { useAppStore } from '@/stores/app'
import { Button, Input, Modal } from '@/components/ui'
import { useLocalized } from '@/composables/useLocalized'
import { activeSkus } from '@/utils/productPricing'

export const RenewalLookup = defineComponent({
  props: { categoryId: { type: Number, required: true }, productId: Number },
  setup(props) {
    const { t } = useI18n()
    const { getLocalizedText } = useLocalized()
    const auth = useUserAuthStore()
    const app = useAppStore()
    const route = useRoute()
    const router = useRouter()
    const portal = computed(() => renewalService(app.config, props.categoryId))
    const supported = ref(!props.productId)
    watch(() => [props.productId, portal.value?.href] as const, async ([id, url], _, onCleanup) => {
      let live = true
      onCleanup(() => { live = false })
      supported.value = !!url && !id
      if (id && url) {
        try {
          const result = await renewalAPI.supports(id)
          if (live) supported.value = result.data === true
        } catch { /* Unavailable capabilities stay hidden. */ }
      }
    }, { immediate: true })
    const open = ref(route.query.renewal === '1'), busy = ref(false), guest = ref(false)
    const orderNo = ref(''), card = ref(''), email = ref(''), password = ref('')
    const preferProof = ref(false), locator = ref('')
    const locatorSkus = ref<number[]>()
    const locatorLabel = computed(() => app.config?.category_renewal_services?.[props.categoryId]?.locator_label?.trim())
    const locatorMode = computed(() => Boolean(locatorLabel.value) && !preferProof.value)
    const feedback = ref(''), matches = ref<Product[]>([])
    const guestOrder = computed(() => !!orderNo.value.trim() && (!auth.isAuthenticated || guest.value))
    const ready = computed(() => locatorMode.value ? Boolean(locator.value.trim()) : (orderNo.value.trim() || card.value.trim()) && (!guestOrder.value || (email.value.trim() && password.value.trim())))
    let current: AbortController | undefined
    let records: ReturnType<typeof deliveredItems> = []
    let proof = ''
    let owner: GuestCredentials | undefined
    let cancelHandoff: (() => void) | undefined
    const targetProduct = ref(0), finding = ref(false)
    const targetStatus = ref(''), targets = ref<RenewalTarget[]>([])
    let orderChallenge = ''
    const portalOrigin = () => portal.value?.origin
    function acceptChallenge(event: MessageEvent) {
      if (event.origin === portalOrigin() && event.source === window.opener && event.data?.type === 'zebra.renewal.challenge.v1' && typeof event.data.nonce === 'string') orderChallenge = event.data.nonce
    }
    onMounted(() => {
      if (route.query.renewal !== '1' || !window.opener || !portal.value) return
      window.addEventListener('message', acceptChallenge)
      window.opener.postMessage({ type: 'zebra.renewal.order-ready.v1' }, portal.value!.origin)
    })
    onBeforeUnmount(() => window.removeEventListener('message', acceptChallenge))
    function reset() {
      cancelHandoff?.()
      locatorSkus.value = undefined
      records = []; proof = ''; owner = undefined
      targets.value = []; targetProduct.value = 0; targetStatus.value = ''; finding.value = false
      current?.abort()
      current = undefined
      busy.value = false
      matches.value = []
      feedback.value = ''
    }
    function close() {
      reset()
      preferProof.value = false
      locator.value = ''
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
      const locating = locatorMode.value
      const no = locating ? '' : orderNo.value.trim(), secret = locating ? '' : card.value.trim()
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
        const guestAuth = !locating && guestOrder.value ? { email: email.value.trim(), order_password: password.value } : undefined
        const query = { category_id: props.categoryId, ...(secret ? { credential: secret } : {}), ...(locating ? { locator: locator.value.trim() } : {}), targets: false, offset: 0 }
        const accepted = []
        if (no) {
          for (const entry of entries) {
            if (request.signal.aborted) return
            const reply = await renewalAPI.lookup({ ...query, product_id: entry.id }, entry.no, guestAuth)
            if (reply.data.product_id === entry.id) accepted.push(entry)
          }
        } else {
          const reply = await renewalAPI.lookup(query)
          if (request.signal.aborted) return
          if (locating) locatorSkus.value = reply.data.eligible_sku_ids
          if (reply.data.product_id) accepted.push({ id: reply.data.product_id, no: '' })
        }
        const products = await Promise.all([...new Set(accepted.map(row => row.id))].map(async id => {
          try { return (await productAPI.byId(id)).data }
          catch (error) { if (error instanceof ApiError && [error.statusCode, error.httpStatus].includes(404)) return null; throw error }
        }))
        if (request.signal.aborted) return
        matches.value = products.filter((p): p is Product => !!p && p.category_id === props.categoryId && activeSkus(p).length > 0)
        feedback.value = matches.value.length ? (locating ? 'locatorMatch' : 'matched') : (locating ? 'locatorEmpty' : 'empty')
        if (matches.value.length) {
          records = accepted
          proof = secret
          owner = guestAuth
          card.value = password.value = ''
          if (!locating && matches.value.length === 1) {
            busy.value = false
            await findOriginal(matches.value[0]!)
          }
        }
      } catch (err) {
        if (!request.signal.aborted) feedback.value = err instanceof ApiError && [401, 403, 404].some(code => code === err.statusCode || code === err.httpStatus) ? 'empty' : 'retry'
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
        const found: RenewalTarget[] = []
        for (const no of new Set(lines.map(item => item.no))) {
          let offset: number | null = 0
          while (offset !== null) {
            if (request.signal.aborted) return
            const result: RenewalResult = (await renewalAPI.lookup({ category_id: props.categoryId, product_id: p.id, credential: proof || undefined, targets: true, offset }, no || undefined, owner)).data
            found.push(...result.targets.filter(item => item.expires_unix * 1000 > Date.now()))
            if (result.next_offset !== null && result.next_offset <= offset) throw new Error('Invalid continuation')
            offset = result.next_offset
          }
        }
        if (request.signal.aborted) return
        targets.value = found
        targetStatus.value = found.length ? 'pick' : 'noTarget'
      } catch {
        if (!request.signal.aborted) targetStatus.value = 'retry'
      } finally { if (current === request) finding.value = false }
    }
    function planRoute(ids: number[] | undefined, p: Product) {
      const allowed = ids === undefined ? null : activeSkus(p).filter(sku => ids.includes(sku.id)).map(sku => sku.id)
      if (allowed?.length === 0) return null
      return { name: 'product-detail', params: { slug: p.slug }, query: allowed ? { renewal_skus: allowed.join(',') } : {} }
    }
    function useTarget(target: RenewalTarget, p: Product) {
      cancelHandoff?.()
      const plan = planRoute(target.eligible_sku_ids, p)
      if (!portal.value) return
      const url = plan ? new URL(router.resolve(plan).href, location.origin).href : null
      if (orderChallenge && window.opener && !window.opener.closed) {
        window.opener.postMessage({ type: 'zebra.renewal.selection.v1', nonce: orderChallenge, reference: target.reference, product_url: url }, portal.value.origin)
        close(); window.close(); return
      }
      cancelHandoff = openRenewalPortal(portal.value, target.reference, url, () => { targetStatus.value = 'popup' })
    }
    const field = (label: string, value: typeof card, type: string, max: number) => <label class="grid gap-1 text-sm font-medium text-fg">
      {t('serviceRenewal.' + label)}
      <Input type={type} maxlength={max} autocomplete="off" modelValue={value.value} onUpdate:modelValue={next => { reset(); value.value = next }} />
    </label>
    return () => supported.value && portal.value ? <>
      <Button size="sm" variant="outline" class="min-h-11" onClick={() => { open.value = true }}><RotateCw aria-hidden="true" class="size-4" />{t('serviceRenewal.title')}</Button>
      <Modal open={open.value} sheet title={t('serviceRenewal.title')} onClose={close}>
        <form class="grid gap-3" onSubmit={e => { e.preventDefault(); void search() }}>
          <p class="text-sm text-muted">{t(locatorMode.value ? 'serviceRenewal.locatorHelp' : 'serviceRenewal.hint')}</p>
          {locatorMode.value ? <label class="grid gap-1 text-sm font-medium text-fg">{locatorLabel.value}
            <Input maxlength={128} autocomplete="off" modelValue={locator.value} onUpdate:modelValue={next => { reset(); locator.value = next }} />
          </label> : <>
          {field('order', orderNo, 'text', 128)}
          {auth.isAuthenticated && orderNo.value && <label class="flex min-h-11 items-center gap-2"><input type="checkbox" checked={guest.value} onChange={() => { reset(); guest.value = !guest.value }} />{t('serviceRenewal.guest')}</label>}
          {guestOrder.value && <>{field('email', email, 'email', 254)}{field('password', password, 'password', 128)}</>}
          {field('card', card, 'password', 4096)}</>}
          <Button type="submit" disabled={!ready.value || busy.value} loading={busy.value}>{t('serviceRenewal.search')}</Button>
          {locatorLabel.value && <button type="button" class="min-h-11 text-start text-sm text-primary-text" onClick={() => {
            reset()
            preferProof.value = !preferProof.value
            orderNo.value = card.value = email.value = password.value = locator.value = ''
          }}>{locatorMode.value ? t('serviceRenewal.useProof') : t('serviceRenewal.useLocator', { label: locatorLabel.value })}</button>}
        </form>
        {feedback.value && <p role="status" class="mt-4 text-sm text-fg">{t('serviceRenewal.' + feedback.value)}</p>}
        {matches.value.map(p => <div key={p.id} class="mt-2 grid gap-2 rounded-zs border border-line p-3">
          <strong>{getLocalizedText(p.title)}</strong>
          {locatorMode.value && (planRoute(locatorSkus.value, p)
            ? <Button variant="soft" to={planRoute(locatorSkus.value, p)!} onClick={close}>{t('serviceRenewal.buyPlan')}</Button>
            : <p>{t('serviceRenewal.noPlan')}</p>)}
          {!locatorMode.value && (targetProduct.value !== p.id || targetStatus.value === 'retry') && <Button variant="outline" disabled={finding.value} onClick={() => void findOriginal(p)}>{t('serviceRenewal.findTarget')}</Button>}
          {targetProduct.value === p.id && <div aria-live="polite" class="grid gap-2">
            <span class="text-sm text-muted">{t('serviceRenewal.' + (finding.value ? 'looking' : targetStatus.value || 'looking'))}</span>
            {targets.value.map(item => {
              const plan = planRoute(item.eligible_sku_ids, p)
              return <div key={item.label} class="grid gap-2 rounded-zs-sm border border-line p-3">
                <strong>{item.label}</strong><small>{t('serviceRenewal.until', { date: new Date(item.expires_unix * 1000).toLocaleDateString(app.locale) })}</small>
                {plan ?
                  <Button variant="soft" to={plan} onClick={close}>{t('serviceRenewal.buyPlan')}</Button>
                  : <p class="text-sm text-fg">{t('serviceRenewal.noPlan')}</p>}
                <Button variant="outline" onClick={() => useTarget(item, p)}>{t('serviceRenewal.useCard')}</Button>
              </div>
            })}
          </div>}
        </div>)}
      </Modal>
    </> : null
  },
})
