import { reactive, ref, shallowRef } from 'vue'
import { adminAPI } from '@/api/admin'
import { useAppStore } from '@/stores/app'
import { applySiteIcon } from '@/utils/favicon'
import { notifyError, notifySuccess } from '@/utils/notify'
import { notifyFailure, tr } from './common'
import {
  ABOUT_SERVICES_MAX,
  FOOTER_LINKS_MAX,
  SITE_SCRIPTS_MAX,
  asRecord,
  asString,
  buildThemePayload,
  clampNumber,
  createFooterLinkItem,
  createLocalizedField,
  createSiteScriptItem,
  createThemeForm,
  invalidThemeColors,
  isLocalizedFieldNotEmpty,
  joinAllowedEmailDomains,
  normalizeCurrency,
  normalizeFooterLinks,
  normalizeLocalizedField,
  normalizeSiteScripts,
  normalizeTheme,
  splitAllowedEmailDomains,
  type FooterLinkItem,
  type LocalizedField,
  type SiteScriptItem,
} from './settingsUtils'
import { applyTemplatePreset, isClassicPalette, normalizeStorefrontTemplate, TEMPLATE_COLORS, type StorefrontTemplate } from './themePresets'

/**
 * site_config + registration_config + order_config — shared by the basic / template / about / legal tabs
 * (the original saves all three whenever one of those tabs is active).
 */
export function useSiteSettings() {
  const submitting = ref(false)
  /** Last loaded raw site_config: every key we don't edit is written back untouched. */
  const rawSiteConfig = shallowRef<Record<string, unknown>>({})

  const registration = reactive({
    registration_enabled: true,
    email_verification_enabled: true,
    email_domain_allowlist_enabled: false,
    allowed_email_domains_text: '',
  })
  const order = reactive({ payment_expire_minutes: 15 as number | '', max_refund_days: 30 as number | '', reserve_stock_on_payment: false })

  const form = reactive({
    brand: {
      site_name: '',
      site_url: '',
      // site_icon 是浏览器 favicon；site_logo 是前台页面 Logo，二者必须独立保存和清除。
      site_icon: '',
      site_logo: '',
      site_logo_dark: '',
      site_description: createLocalizedField(),
    },
    currency: 'CNY',
    contact: { telegram: '', whatsapp: '', wechat_id: '', wechat_qr_code: '', telegram_qr_code: '', qq_number: '', qq_group: '', wechat_group_qr_code: '' },
    seo: { title: createLocalizedField(), keywords: createLocalizedField(), description: createLocalizedField() },
    about: {
      hero: { title: createLocalizedField(), subtitle: createLocalizedField() },
      introduction: createLocalizedField(),
      services: { title: createLocalizedField(), items: [] as LocalizedField[] },
      contact: { title: createLocalizedField(), text: createLocalizedField() },
    },
    legal: { terms: createLocalizedField(), privacy: createLocalizedField() },
    scripts: [] as SiteScriptItem[],
    footer_links: [] as FooterLinkItem[],
    storefront_template: 'classic' as StorefrontTemplate,
    category_product_images: {} as Record<string, Partial<Record<'list' | 'detail', boolean>>>,
    category_renewal_services: {} as Record<string,{converter_id:number;portal_url:string;locator_label?:string}>,
    category_catalog_fields: {} as Record<string,{term:string;purpose:string}>,
    category_list_layouts: {} as Record<string, string>,
    category_list_templates: {} as Record<string, string>,
    template_mode: 'card' as 'card' | 'list',
    theme: createThemeForm(),
  })

  const loadSite = (raw: unknown) => {
    const data = asRecord(raw)
    rawSiteConfig.value = data
    const brand = asRecord(data.brand)
    form.brand.site_name = asString(brand.site_name)
    form.brand.site_url = asString(brand.site_url)
    form.brand.site_icon = asString(brand.site_icon)
    form.brand.site_logo = asString(brand.site_logo)
    form.brand.site_logo_dark = asString(brand.site_logo_dark)
    form.brand.site_description = normalizeLocalizedField(brand.site_description)
    form.currency = normalizeCurrency(data.currency)
    const contact = asRecord(data.contact)
    form.contact.telegram = asString(contact.telegram)
    form.contact.whatsapp = asString(contact.whatsapp)
    form.contact.wechat_id = asString(contact.wechat_id)
    form.contact.wechat_qr_code = asString(contact.wechat_qr_code)
    form.contact.telegram_qr_code = asString(contact.telegram_qr_code)
    form.contact.qq_number = asString(contact.qq_number)
    form.contact.qq_group = asString(contact.qq_group)
    form.contact.wechat_group_qr_code = asString(contact.wechat_group_qr_code)
    const seo = asRecord(data.seo)
    form.seo.title = normalizeLocalizedField(seo.title)
    form.seo.keywords = normalizeLocalizedField(seo.keywords)
    form.seo.description = normalizeLocalizedField(seo.description)
    const about = asRecord(data.about)
    const hero = asRecord(about.hero)
    form.about.hero.title = normalizeLocalizedField(hero.title)
    form.about.hero.subtitle = normalizeLocalizedField(hero.subtitle)
    form.about.introduction = normalizeLocalizedField(about.introduction)
    const services = asRecord(about.services)
    form.about.services.title = normalizeLocalizedField(services.title)
    form.about.services.items = Array.isArray(services.items)
      ? services.items.map(normalizeLocalizedField).filter(isLocalizedFieldNotEmpty).slice(0, ABOUT_SERVICES_MAX)
      : []
    const aboutContact = asRecord(about.contact)
    form.about.contact.title = normalizeLocalizedField(aboutContact.title)
    form.about.contact.text = normalizeLocalizedField(aboutContact.text)
    const legal = asRecord(data.legal)
    form.legal.terms = normalizeLocalizedField(legal.terms)
    form.legal.privacy = normalizeLocalizedField(legal.privacy)
    form.scripts = normalizeSiteScripts(data.scripts)
    form.footer_links = normalizeFooterLinks(data.footer_links)
    form.template_mode = String(data.template_mode || 'card').trim() === 'list' ? 'list' : 'card'
    form.storefront_template = normalizeStorefrontTemplate(data.storefront_template)
    form.category_renewal_services = Object.fromEntries(Object.entries(asRecord(data.category_renewal_services)).map(([id,raw]) => {
      const service=asRecord(raw)
      return [id,{converter_id:Number(service.converter_id)||0,portal_url:String(service.portal_url ?? ''), ...(service.locator_label ? { locator_label: String(service.locator_label) } : {})}]
    }))
    form.category_catalog_fields = Object.fromEntries(Object.entries(asRecord(data.category_catalog_fields)).map(([id,raw]) => {
      const fields=asRecord(raw)
      return [id,{term:String(fields.term ?? ''),purpose:String(fields.purpose ?? '')}]
    }))
    form.category_list_layouts = Object.fromEntries(Object.entries(asRecord(data.category_list_layouts))
      .filter((entry): entry is [string, string] => entry[1] === 'rows' || entry[1] === 'columns'))
    form.category_list_templates = Object.fromEntries(Object.entries(asRecord(data.category_list_templates))
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
    form.category_product_images = {}
    for (const [id, value] of Object.entries(asRecord(data.category_product_images))) {
      const images = asRecord(value)
      for (const surface of ['list', 'detail'] as const) {
        if (typeof images[surface] === 'boolean') {
          (form.category_product_images[id] ??= {})[surface] = images[surface]
        }
      }
    }
    form.theme = normalizeTheme(data.theme)
    // Existing vault installations saved classic colours while the storefront ignored the template.
    if (form.storefront_template !== 'classic' && form.theme.default_mode === 'system' && form.theme.effects.sakura && isClassicPalette(form.theme)) {
      applyTemplatePreset(form.theme, form.storefront_template)
    }
  }

  const loadOrder = (raw: unknown) => {
    const data = asRecord(raw)
    order.max_refund_days = clampNumber(data.max_refund_days, 0, 3650, 30)
    order.payment_expire_minutes = clampNumber(data.payment_expire_minutes, 1, 10080, 15)
    order.reserve_stock_on_payment = data.reserve_stock_on_payment === true
  }

  const loadRegistration = (raw: unknown) => {
    const data = asRecord(raw)
    registration.registration_enabled = data.registration_enabled !== false
    registration.email_verification_enabled = data.email_verification_enabled !== false
    registration.email_domain_allowlist_enabled = data.email_domain_allowlist_enabled === true
    registration.allowed_email_domains_text = joinAllowedEmailDomains(data.allowed_email_domains)
  }

  // ---- list helpers ----
  const addAboutServiceItem = () => {
    if (form.about.services.items.length >= ABOUT_SERVICES_MAX) {
      notifyError(tr('admin.settings.about.maxServicesHint'))
      return
    }
    form.about.services.items.push(createLocalizedField())
  }
  const removeAboutServiceItem = (i: number) => form.about.services.items.splice(i, 1)
  const addSiteScriptItem = () => {
    if (form.scripts.length >= SITE_SCRIPTS_MAX) {
      notifyError(tr('admin.settings.scripts.maxScriptsHint', { max: SITE_SCRIPTS_MAX }))
      return
    }
    form.scripts.push(createSiteScriptItem())
  }
  const removeSiteScriptItem = (i: number) => form.scripts.splice(i, 1)
  const addFooterLinkItem = () => {
    if (form.footer_links.length >= FOOTER_LINKS_MAX) {
      notifyError(tr('admin.settings.footerLinks.maxHint', { max: FOOTER_LINKS_MAX }))
      return
    }
    form.footer_links.push(createFooterLinkItem())
  }
  const removeFooterLinkItem = (i: number) => form.footer_links.splice(i, 1)
  const resetThemeColors = () => Object.assign(form.theme, TEMPLATE_COLORS[form.storefront_template], {
    background_color: '', surface_color: '', text_color: '',
  })
  const selectTemplate = (template: StorefrontTemplate) => {
    form.storefront_template = template
    applyTemplatePreset(form.theme, template)
  }

  // ---- save ----
  const saveRegistration = () =>
    adminAPI.updateSettings({
      key: 'registration_config',
      value: {
        registration_enabled: registration.registration_enabled,
        email_verification_enabled: registration.email_verification_enabled,
        email_domain_allowlist_enabled: registration.email_domain_allowlist_enabled,
        allowed_email_domains: splitAllowedEmailDomains(registration.allowed_email_domains_text),
      },
    })

  const saveOrder = () => {
    const maxRefundDays = clampNumber(order.max_refund_days, 0, 3650, 30)
    const paymentExpire = clampNumber(order.payment_expire_minutes, 1, 10080, 15)
    order.max_refund_days = maxRefundDays
    order.payment_expire_minutes = paymentExpire
    return adminAPI.updateSettings({
      key: 'order_config',
      value: { payment_expire_minutes: paymentExpire, max_refund_days: maxRefundDays, reserve_stock_on_payment: order.reserve_stock_on_payment },
    })
  }

  const buildSitePayload = (): Record<string, unknown> => {
    const raw = rawSiteConfig.value
    return {
      ...raw,
      brand: { ...asRecord(raw.brand), ...form.brand },
      currency: normalizeCurrency(form.currency),
      contact: { ...asRecord(raw.contact), ...form.contact },
      seo: form.seo,
      about: form.about,
      legal: form.legal,
      scripts: form.scripts,
      footer_links: form.footer_links,
      storefront_template: form.storefront_template,
      template_mode: form.template_mode,
      category_renewal_services: Object.fromEntries(Object.entries(form.category_renewal_services).map(([id, service])=>[id,{...service}])),
      category_catalog_fields: Object.fromEntries(Object.entries(form.category_catalog_fields).filter(([,fields])=>fields.term||fields.purpose)),
      category_list_layouts: { ...form.category_list_layouts },
      category_list_templates: { ...form.category_list_templates },
      category_product_images: Object.fromEntries(Object.entries(form.category_product_images)
        .filter(([, images]) => Object.keys(images).length > 0)),
      theme: buildThemePayload(form.theme, raw.theme),
    }
  }

  const saveSite = async () => {
    const value = buildSitePayload()
    await adminAPI.updateSettings({ key: 'site_config', value })
    rawSiteConfig.value = value
    applySiteIcon(form.brand.site_icon)
    await useAppStore().loadConfig(true)
  }

  const save = async () => {
    if (invalidThemeColors(form.theme).length > 0) {
      notifyError(tr('admin.systemSettings.invalidColor'))
      return
    }
    submitting.value = true
    try {
      await saveRegistration()
      await saveOrder()
      await saveSite()
      notifySuccess(tr('admin.settings.alerts.saveSuccess'))
    } catch (err) {
      notifyFailure(err)
    } finally {
      submitting.value = false
    }
  }

  return {
    submitting,
    registration,
    order,
    form,
    loadSite,
    loadOrder,
    loadRegistration,
    addAboutServiceItem,
    removeAboutServiceItem,
    addSiteScriptItem,
    removeSiteScriptItem,
    addFooterLinkItem,
    removeFooterLinkItem,
    resetThemeColors,
    selectTemplate,
    buildSitePayload,
    save,
  }
}

export type SiteSettingsModel = ReturnType<typeof useSiteSettings>
