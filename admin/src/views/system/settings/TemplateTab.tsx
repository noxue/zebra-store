import { defineComponent, onMounted, ref, type PropType } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminAPI } from '@/api/admin'
import type { AdminCategory, AdminCardConverter } from '@/api/types'
import { getLocalizedText } from '@/utils/format'
import { CheckCircle2, Gem, LayoutGrid, Leaf, List, ShieldCheck, Sun } from 'lucide-vue-next'
import { Card, cn, type IconComponent } from '@/components/ui'
import type { SiteSettingsModel } from './useSiteSettings'
import ThemeSection from './ThemeSection'
import { TEMPLATE_COLORS, normalizeStorefrontTemplate } from './themePresets'
import { ToggleRow } from './SettingsUi'

interface ChoiceCard {
  value: string
  title: string
  desc: string
  icon: IconComponent
}

/** Big visual radio cards (the original's `border-2` template/layout pickers). */
const ChoiceCards = defineComponent({
  name: 'SettingsChoiceCards',
  props: {
    modelValue: { type: String, required: true },
    options: { type: Array as PropType<ChoiceCard[]>, required: true },
  },
  emits: { 'update:modelValue': (_v: string) => true },
  setup(props, { emit }) {
    return () => (
      <div role="radiogroup" class={cn('grid grid-cols-1 gap-4 sm:grid-cols-2', props.options.length > 2 && 'xl:grid-cols-3')}>
        {props.options.map((opt) => {
          const active = props.modelValue === opt.value
          const Icon = opt.icon
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={active}
              data-value={opt.value}
              onClick={() => emit('update:modelValue', opt.value)}
              class={cn(
                'relative flex flex-col items-center gap-3 rounded-zs-lg border-2 p-6 transition-all',
                active ? 'border-primary bg-primary-soft shadow-glow' : 'border-line bg-surface-strong hover:border-line-strong',
              )}
            >
              <span class={cn('flex h-16 w-16 items-center justify-center rounded-zs', active ? 'zs-gradient-bg text-on-primary' : 'bg-surface-muted text-muted')}>
                <Icon class="h-8 w-8" stroke-width={1.5} />
              </span>
              <span class="text-center">
                <span class={cn('block font-semibold', active ? 'text-primary' : 'text-fg')}>{opt.title}</span>
                <span class="mt-1 block text-xs text-muted">{opt.desc}</span>
              </span>
              {opt.value in TEMPLATE_COLORS && (
                <span class="flex gap-1" aria-hidden="true">
                  {Object.values(TEMPLATE_COLORS[opt.value as keyof typeof TEMPLATE_COLORS]).map((color) => (
                    <span key={color} class="size-3 rounded-full" style={{ backgroundColor: color }} />
                  ))}
                </span>
              )}
              {active && <CheckCircle2 class="absolute right-3 top-3 h-5 w-5 text-primary" />}
            </button>
          )
        })}
      </div>
    )
  },
})

export default defineComponent({
  name: 'SettingsTemplateTab',
  props: { model: { type: Object as PropType<SiteSettingsModel>, required: true } },
  setup(props) {
    const { t } = useI18n()
    const categories = ref<AdminCategory[]>([])
    const converters = ref<AdminCardConverter[]>([])
    onMounted(async () => {
      try { converters.value=(await adminAPI.getCardConverters()).data ?? [] } catch { /* Settings-only roles can preserve existing bindings. */ }
    })
    const failed = ref(false)
    const loadCategories = async () => {
      try {
        categories.value = (await adminAPI.getCategories()).data ?? []
        failed.value = false
      } catch {
        failed.value = true
      }
    }
    onMounted(loadCategories)
    return () => {
      const f = props.model.form
      return (
        <div class="space-y-6">
          <Card title={t('admin.settings.template.storefrontTitle')} description={t('admin.settings.template.storefrontSubtitle')}>
            <ChoiceCards
              modelValue={f.storefront_template}
              onUpdate:modelValue={(v: string) => props.model.selectTemplate(normalizeStorefrontTemplate(v))}
              options={[
                { value: 'classic', title: t('admin.settings.template.classicMode'), desc: t('admin.settings.template.classicModeDesc'), icon: Sun },
                { value: 'vault', title: t('admin.settings.template.vaultMode'), desc: t('admin.settings.template.vaultModeDesc'), icon: ShieldCheck },
                { value: 'aurora', title: t('admin.settings.template.auroraMode'), desc: t('admin.settings.template.auroraModeDesc'), icon: Leaf },
                { value: 'atelier', title: t('admin.settings.template.atelierMode'), desc: t('admin.settings.template.atelierModeDesc'), icon: LayoutGrid },
                { value: 'noir', title: t('admin.settings.template.noirMode'), desc: t('admin.settings.template.noirModeDesc'), icon: Gem },
              ]}
            />
          </Card>
          <Card title={t('admin.settings.template.layoutTitle')} description={t('admin.settings.template.layoutSubtitle')}>
            <ChoiceCards
              modelValue={f.template_mode}
              onUpdate:modelValue={(v: string) => (f.template_mode = v === 'list' ? 'list' : 'card')}
              options={[
                { value: 'card', title: t('admin.settings.template.cardMode'), desc: t('admin.settings.template.cardModeDesc'), icon: LayoutGrid },
                { value: 'list', title: t('admin.settings.template.listMode'), desc: t('admin.settings.template.listModeDesc'), icon: List },
              ]}
            />
          </Card>
          <Card title={t('admin.settings.template.categoryLists')} description={t('admin.settings.template.imageDefaults')}>
            {failed.value && <button type="button" class="text-primary" onClick={loadCategories}>{t('admin.settings.template.reloadCategories')}</button>}
            <div class="divide-y divide-line">
              {categories.value.map(category => <fieldset key={category.id} class="grid gap-2 py-3 sm:grid-cols-2 lg:grid-cols-4">
                <legend class="float-left col-span-full mb-1 font-semibold text-fg">{getLocalizedText(category.name)}</legend>
                <label class="flex flex-col gap-1 text-xs text-muted">
                  {t('admin.settings.template.listTemplate')}
                  <select class="rounded-zs-sm border border-line bg-surface-strong p-2 text-sm text-fg" value={f.category_list_templates[category.id] ?? ''}
                    onChange={(event: Event) => {
                      const value = (event.target as HTMLSelectElement).value
                      if (value) f.category_list_templates[category.id] = value
                      else delete f.category_list_templates[category.id]
                    }}>
                    {['auto', 'standard', 'ip', 'sms'].map(key => <option key={key} value={key === 'auto' ? '' : key}>{t(`admin.settings.template.list_${key}`)}</option>)}
                  </select>
                </label>
                <label class="flex flex-col gap-1 text-xs text-muted">
                  {t('admin.settings.template.arrangement')}
                  <select class="rounded-zs-sm border border-line bg-surface-strong p-2 text-sm text-fg" value={f.category_list_layouts[category.id] ?? ''}
                    onChange={(event: Event) => {
                      const value = (event.target as HTMLSelectElement).value
                      if (value) f.category_list_layouts[category.id] = value
                      else delete f.category_list_layouts[category.id]
                    }}>
                    <option value="">{t('admin.settings.template.list_auto')}</option>
                    <option value="columns">{t('admin.settings.template.columns')}</option>
                    <option value="rows">{t('admin.settings.template.rows')}</option>
                  </select>
                </label>
                <label class="flex flex-col gap-1 text-xs text-muted">
                  {t('admin.settings.template.renewalService')}
                  <select class="rounded-zs-sm border border-line bg-surface-strong p-2 text-sm text-fg" value={f.category_renewal_services[category.id]?.converter_id ?? 0} onChange={(event:Event)=>{
                    const id=Number((event.target as HTMLSelectElement).value)
                    if (id) f.category_renewal_services[category.id]={converter_id:id,portal_url:''}
                    else delete f.category_renewal_services[category.id]
                  }}>
                    <option value="0">{t('admin.settings.template.renewalOff')}</option>
                    {f.category_renewal_services[category.id] && !converters.value.some(c=>c.id===f.category_renewal_services[category.id]?.converter_id) && <option value={f.category_renewal_services[category.id]?.converter_id}>#{f.category_renewal_services[category.id]?.converter_id}</option>}
                    {converters.value.filter(c=>c.enabled).map(c=><option value={c.id}>{c.name}</option>)}
                  </select>
                </label>
                {f.category_renewal_services[category.id] && <label class="flex flex-col gap-1 text-xs text-muted">
                  {t('admin.settings.template.renewalPortal')}
                  <input class="rounded-zs-sm border border-line p-2 text-sm text-fg" type="url" placeholder="https://" value={f.category_renewal_services[category.id]?.portal_url} onInput={(event:Event)=>{f.category_renewal_services[category.id]!.portal_url=(event.target as HTMLInputElement).value.trim()}} />
                </label>}
                {f.category_renewal_services[category.id] && <label class="flex flex-col gap-1 text-xs text-muted">
                  {t('admin.settings.template.locatorLabel')}
                  <input class="rounded-zs-sm border border-line p-2 text-sm text-fg" maxlength={48} value={f.category_renewal_services[category.id]?.locator_label ?? ''}
                    onInput={(event: Event) => { f.category_renewal_services[category.id]!.locator_label = (event.target as HTMLInputElement).value.trim() }} />
                </label>}
                {(['term','purpose'] as const).map(key=><label class="flex flex-col gap-1 text-xs text-muted">
                  {t('admin.settings.template.field_'+key)}
                  <input class="rounded-zs-sm border border-line p-2 text-sm text-fg" value={f.category_catalog_fields[category.id]?.[key] ?? ''} onInput={(event:Event)=>{
                    const fields=f.category_catalog_fields[category.id] ??= {term:'',purpose:''}
                    fields[key]=(event.target as HTMLInputElement).value.trim()
                  }}/>
                </label>)}
                {(['list', 'detail'] as const).map(surface => {
                  const setting = f.category_product_images[category.id]?.[surface]
                  return <label key={surface} class="flex flex-col gap-1 text-xs text-muted">
                    {t(`admin.settings.template.image_${surface}`)}
                    <select class="rounded-zs-sm border border-line bg-surface-strong p-2 text-sm text-fg"
                      value={setting === undefined ? 'auto' : setting ? 'show' : 'hide'}
                      onChange={(event: Event) => {
                        const value = (event.target as HTMLSelectElement).value
                        const images = f.category_product_images[category.id] ??= {}
                        if (value === 'auto') delete images[surface]
                        else images[surface] = value === 'show'
                      }}>
                      {['auto', 'show', 'hide'].map(key => <option key={key} value={key}>{t(`admin.settings.template.image_${key}`)}</option>)}
                    </select>
                  </label>
                })}
              </fieldset>)}
            </div>
          </Card>
          <Card title={t('admin.settings.template.visibilityTitle')} description={t('admin.settings.template.visibilitySubtitle')}>
            <div class="grid gap-3 md:grid-cols-3">
              <ToggleRow v-model={f.theme.show_home_hero} label={t('admin.settings.template.showHomeHero')} />
              <ToggleRow v-model={f.theme.show_footer_quick_links} label={t('admin.settings.template.showFooterQuickLinks')} />
              <ToggleRow v-model={f.theme.show_repository_link} label={t('admin.settings.template.showRepositoryLink')} />
            </div>
          </Card>
          <ThemeSection theme={f.theme} template={f.storefront_template} onResetColors={props.model.resetThemeColors} />
        </div>
      )
    }
  },
})
