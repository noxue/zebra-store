import { defineComponent, onBeforeUnmount, onMounted, ref, useId } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Check, ChevronRight, X } from 'lucide-vue-next'
import { Button, cn } from '@/components/ui'
import { useLocalized } from '@/composables/useLocalized'
import { usePublicCategories } from '@/composables/usePublicCategories'
import type { PublicCategory } from '@/utils/category'

export const MobileCategorySheet = defineComponent({
  name: 'MobileCategorySheet',
  emits: { close: () => true },
  setup(_, { emit }) {
    const { t } = useI18n()
    const route = useRoute()
    const { getLocalizedText } = useLocalized()
    const { categoryGroups, loadingCategories, categoryError, loadCategories } = usePublicCategories()
    const titleId = useId()
    const dialog = ref<HTMLDialogElement | null>(null)
    const desktop = window.matchMedia('(min-width: 64rem)')
    const close = () => emit('close')
    const closeOnDesktop = () => { if (desktop.matches) close() }

    onMounted(() => {
      if (desktop.matches) { close(); return }
      dialog.value?.showModal()
      desktop.addEventListener('change', closeOnDesktop)
      void loadCategories()
    })
    onBeforeUnmount(() => {
      desktop.removeEventListener('change', closeOnDesktop)
      dialog.value?.close()
    })

    const link = (category?: PublicCategory, child = false) => {
      const to = category ? { name: 'category-products', params: { slug: category.slug } } : { name: 'products' }
      const active = route.name === to.name && (!category || route.params.slug === category.slug)
      const label = category ? getLocalizedText(category.name as Record<string, string>) || category.slug : t('products.allCategories')
      return (
        <RouterLink to={to} aria-current={active ? 'page' : undefined} onClick={close}
          class={cn('flex min-h-12 items-center justify-between gap-3 rounded-zs-sm px-3 py-2 text-sm hover:bg-primary-soft',
            child && 'ml-4', active ? 'bg-primary-soft font-bold text-primary-text' : 'text-fg')}>
          <span class={cn('min-w-0 break-words', !child && 'font-bold')}>{label}</span>
          {active ? <Check aria-hidden="true" class="size-4 shrink-0" /> : <ChevronRight aria-hidden="true" class="size-4 shrink-0 text-muted" />}
        </RouterLink>
      )
    }

    return () => (
      <dialog ref={dialog} aria-labelledby={titleId}
        class="zs-category-sheet fixed inset-x-0 top-auto bottom-0 mx-auto mb-0 w-full max-w-lg rounded-t-zs-lg border border-line bg-surface-solid p-0 text-fg shadow-zs-lg"
        onCancel={(event: Event) => { event.preventDefault(); close() }}
        onClick={(event: MouseEvent) => { if (event.target === event.currentTarget) close() }}>
        <div class="flex max-h-[80dvh] flex-col">
          <header class="flex shrink-0 items-center justify-between border-b border-line px-4 py-2">
            <h2 id={titleId} class="zs-title text-lg">{t('bottomNav.categories')}</h2>
            <button type="button" autofocus aria-label={t('announcement.close')} onClick={close}
              class="flex size-11 items-center justify-center rounded-full text-muted hover:bg-primary-soft">
              <X aria-hidden="true" class="size-5" />
            </button>
          </header>
          <div class="overflow-y-auto overscroll-contain px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {link()}
            {loadingCategories.value && <p role="status" class="px-3 py-2 text-sm text-muted">{t('common.loading')}</p>}
            {categoryError.value && <div role="alert" class="flex items-center justify-between gap-2 px-3 py-2 text-sm">
              {t('catalogBrowse.categoriesFailed')}
              <Button size="sm" variant="secondary" onClick={() => void loadCategories()}>{t('catalogBrowse.retry')}</Button>
            </div>}
            {categoryGroups.value.map(group => <div key={group.id} class="border-t border-line">
              {link(group)}
              {group.children.map(child => <div key={child.id}>{link(child, true)}</div>)}
            </div>)}
          </div>
        </div>
      </dialog>
    )
  },
})
