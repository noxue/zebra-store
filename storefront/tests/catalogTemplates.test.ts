import { expect, it } from 'vitest'
import { catalogLayout, catalogTemplate, productImageVisible } from '@/utils/catalogTemplates'

it('uses stable category assignments with parent inheritance and ordinary-product fallback', () => {
  const parent = { id: 2, slug: 'ip' }
  const child = { id: 3, parent_id: 2, slug: 'offers' }
  const categories = new Map([[2, parent], [3, child]])
  expect(catalogTemplate(child, categories)).toBe('ip')
  expect(catalogTemplate(child, categories, { 2: 'sms' })).toBe('sms')
  expect(catalogTemplate(child, categories, { 2: 'sms', 3: 'standard' })).toBe('standard')
  expect(catalogTemplate({ id: 9, slug: 'membership' }, categories)).toBe('standard')
})

it('keeps automatic IP listings and purchase views image-free and preserves the ordinary and SMS layouts', () => {
  const categories = new Map([[2, { id: 2, slug: 'ip' }], [8, { id: 8, slug: 'sms' }]])
  const ip = { category_id: 2, images: ['ip.png'] }
  expect(productImageVisible(ip, 'list', categories)).toBe(false)
  expect(productImageVisible(ip, 'detail', categories)).toBe(false)
  expect(productImageVisible({ category_id: 8 }, 'list', categories)).toBe(false)
  expect(productImageVisible({ category_id: 8 }, 'detail', categories)).toBe(true)
  expect(productImageVisible({ category_id: 3 }, 'list', categories)).toBe(true)
  expect(productImageVisible({ category_id: 3 }, 'detail', categories)).toBe(true)
})

it('inherits each surface separately, supports a child override, and omits empty uploads', () => {
  const categories = new Map([[2, { id: 2, slug: 'ip' }], [3, { id: 3, slug: 'us', parent_id: 2 }]])
  const product = { category_id: 3, images: ['/uploads/us.jpg'] }
  const config = { category_product_images: { 2: { list: true, detail: true }, 3: { detail: false } } }
  expect(productImageVisible(product, 'list', categories, config)).toBe(true)
  expect(productImageVisible(product, 'detail', categories, config)).toBe(false)
  expect(productImageVisible({ ...product, images: [] }, 'list', categories, config)).toBe(false)
  expect(productImageVisible(product, 'list', categories, { category_list_templates: { 3: 'ip' } })).toBe(false)
})

it('applies layout per group and inherits parent choices independently from the template', () => {
  const ip = { id: 1, slug: 'ip' }, city = { id: 2, parent_id: 1 }, sms = { id: 3, slug: 'sms' }
  const categories = new Map([[1, ip], [3, sms]])
  expect(catalogLayout(city, categories)).toBe('columns')
  expect(catalogLayout(sms, categories)).toBe('columns')
  expect(catalogLayout({ id: 4, slug: 'gpt' }, categories)).toBe('default')
  expect(catalogLayout(city, categories, { category_list_layouts: { 1: 'rows' } })).toBe('rows')
  expect(catalogLayout(city, categories, { category_list_layouts: { 1: 'rows', 2: 'columns' } })).toBe('columns')
})
