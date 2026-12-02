/** Stock photo for each product type, used when a listing has no photo of its own. */
export const PRODUCT_IMAGES: Record<string, string> = {
  "Beras & Gabah": "/assets/Images/Gambar Padi Beras Desa Jarak.jpg",
  "Jagung Pipil": "/assets/Images/Gambar Jagung Desa Jarak.jpg",
  "Cabai & Sayur Dataran Rendah": "/assets/form-kemitraan/sayuran.jpg",
};

/**
 * The stock photo for a product type, or "" when there is none, so the card
 * shows "Belum ada foto" instead of a photo of a different product.
 */
export function productImage(productType: string | null | undefined): string {
  return PRODUCT_IMAGES[String(productType || "").trim()] || "";
}
