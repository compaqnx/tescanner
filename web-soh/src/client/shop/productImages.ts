import type { ProductImageKey } from '../../shared/shop';
import bleAdapterImg from '../../assets/images/product_ble_adapter_1797184858819.jpg';
import teslaHarnessImg from '../../assets/images/product_tesla_harness_1797184859593.jpg';
import usbProImg from '../../assets/images/product_usb_pro_1797184856222.jpg';
import workshopKitImg from '../../assets/images/product_workshop_kit_1797184859545.jpg';

export const PRODUCT_IMAGES: Record<ProductImageKey, string> = {
  'ble-adapter': bleAdapterImg,
  'usb-pro': usbProImg,
  'tesla-harness': teslaHarnessImg,
  'workshop-kit': workshopKitImg,
};

export function resolveProductImage(product: { imageDataUrl: string | null; imageKey: ProductImageKey | null }): string | null {
  if (product.imageDataUrl) return product.imageDataUrl;
  if (product.imageKey && product.imageKey in PRODUCT_IMAGES) return PRODUCT_IMAGES[product.imageKey];
  return null;
}
