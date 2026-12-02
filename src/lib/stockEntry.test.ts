import { describe, expect, it } from 'vitest'
import { applyStockEntry, moveTypeOf, stockEntryError } from './stockEntry'

/* =========================================================
   การปรับสต็อกทีละตัว

   โหมด "ตั้งยอดใหม่" (set) มีไว้เพื่อไม่ให้คนต้องคิดเลขลบเอง
   เทสต์ชุดนี้จึงพิสูจน์สองเรื่อง: คิดส่วนต่างถูก และคิดจาก "สต็อกสด"
   ที่ส่งเข้ามา ไม่ใช่ค่าที่ค้างบนหน้าจอ
   ========================================================= */

describe('applyStockEntry — รับเข้า', () => {
  it('บวกเพิ่มจากสต็อกเดิม', () => {
    expect(applyStockEntry('receive', 10, 48)).toEqual({ next: 58, delta: 10 })
  })

  it('กรอกติดลบมาก็ถือว่าจะบวก (รับเข้าไม่มีทางทำให้ของลด)', () => {
    expect(applyStockEntry('receive', -10, 48)).toEqual({ next: 58, delta: 10 })
  })

  it('ของชั่งน้ำหนักเป็นทศนิยมได้', () => {
    expect(applyStockEntry('receive', 0.5, 2.25)).toEqual({ next: 2.75, delta: 0.5 })
  })
})

describe('applyStockEntry — ปรับปรุง', () => {
  it('ค่าบวก = เพิ่ม', () => {
    expect(applyStockEntry('adjust', 5, 10)).toEqual({ next: 15, delta: 5 })
  })

  it('ค่าลบ = ตัดออก', () => {
    expect(applyStockEntry('adjust', -3, 10)).toEqual({ next: 7, delta: -3 })
  })

  it('ตัดจนติดลบได้ (ผู้ใช้ต้องเห็นว่าติดลบ ไม่ใช่ถูกปัดขึ้นเงียบๆ)', () => {
    expect(applyStockEntry('adjust', -15, 10)).toEqual({ next: -5, delta: -15 })
  })
})

describe('applyStockEntry — ตั้งยอดใหม่', () => {
  it('นับได้น้อยกว่าในระบบ → ส่วนต่างติดลบให้เอง', () => {
    expect(applyStockEntry('set', 7, 10)).toEqual({ next: 7, delta: -3 })
  })

  it('นับได้มากกว่าในระบบ → ส่วนต่างเป็นบวก', () => {
    expect(applyStockEntry('set', 12, 10)).toEqual({ next: 12, delta: 2 })
  })

  it('นับได้ตรงกับระบบ → ส่วนต่างเป็น 0', () => {
    expect(applyStockEntry('set', 10, 10)).toEqual({ next: 10, delta: 0 })
  })

  it('ตั้งเป็น 0 ได้ (ของหมดชั้น)', () => {
    expect(applyStockEntry('set', 0, 6)).toEqual({ next: 0, delta: -6 })
  })

  /* หัวใจของโหมดนี้: ยอดปลายทางคือเลขที่นับได้เสมอ ไม่ว่าสต็อกจะขยับไปแค่ไหน
     ระหว่างที่โมดัลเปิดค้าง — ส่วนต่างต่างหากที่ต้องเปลี่ยนตาม */
  it('สต็อกถูกขายไประหว่างเปิดโมดัล — ยอดปลายทางยังเป็นเลขที่นับได้', () => {
    const onScreen = applyStockEntry('set', 7, 10) // ตอนเปิดโมดัล ระบบว่ามี 10
    const atWrite = applyStockEntry('set', 7, 8) // ตอนกดบันทึก ขายไปแล้ว 2
    expect(onScreen.delta).toBe(-3)
    expect(atWrite.delta).toBe(-1)
    expect(atWrite.next).toBe(7)
  })

  it('ทศนิยมของสินค้าชั่งน้ำหนัก', () => {
    expect(applyStockEntry('set', 1.25, 2)).toEqual({ next: 1.25, delta: -0.75 })
  })
})

describe('moveTypeOf', () => {
  it('รับเข้าบันทึกเป็น receive', () => {
    expect(moveTypeOf('receive')).toBe('receive')
  })

  it('ปรับปรุงและตั้งยอดใหม่บันทึกเป็น adjust', () => {
    expect(moveTypeOf('adjust')).toBe('adjust')
    expect(moveTypeOf('set')).toBe('adjust')
  })
})

describe('stockEntryError', () => {
  it.each([
    ['receive', NaN, 'กรุณากรอกจำนวนเป็นตัวเลข'],
    ['receive', 0, 'จำนวนรับเข้าต้องมากกว่า 0'],
    ['adjust', 0, 'จำนวนปรับปรุงต้องไม่เป็น 0'],
    ['set', -1, 'จำนวนที่นับได้ต้องไม่ติดลบ'],
  ] as const)('%s %s → ทัก', (kind, value, msg) => {
    expect(stockEntryError(kind, value)).toBe(msg)
  })

  it.each([
    ['receive', 1],
    ['adjust', -3],
    ['set', 0],
  ] as const)('%s %s → ผ่าน', (kind, value) => {
    expect(stockEntryError(kind, value)).toBeNull()
  })
})
