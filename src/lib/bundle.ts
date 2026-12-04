import type { BundleComponent, Product, SaleItem } from '../db/types'
import { r2 } from './format'

/* =========================================================
   สินค้าแบบชุด — ขาย 1 ชุด ตัดสต็อกของสินค้าหลายตัว

   เช่น "ชุดมิกเซอร์" = โซดา 4 + โค้ก 2 + น้ำแข็ง 1
   ขายชุดเดียว → โซดาหาย 4 โค้กหาย 2 น้ำแข็งหาย 1

   ต่างจาก "โปรชุด" (หน่วยขายเพิ่มเติม) ที่ตัดสต็อกของ **ตัวเดียวกัน** หลายชิ้น
   ชุดในไฟล์นี้ตัดสต็อกของ **คนละสินค้า**

   จุดที่ต้องระวังที่สุด: การขยับสต็อกเกิดขึ้น 3 ที่ (ขาย · ยกเลิกบิล · คืนสินค้า)
   ถ้าแต่ละที่คิดเองว่าต้องตัดอะไรบ้าง จะมีที่ใดที่หนึ่งลืมนับส่วนประกอบ
   แล้วของจะหาย/เกินแบบไล่ไม่เจอ — ทุกที่จึงต้องเรียก stockTargetsOf() ตัวเดียวกัน
   ========================================================= */

/** สินค้าตัวนี้เป็นชุดไหม */
export const isBundle = (p: Pick<Product, 'bundleItems'>): boolean =>
  (p.bundleItems?.length ?? 0) > 0

export interface StockTarget {
  productId: number
  /** จำนวนหน่วยฐานที่ต้องขยับ — **เป็นบวกเสมอ** ผู้เรียกเป็นคนใส่เครื่องหมาย */
  baseQty: number
}

/**
 * สินค้าที่ต้องขยับสต็อกจากบรรทัดขายนี้ และจำนวนหน่วยฐาน
 *
 * - บรรทัดธรรมดา → ตัวมันเอง (จำนวน × ตัวคูณหน่วย)
 * - บรรทัดที่เป็นชุด → ส่วนประกอบทุกตัว (จำนวน × ตัวคูณหน่วย × จำนวนต่อชุด)
 * - รายการกำหนดเอง (productId 0) → ไม่ขยับอะไร
 *
 * `qtyOverride` ใช้ตอนคืนสินค้าบางส่วน (คืน 1 ชุดจากที่ขายไป 3)
 */
export function stockTargetsOf(
  item: Pick<SaleItem, 'productId' | 'qty' | 'unitFactor' | 'bundleItems'>,
  qtyOverride?: number,
): StockTarget[] {
  const qty = qtyOverride ?? item.qty
  if (!Number.isFinite(qty) || qty === 0) return []
  const base = r2(qty * (item.unitFactor || 1))

  const parts = item.bundleItems ?? []
  if (parts.length > 0) {
    return parts
      .filter((c) => c.productId !== 0 && Number.isFinite(c.qty) && c.qty > 0)
      .map((c) => ({ productId: c.productId, baseQty: r2(base * c.qty) }))
  }

  // รายการกำหนดเองไม่มีสินค้าให้ตัด (ชุดตัดที่ส่วนประกอบ จึงตรวจทีหลัง)
  if (item.productId === 0) return []
  return [{ productId: item.productId, baseQty: base }]
}

/**
 * ต้นทุนของชุด = Σ (ต้นทุนส่วนประกอบ × จำนวนต่อชุด)
 *
 * คิดสดจากต้นทุนล่าสุดของส่วนประกอบเสมอ ไม่เก็บค่าแช่ไว้ในตัวชุด —
 * รับของเข้ามาแล้วต้นทุนโซดาเปลี่ยน กำไรของชุดต้องขยับตามทันที
 * `costOf` คืน undefined ถ้าหาสินค้าไม่เจอ (ถูกลบ) → ตัวนั้นคิดเป็น 0
 */
export function bundleCost(
  parts: BundleComponent[],
  costOf: (productId: number) => number | undefined,
): number {
  let sum = 0
  for (const c of parts) {
    if (!Number.isFinite(c.qty) || c.qty <= 0) continue
    sum += (costOf(c.productId) ?? 0) * c.qty
  }
  return r2(sum)
}

/**
 * ขายชุดนี้ได้อีกกี่ชุด — คิดจากส่วนประกอบที่เหลือน้อยที่สุด
 *
 * คืน null เมื่อไม่มีส่วนประกอบตัวไหนนับสต็อกเลย (ไม่รู้ จึงไม่ควรแสดงเลข)
 * ส่วนประกอบที่ไม่นับสต็อกถือว่ามีไม่จำกัด จึงไม่เอามาจำกัดจำนวนชุด
 */
export function bundleStockLeft(
  parts: BundleComponent[],
  productOf: (productId: number) => Pick<Product, 'trackStock' | 'stock'> | undefined,
): number | null {
  let left: number | null = null
  for (const c of parts) {
    if (!Number.isFinite(c.qty) || c.qty <= 0) continue
    const p = productOf(c.productId)
    // ส่วนประกอบหายไปจากระบบ = ประกอบชุดไม่ได้ ต้องเป็น 0 ไม่ใช่ข้าม
    if (!p) return 0
    if (!p.trackStock) continue
    const canMake = Math.floor(p.stock / c.qty)
    left = left == null ? canMake : Math.min(left, canMake)
  }
  return left == null ? null : Math.max(0, left)
}

/** สำเนาสูตรสำหรับเก็บลงบิล (ติดชื่อไปด้วย เผื่อสินค้าถูกลบทีหลัง) */
export function snapshotBundle(
  parts: BundleComponent[],
  nameOf: (productId: number) => string | undefined,
): { productId: number; name: string; qty: number }[] {
  return parts
    .filter((c) => Number.isFinite(c.qty) && c.qty > 0)
    .map((c) => ({
      productId: c.productId,
      name: nameOf(c.productId) ?? `สินค้า #${c.productId}`,
      qty: c.qty,
    }))
}

/** ตรวจสูตรก่อนบันทึก — คืนข้อความไทยเมื่อใช้ไม่ได้ */
export function bundleError(
  parts: BundleComponent[],
  selfId: number | undefined,
  nameOf: (productId: number) => string | undefined,
): string | null {
  if (parts.length === 0) return null
  const seen = new Set<number>()
  for (const c of parts) {
    if (!c.productId) return 'กรุณาเลือกสินค้าให้ครบทุกบรรทัดในชุด'
    // ชุดที่มีตัวเองเป็นส่วนประกอบ = ขายแล้วตัดสต็อกตัวเองไม่รู้จบ
    if (selfId != null && c.productId === selfId) return 'ชุดมีตัวเองเป็นส่วนประกอบไม่ได้'
    if (seen.has(c.productId))
      return `“${nameOf(c.productId) ?? 'สินค้า'}” ซ้ำกันในชุด — รวมเป็นบรรทัดเดียว`
    seen.add(c.productId)
    if (!Number.isFinite(c.qty) || c.qty <= 0)
      return `“${nameOf(c.productId) ?? 'สินค้า'}”: จำนวนต่อชุดต้องมากกว่า 0`
  }
  return null
}
