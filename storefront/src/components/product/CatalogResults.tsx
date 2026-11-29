import { useAppStore } from '@/stores/app'
import { computed, defineComponent, type PropType } from 'vue'
import { RouterLink } from 'vue-router'
import { useI18n } from 'vue-i18n'
import type { Category, Product } from '@/api/types'
import type { CatalogLayout, CatalogTemplate } from '@/utils/catalogTemplates'
import { activeSkus, hasPromotionPrice, isProductSoldOut, productDisplayPrice } from '@/utils/productPricing'
import { amountToCents, centsToAmount } from '@/utils/money'
import { useLocalized } from '@/composables/useLocalized'
import { useProductLabels } from '@/composables/useProductLabels'
import { SmartImage } from '@/components/ui'
import { ProductGrid } from './ProductGrid'
import { ProductListItem } from './ProductListItem'
import './catalogResults.css'

/** Keep server ranking, paging and mixed-category search results in their original order. */
export const CatalogResults = defineComponent({
  props: {
    products: { type: Array as PropType<Product[]>, required: true },
    showImage: { type: Function as PropType<(product: Product) => boolean>, required: true },
    layoutFor: { type: Function as PropType<(product: Product) => CatalogLayout>, required: true },
    templateFor: { type: Function as PropType<(id: number | null, fallback?: Category | null) => CatalogTemplate>, required: true },
    rows: Boolean,
    narrow: Boolean,
  },
  emits: { open: (_slug: string) => true, quickBuy: (_product: Product) => true },
  setup(props, { emit }) {
    const { t } = useI18n()
    const app=useAppStore()
    const { getLocalizedText, formatPrice } = useLocalized()
    const { getStockStatusLabel } = useProductLabels()
    const groups = computed(() => {
      const runs: { type: CatalogTemplate; layout: CatalogLayout; items: Product[] }[] = []
      for (const product of props.products) {
        const type = props.templateFor(product.category_id ?? product.category?.id ?? null, product.category)
        const layout = props.layoutFor(product)
        const last = runs.at(-1)
        if (last?.type === type && last.layout === layout) last.items.push(product)
        else runs.push({ type, layout, items: [product] })
      }
      return runs
    })
    const specs = (product: Product, key: string) => [...new Set(activeSkus(product)
      .map(sku => sku.spec_values?.[key])
      .map(value => typeof value === 'string' ? value : value && typeof value === 'object' ? getLocalizedText(value as Record<string, unknown>) : '')
      .filter(Boolean))].join(' / ')
    const detail = (p: Product) => ({ name: 'product-detail', params: { slug: p.slug } })
    return () => groups.value.map(({ type, layout, items }) => {
      const key = items[0]!.id
      if (type === 'standard') return (layout === 'rows' || (layout === 'default' && props.rows))
        ? <div key={key} class="space-y-2">{items.map((p, index) => <ProductListItem showImage={props.showImage(p)} key={p.id} product={p} index={index} onClick={slug => emit('open', slug)} onQuickBuy={p => emit('quickBuy', p)} />)}</div>
        : <ProductGrid showImage={props.showImage} key={key} products={items} cols={props.narrow ? 'narrow' : undefined} onOpen={slug => emit('open', slug)} onQuickBuy={p => emit('quickBuy', p)} />
      return <div key={key} class={['zs-catalog', 'zs-catalog-' + type, { 'zs-catalog-columns': layout === 'columns' }]} data-list-template={type} data-list-layout={layout}>
        <div class="zs-catalog-head" aria-hidden="true">
          <span>{t('catalogBrowse.' + (type === 'ip' ? 'locationLine' : 'smsProject'))}</span>
          <span>{t('catalogBrowse.term')}</span>{type === 'ip' && <span>{t('catalogBrowse.purpose')}</span>}
          <span>{t('catalogBrowse.availability')}</span><span>{t('catalogBrowse.price')}</span><span />
        </div>
        {items.map(p => {
          const available = activeSkus(p).filter(sku => !isProductSoldOut(sku))
          const amounts = available.map(sku => amountToCents(hasPromotionPrice(sku) ? sku.promotion_price_amount : sku.price_amount))
            .filter((amount): amount is number => amount !== null)
          const price = amounts.length ? centsToAmount(Math.min(...amounts)) : productDisplayPrice(p).price
          const title = getLocalizedText(p.title)
          const fields=app.config?.category_catalog_fields?.[p.category_id ?? p.category?.id ?? 0]
          const keys=[...new Set(activeSkus(p).flatMap(sku=>Object.keys(sku.spec_values ?? {})))]
          const term=fields?.term ? specs(p,fields.term) : keys.filter(key=>key!==fields?.purpose).map(key=>specs(p,key)).filter(Boolean).join(' · ')
          const purpose=fields?.purpose ? specs(p,fields.purpose) : ''
          const soldOut = isProductSoldOut(p)
          return <div key={p.id} class="zs-catalog-row">
            <RouterLink class="zs-catalog-name flex min-w-0 items-center gap-2 text-fg hover:text-primary-text hover:underline" to={detail(p)} aria-label={title}>
              {props.showImage(p) && <span class="size-9 shrink-0 overflow-hidden rounded-zs-sm"><SmartImage src={p.images?.[0]} alt="" /></span>}
              <span>{title}</span>
            </RouterLink>
            <span class="zs-catalog-term text-muted">{term || '—'}</span>
            {type === 'ip' && <span class="zs-catalog-purpose text-muted">{purpose || '—'}</span>}
            <span class={['zs-catalog-stock', soldOut ? 'text-muted' : 'text-success-text']}>{soldOut ? t('products.stockStatus.outOfStock') : getStockStatusLabel(p)}</span>
            <span class="zs-catalog-price zs-num text-fg">{formatPrice(price)}{new Set(amounts).size > 1 && <small> {t('catalogBrowse.from')}</small>}</span>
            <button type="button" class="zs-catalog-buy rounded-zs-sm bg-primary-soft text-primary-text disabled:opacity-50"
              aria-label={t('catalogBrowse.choosePlan') + ' · ' + getLocalizedText(p.title)} disabled={soldOut} onClick={() => emit('quickBuy', p)}>{t('catalogBrowse.choosePlan')}</button>
          </div>
        })}
      </div>
    })
  },
})
