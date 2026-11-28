import type { CatalogFacetKey } from '@/api/types'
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
  for (const item of [category, parent]) {
    if (!item) continue
    const choice = overrides?.[item.id]
    if (choice === 'ip' || choice === 'sms' || choice === 'standard') return choice
  }
  for (const slug of [category?.slug, parent?.slug]) {
    if (slug === 'sms' || slug === 'ip') return slug
  }
  return 'standard'
}
