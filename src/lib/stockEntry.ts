import { r2 } from './format'

/* =========================================================
   การปรับสต็อกทีละตัว (โมดัล "ปรับสต็อก" ในหน้าสินค้า)

   มี 3 แบบ และต่างกันที่ "ผู้ใช้กรอกเลขอะไร":
     receive — กรอก "รับเข้ามากี่ชิ้น"      → บวกเพิ่มเสมอ
     adjust  — กรอก "ส่วนต่าง" (+/-)        → บวกตามเครื่องหมาย
     set     — กรอก "นับได้จริงกี่ชิ้น"      → ระบบคิดส่วนต่างให้

   `set` มีอยู่เพราะงานจริงที่เจอบ่อยที่สุดคือ "ระบบว่ามี 10 นับจริงได้ 7"
   ถ้ามีแต่ adjust ผู้ใช้ต้องคิด 7−10 = −3 เอง แล้วพิมพ์เลขติดลบ
   ซึ่งคิดผิดง่ายและผิดแล้วสต็อกเพี้ยนทันทีโดยไม่มีอะไรทัก

   **ส่วนต่างของ `set` ต้องคิดจากสต็อก ณ ตอนเขียนฐานข้อมูลเท่านั้น**
   ห้ามคิดจากตัวเลขที่ค้างอยู่บนหน้าจอ — ระหว่างที่โมดัลเปิดค้าง
   หน้าขายอาจตัดสต็อกไปแล้ว ถ้าคิดจากเลขเก่า ของที่เพิ่งขายไปจะถูกเติมกลับคืนมา
   ========================================================= */

export type StockEntryKind = 'receive' | 'adjust' | 'set'

export interface StockEntry {
  /** สต็อกหลังปรับ */
  next: number
  /** ส่วนต่างที่จะบันทึกลงความเคลื่อนไหวสต็อก */
  delta: number
}

/**
 * คิดสต็อกใหม่ + ส่วนต่าง จากตัวเลขที่ผู้ใช้กรอก
 * `current` ต้องเป็นสต็อกสดจากฐานข้อมูล ไม่ใช่ค่าที่ค้างบนหน้าจอ
 */
export function applyStockEntry(
  kind: StockEntryKind,
  value: number,
  current: number,
): StockEntry {
  if (kind === 'set') {
    const next = r2(value)
    return { next, delta: r2(next - current) }
  }
  // รับเข้าเป็นการบวกเสมอ — กรอกติดลบมาก็ถือว่าตั้งใจจะบวก
  const delta = kind === 'receive' ? r2(Math.abs(value)) : r2(value)
  return { next: r2(current + delta), delta }
}

/** ชนิดความเคลื่อนไหวที่จะบันทึก — "ตั้งยอดใหม่" คือการปรับปรุงชนิดหนึ่ง */
export const moveTypeOf = (kind: StockEntryKind): 'receive' | 'adjust' =>
  kind === 'receive' ? 'receive' : 'adjust'

/** ตัวเลขที่กรอกใช้ได้ไหม (ยังไม่รู้สต็อกปัจจุบันก็ตรวจได้) */
export function stockEntryError(kind: StockEntryKind, value: number): string | null {
  if (!Number.isFinite(value)) return 'กรุณากรอกจำนวนเป็นตัวเลข'
  if (kind === 'receive' && value <= 0) return 'จำนวนรับเข้าต้องมากกว่า 0'
  if (kind === 'adjust' && value === 0) return 'จำนวนปรับปรุงต้องไม่เป็น 0'
  if (kind === 'set' && value < 0) return 'จำนวนที่นับได้ต้องไม่ติดลบ'
  return null
}
