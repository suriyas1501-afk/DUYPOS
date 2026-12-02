import { describe, expect, it } from 'vitest'
import { baseCostFromTotal, baseUnitCost, unitCostFromTotal } from './goodsReceipt'

/* =========================================================
   คณิตศาสตร์ของแถวรับของเข้า

   เคสจริงที่เป็นต้นเรื่อง: บิล Makro เขียนว่า "เบียร์ 2 ลัง 1,376 บาท"
   ลังละ 24 ขวด ⇒ ต้นทุนต่อขวดต้องได้ 28.67

   ต้นทุนผิดไม่ได้ส่งผลแค่บิลนี้ — มันถูกเขียนทับลงสินค้า แล้วกำไรของ
   **ทุกบิลที่ขายของตัวนั้นต่อจากนี้** จะผิดตามไปด้วย
   ========================================================= */

describe('unitCostFromTotal', () => {
  it('2 ลัง 1,376 บาท → ลังละ 688', () => {
    expect(unitCostFromTotal(1376, 2)).toBe(688)
  })

  it('จำนวน 1 → ยอดรวมคือต้นทุนต่อหน่วยเลย', () => {
    expect(unitCostFromTotal(1376, 1)).toBe(1376)
  })

  it('ของชั่งน้ำหนัก — 2.5 กก. 180 บาท', () => {
    expect(unitCostFromTotal(180, 2.5)).toBe(72)
  })

  /* หารไม่ลงตัวต้องเก็บทศนิยมมากกว่า 2 ตำแหน่ง ไม่งั้นคูณกลับแล้วยอดเพี้ยนเป็นบาท
     เช่น 1000/3 ถ้าปัดเป็น 333.33 แล้วคูณ 3 = 999.99 หายไป 1 สตางค์ต่อแถว */
  it('หารไม่ลงตัว เก็บทศนิยมไว้พอให้คูณกลับได้ใกล้เคียง', () => {
    const unit = unitCostFromTotal(1000, 3)
    expect(unit).not.toBeNull()
    expect(Math.abs(unit! * 3 - 1000)).toBeLessThan(0.01)
  })

  it.each([
    ['จำนวนเป็น 0', 1376, 0],
    ['จำนวนติดลบ', 1376, -2],
    ['จำนวนไม่ใช่ตัวเลข', 1376, NaN],
    ['ยอดรวมไม่ใช่ตัวเลข', NaN, 2],
  ])('%s → null (ห้ามเขียนทับช่องต้นทุน)', (_label, total, qty) => {
    expect(unitCostFromTotal(total, qty)).toBeNull()
  })

  it('ยอดรวม 0 คำนวณได้ (ของแถม/ของตัวอย่าง)', () => {
    expect(unitCostFromTotal(0, 5)).toBe(0)
  })
})

describe('baseUnitCost', () => {
  it('ลังละ 688 ลังละ 24 ขวด → 28.67 ต่อขวด', () => {
    expect(baseUnitCost(688, 24)).toBe(28.67)
  })

  it('แพ็ค 6 ราคา 30 → 5 ต่อชิ้น (ตัวอย่างในคำอธิบายหน้าจอ)', () => {
    expect(baseUnitCost(30, 6)).toBe(5)
  })

  it('หน่วยฐานอยู่แล้ว (factor 1) → เท่าเดิม', () => {
    expect(baseUnitCost(7.92, 1)).toBe(7.92)
  })

  it.each([
    ['factor 0', 688, 0],
    ['factor ติดลบ', 688, -24],
    ['factor ไม่ใช่ตัวเลข', 688, NaN],
  ])('%s → null', (_label, cost, factor) => {
    expect(baseUnitCost(cost, factor)).toBeNull()
  })
})

describe('baseCostFromTotal — เคสจริงจากบิล', () => {
  it('เบียร์ 2 ลัง 1,376 บาท ลังละ 24 ขวด → 28.67 ต่อขวด', () => {
    expect(baseCostFromTotal(1376, 2, 24)).toBe(28.67)
  })

  it('น้ำ 5 แพ็ค 300 บาท แพ็คละ 12 ขวด → 5 ต่อขวด', () => {
    expect(baseCostFromTotal(300, 5, 12)).toBe(5)
  })

  it('รับเป็นหน่วยฐานตรงๆ 10 ขวด 79.20 บาท → 7.92 ต่อขวด', () => {
    expect(baseCostFromTotal(79.2, 10, 1)).toBe(7.92)
  })

  it('จำนวนยังไม่กรอก → null', () => {
    expect(baseCostFromTotal(1376, 0, 24)).toBeNull()
  })

  /* ตัวเลขที่โชว์ต้องตรงกับที่บันทึกลงสินค้าจริง (cost ÷ unitFactor แล้วปัด 2 ตำแหน่ง)
     ไม่งั้นผู้ใช้เห็นเลขหนึ่งก่อนกดบันทึก แล้วได้อีกเลขหนึ่งในสินค้า */
  it('ตรงกับสูตรที่ใช้เขียนลงสินค้า', () => {
    const total = 1376
    const qty = 2
    const factor = 24
    const unit = unitCostFromTotal(total, qty)!
    expect(baseCostFromTotal(total, qty, factor)).toBe(baseUnitCost(unit, factor))
  })
})
