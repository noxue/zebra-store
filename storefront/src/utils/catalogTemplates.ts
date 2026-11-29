import type { CatalogFacetKey, Product, SiteConfig } from '@/api/types'
import type { PublicCategory } from './category'

export type CatalogTemplate = 'standard' | 'ip' | 'sms'
export const templateDimensions: Record<CatalogTemplate, CatalogFacetKey[]> = {
  standard: [],
  ip: ['ip_type', 'line', 'country', 'city'],
  sms: ['project', 'country'],
}

/** Explicit assignments use persistent category IDs. Children inherit the parent choice. */
export function catalogTemplate(category: PublicCategory | undefined, categories: Map<number, PublicCategory>, overrides?: Record<string, string>): CatalogTemplate {
  const parent = category?.parent_id ? categories.get(category.parent_id) : undefined
  for (const id of [category?.id, category?.parent_id]) {
    if (!id) continue
    const choice = overrides?.[id]
    if (choice === 'ip' || choice === 'sms' || choice === 'standard') return choice
  }
  for (const slug of [category?.slug, parent?.slug]) {
    if (slug === 'sms' || slug === 'ip') return slug
  }
  return 'standard'
}

export type CatalogLayout = 'default' | 'rows' | 'columns'

export function catalogLayout(category: PublicCategory | undefined, categories: Map<number, PublicCategory>, config?: SiteConfig | null): CatalogLayout {
  for (const id of [category?.id, category?.parent_id]) {
    const layout = id && config?.category_list_layouts?.[id]
    if (layout === 'rows' || layout === 'columns') return layout
  }
  return catalogTemplate(category, categories, config?.category_list_templates) === 'standard' ? 'default' : 'columns'
}

/** Image settings inherit independently for the catalog and purchase views. */
export function productImageVisible(
  product: Pick<Product, 'category' | 'category_id' | 'images'> | null,
  surface: 'list' | 'detail',
  categories: Map<number, PublicCategory>,
  config?: SiteConfig | null,
): boolean {
  if (!product) return false
  const id = product.category_id ?? product.category?.id
  const category = categories.get(id ?? 0) ?? product.category ?? (id ? { id } : undefined)
  for (const key of [id, category?.parent_id]) {
    if (!key) continue
    const choice = config?.category_product_images?.[key]?.[surface]
    if (typeof choice === 'boolean') return choice && !!product.images?.[0]
  }
  const template = catalogTemplate(category, categories, config?.category_list_templates)
  return template === 'standard' || (template === 'sms' && surface === 'detail')
}
