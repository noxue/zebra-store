import { ref, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Order } from '@/api/types'
import { toast } from '@/composables/useToast'
import { hasDeliveredOrder, orderExportText } from '@/utils/exportOrder'
import { downloadBlob } from '@/utils/format'

export function useOrderDownloads(order: Ref<Order | null>, downloadFulfillment: (no: string) => Promise<Blob>) {
  const { t, locale } = useI18n()
  const fulfillmentDownloading = ref('')
  const exportDownloading = ref(false)

  const save = async (delivery: Order, filename: string) => {
    try {
      const content = await orderExportText(delivery, String(locale.value), {
        orderNo: t('orderDetail.exportOrderNo'),
        keys: t('orderDetail.exportKeys'),
        instructions: t('orderDetail.exportInstructions'),
      }, downloadFulfillment)
      downloadBlob(new Blob([content], { type: 'text/plain; charset=utf-8' }), filename)
    } catch {
      toast.error(t('orderDetail.exportFailed'))
    }
  }

  const handleDownloadFulfillment = async (no: string) => {
    if (!order.value || fulfillmentDownloading.value) return
    const delivery = order.value.order_no === no ? order.value : order.value.children?.find((child) => child.order_no === no)
    if (delivery?.fulfillment?.status !== 'delivered') return
    fulfillmentDownloading.value = no
    try {
      await save({ ...delivery, children: [] }, `${no}.txt`)
    } finally {
      fulfillmentDownloading.value = ''
    }
  }

  const exportOrder = async () => {
    if (!order.value || exportDownloading.value || !hasDeliveredOrder(order.value)) return
    exportDownloading.value = true
    try {
      await save(order.value, `order-${order.value.order_no}.txt`)
    } finally {
      exportDownloading.value = false
    }
  }

  return { fulfillmentDownloading, handleDownloadFulfillment, exportDownloading, exportOrder }
}
