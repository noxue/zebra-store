import { computed, onBeforeUnmount, ref } from 'vue'
import { categoryAPI } from '@/api/catalog'
import type { Category } from '@/api/types'
import { buildCategoryGroups } from '@/utils/category'
import { CatalogResponseError } from '@/utils/catalogReadError'

export function usePublicCategories() {
  const categories = ref<Category[]>([])
  const categoryGroups = computed(() => buildCategoryGroups(categories.value))
  const loadingCategories = ref(false)
  const categoryError = ref(false)
  let version = 0

  const loadCategories = async () => {
    const request = ++version
    loadingCategories.value = true
    categoryError.value = false
    try {
      const res = await categoryAPI.list()
      if (!Array.isArray(res.data)) throw new CatalogResponseError()
      if (request === version) categories.value = res.data
    } catch {
      if (request === version) categoryError.value = true
    } finally {
      if (request === version) loadingCategories.value = false
    }
  }
  onBeforeUnmount(() => { version++ })
  return { categories, categoryGroups, loadingCategories, categoryError, loadCategories }
}
