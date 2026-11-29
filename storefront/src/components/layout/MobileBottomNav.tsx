import { computed, defineComponent, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Home, LayoutGrid, ListTree, User } from 'lucide-vue-next'
import { useAppStore } from '@/stores/app'
import { useUserAuthStore } from '@/stores/userAuth'
import { cn } from '@/components/ui'
import { MobileCategorySheet } from './MobileCategorySheet'

export const MobileBottomNav = defineComponent({
  name: 'MobileBottomNav',
  setup() {
    const { t } = useI18n()
    const route = useRoute()
    const appStore = useAppStore()
    const auth = useUserAuthStore()
    const open = ref(false)
    watch(() => route.fullPath, () => { open.value = false })

    const items = computed(() => [
      { key: 'home', to: '/', icon: Home, active: route.name === 'home' },
      ...(!appStore.isListMode ? [{ key: 'products', to: '/products', icon: LayoutGrid, active: route.path.startsWith('/products') }] : []),
      { key: 'categories', to: null, icon: ListTree, active: route.name === 'category-products' },
      { key: 'me', to: auth.isAuthenticated ? '/me' : '/auth/login', icon: User, active: route.path.startsWith('/me') || route.path.startsWith('/auth') },
    ])

    return () => (
      <>
        <nav class="fixed inset-x-0 bottom-0 z-40 px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:hidden">
          <div class="zs-glass mx-auto flex h-14 max-w-md items-center justify-around rounded-full shadow-zs-lg">
            {items.value.map(({ key, to, icon: Icon, active }) => {
              const selected = open.value ? key === 'categories' : active
              const classes = cn('flex min-h-11 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-bold transition', selected ? 'text-primary-text' : 'text-muted')
              const content = <>
                <span class={cn('flex h-7 w-10 items-center justify-center rounded-full transition', selected && 'bg-primary-soft')}>
                  <Icon aria-hidden="true" class="size-[18px]" />
                </span>
                {t(`bottomNav.${key}`)}
              </>
              return to ? <RouterLink key={key} to={to} class={classes}>{content}</RouterLink> : (
                <button key={key} type="button" class={classes} aria-haspopup="dialog" aria-expanded={open.value}
                  onClick={(event) => { (event.currentTarget as HTMLButtonElement).focus({ preventScroll: true }); open.value = true }}>
                  {content}
                </button>
              )
            })}
          </div>
        </nav>
        {open.value && <MobileCategorySheet onClose={() => { open.value = false }} />}
      </>
    )
  },
})
