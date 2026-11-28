import { expect, it } from 'vitest'
import { catalogTemplate } from '@/utils/catalogTemplates'

it('uses stable category assignments with parent inheritance and ordinary-product fallback', () => {
  const parent = { id: 2, slug: 'ip' }
  const child = { id: 3, parent_id: 2, slug: 'offers' }
  const categories = new Map([[2, parent], [3, child]])
  expect(catalogTemplate(child, categories)).toBe('ip')
  expect(catalogTemplate(child, categories, { 2: 'sms' })).toBe('sms')
  expect(catalogTemplate(child, categories, { 2: 'sms', 3: 'standard' })).toBe('standard')
  expect(catalogTemplate({ id: 9, slug: 'membership' }, categories)).toBe('standard')
})
