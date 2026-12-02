import { r2 } from './format'

/* =========================================================
   คณิตศาสตร์ของแถวรับของเข้า

   ร้านจริงอ่านตัวเลขจากบิลซัพพลายเออร์ ซึ่งเขียนมาเป็น
   "เบียร์ 2 ลัง 1,376 บาท" — ไม่ใช่ "ลังละ 688"
   ถ้าระบบขอแต่ "ต้นทุนต่อหน่วย" คนกรอกต้องหารเองทุกแถว
   แล้วถ้าหารผิดก็กลายเป็นต้นทุนผิดถาวร ซึ่งทำให้กำไรทุกบิลที่ขายของตัวนั้นผิดตาม

   จึงให้กรอกได้ทั้งสองทาง แล้วอีกช่องคำนวณให้
   ========================================================= */

/** ทศนิยมที่เก็บในช่องต้นทุนตอนคำนวณย้อนจากยอดรวม — มากกว่า 2 เพื่อลดเศษสะสม */
const COST_PRECISION = 4

/**
 * กรอกยอดรวมของรายการ → ต้นทุนต่อ 1 หน่วยที่รับ
 * คืน null เมื่อจำนวนยังไม่ถูกต้อง (หารไม่ได้) — ผู้เรียกต้องไม่เขียนทับช่องต้นทุน
 */
export function unitCostFromTotal(total: number, qty: number): number | null {
  if (!Number.isFinite(total) || !Number.isFinite(qty)) return null
  if (qty <= 0) return null
  return Number((total / qty).toFixed(COST_PRECISION))
}

/**
 * ต้นทุนต่อ "หน่วยฐาน" (ขวด/ชิ้น) = ต้นทุนต่อหน่วยที่รับ ÷ จำนวนต่อหน่วย
 *
 * **ต้องใช้สูตรเดียวกับตอนเขียนลงสินค้า** (`cost / unitFactor` แล้ว r2)
 * ไม่งั้นตัวเลขที่โชว์ให้ดูก่อนบันทึกจะไม่ตรงกับต้นทุนที่บันทึกจริง
 */
export function baseUnitCost(unitCost: number, factor: number): number | null {
  if (!Number.isFinite(unitCost) || !Number.isFinite(factor)) return null
  if (factor <= 0) return null
  return r2(unitCost / factor)
}

/**
 * ต้นทุนต่อหน่วยฐาน คิดจากยอดรวมทั้งรายการตรงๆ
 * (ทางลัดสำหรับแสดงผล — 2 ลัง 1,376 บาท ลังละ 24 ขวด ⇒ 28.67 ต่อขวด)
 */
export function baseCostFromTotal(
  total: number,
  qty: number,
  factor: number,
): number | null {
  const unit = unitCostFromTotal(total, qty)
  if (unit == null) return null
  return baseUnitCost(unit, factor)
}
