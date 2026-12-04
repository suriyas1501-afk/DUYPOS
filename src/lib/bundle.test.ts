import { describe, expect, it } from 'vitest'
import type { BundleComponent, Product } from '../db/types'
import {
  bundleCost,
  bundleError,
  bundleStockLeft,
  isBundle,
  snapshotBundle,
  stockTargetsOf,
} from './bundle'

/* =========================================================
   สินค้าแบบชุด — ชุดมิกเซอร์ = โซดา 4 + โค้ก 2 + น้ำแข็ง 1

   สมมติ id: 1 โซดา · 2 โค้ก · 3 น้ำแข็ง · 9 ตัวชุดเอง
   ========================================================= */

const MIXER: BundleComponent[] = [
  { productId: 1, qty: 4 },
  { productId: 2, qty: 2 },
  { productId: 3, qty: 1 },
]

const prod = (over: Partial<Product>): Product => ({
  id: 1,
  name: 'โซดา',
  price: 20,
  cost: 10,
  unit: 'ขวด',
  trackStock: true,
  stock: 100,
  active: true,
  createdAt: 0,
  ...over,
})

describe('isBundle', () => {
  it('มีส่วนประกอบ = เป็นชุด', () => {
    expect(isBundle({ bundleItems: MIXER })).toBe(true)
  })

  it('ไม่มี / ว่าง = ไม่ใช่ชุด', () => {
    expect(isBundle({})).toBe(false)
    expect(isBundle({ bundleItems: [] })).toBe(false)
  })
})

describe('stockTargetsOf', () => {
  it('บรรทัดธรรมดาตัดสต็อกตัวเอง', () => {
    expect(stockTargetsOf({ productId: 5, qty: 3 })).toEqual([{ productId: 5, baseQty: 3 }])
  })

  it('บรรทัดธรรมดาที่ขายยกแพ็ค คูณตัวคูณหน่วย', () => {
    expect(stockTargetsOf({ productId: 5, qty: 2, unitFactor: 6 })).toEqual([
      { productId: 5, baseQty: 12 },
    ])
  })

  it('รายการกำหนดเองไม่ขยับสต็อกอะไร', () => {
    expect(stockTargetsOf({ productId: 0, qty: 3 })).toEqual([])
  })

  /* หัวใจของฟีเจอร์: ขาย 1 ชุด → โซดา 4 โค้ก 2 น้ำแข็ง 1 */
  it('ขาย 1 ชุด ตัดส่วนประกอบตามสูตร', () => {
    expect(
      stockTargetsOf({ productId: 9, qty: 1, bundleItems: MIXER.map((c) => ({ ...c, name: '' })) }),
    ).toEqual([
      { productId: 1, baseQty: 4 },
      { productId: 2, baseQty: 2 },
      { productId: 3, baseQty: 1 },
    ])
  })

  it('ขาย 3 ชุด คูณทุกส่วนประกอบ', () => {
    expect(
      stockTargetsOf({ productId: 9, qty: 3, bundleItems: MIXER.map((c) => ({ ...c, name: '' })) }),
    ).toEqual([
      { productId: 1, baseQty: 12 },
      { productId: 2, baseQty: 6 },
      { productId: 3, baseQty: 3 },
    ])
  })

  it('ชุดต้องไม่ตัดสต็อกของตัวชุดเอง (ตัวชุดไม่มีสต็อก)', () => {
    const targets = stockTargetsOf({
      productId: 9,
      qty: 1,
      bundleItems: MIXER.map((c) => ({ ...c, name: '' })),
    })
    expect(targets.some((t) => t.productId === 9)).toBe(false)
  })

  /* คืนของบางส่วน: ขายไป 3 ชุด คืน 1 ชุด ต้องคืนส่วนประกอบของ 1 ชุดเท่านั้น */
  it('คืนบางส่วนคิดตามจำนวนที่คืนจริง', () => {
    expect(
      stockTargetsOf(
        { productId: 9, qty: 3, bundleItems: MIXER.map((c) => ({ ...c, name: '' })) },
        1,
      ),
    ).toEqual([
      { productId: 1, baseQty: 4 },
      { productId: 2, baseQty: 2 },
      { productId: 3, baseQty: 1 },
    ])
  })

  it('จำนวน 0 → ไม่ขยับอะไร', () => {
    expect(stockTargetsOf({ productId: 5, qty: 0 })).toEqual([])
  })

  it('ส่วนประกอบที่จำนวนเพี้ยนถูกข้าม ไม่ทำให้ทั้งชุดพัง', () => {
    expect(
      stockTargetsOf({
        productId: 9,
        qty: 1,
        bundleItems: [
          { productId: 1, name: 'โซดา', qty: 4 },
          { productId: 2, name: 'โค้ก', qty: 0 },
          { productId: 3, name: 'น้ำแข็ง', qty: NaN },
        ],
      }),
    ).toEqual([{ productId: 1, baseQty: 4 }])
  })

  it('จำนวนทศนิยม (ของชั่งน้ำหนักในชุด)', () => {
    expect(
      stockTargetsOf({
        productId: 9,
        qty: 2,
        bundleItems: [{ productId: 1, name: 'น้ำแข็ง', qty: 0.5 }],
      }),
    ).toEqual([{ productId: 1, baseQty: 1 }])
  })
})

describe('bundleCost', () => {
  const costs = new Map([
    [1, 10],
    [2, 12],
    [3, 5],
  ])
  const costOf = (id: number) => costs.get(id)

  it('รวมต้นทุนส่วนประกอบตามจำนวน', () => {
    // โซดา 4×10 + โค้ก 2×12 + น้ำแข็ง 1×5 = 69
    expect(bundleCost(MIXER, costOf)).toBe(69)
  })

  it('ส่วนประกอบที่หาไม่เจอคิดเป็น 0 ไม่ใช่พังทั้งก้อน', () => {
    expect(bundleCost([{ productId: 99, qty: 2 }], costOf)).toBe(0)
  })

  it('ไม่มีส่วนประกอบ = 0', () => {
    expect(bundleCost([], costOf)).toBe(0)
  })

  it('ทศนิยมปัด 2 ตำแหน่ง', () => {
    expect(bundleCost([{ productId: 3, qty: 0.333 }], costOf)).toBe(1.67)
  })
})

describe('bundleStockLeft', () => {
  const make = (stocks: Record<number, number | 'ไม่นับ' | 'ไม่มี'>) => (id: number) => {
    const v = stocks[id]
    if (v === 'ไม่มี') return undefined
    if (v === 'ไม่นับ') return prod({ id, trackStock: false, stock: 0 })
    return prod({ id, trackStock: true, stock: v })
  }

  /* หัวใจ: ชุดทำได้เท่ากับส่วนประกอบที่เหลือน้อยที่สุด
     โซดา 100/4=25 · โค้ก 10/2=5 · น้ำแข็ง 40/1=40 ⇒ 5 ชุด */
  it('คิดจากส่วนประกอบที่เหลือน้อยที่สุด', () => {
    expect(bundleStockLeft(MIXER, make({ 1: 100, 2: 10, 3: 40 }))).toBe(5)
  })

  it('ส่วนประกอบตัวใดหมด = ทำไม่ได้เลย', () => {
    expect(bundleStockLeft(MIXER, make({ 1: 100, 2: 0, 3: 40 }))).toBe(0)
  })

  it('เหลือไม่ถึง 1 ชุด = 0 (เศษปัดลง)', () => {
    expect(bundleStockLeft(MIXER, make({ 1: 3, 2: 10, 3: 40 }))).toBe(0)
  })

  it('ส่วนประกอบที่ไม่นับสต็อกถือว่ามีไม่จำกัด ไม่เอามาจำกัดจำนวนชุด', () => {
    expect(bundleStockLeft(MIXER, make({ 1: 100, 2: 'ไม่นับ', 3: 40 }))).toBe(25)
  })

  it('ไม่มีส่วนประกอบตัวไหนนับสต็อกเลย → null (ไม่รู้ ไม่ควรโชว์เลข)', () => {
    expect(bundleStockLeft(MIXER, make({ 1: 'ไม่นับ', 2: 'ไม่นับ', 3: 'ไม่นับ' }))).toBeNull()
  })

  /* ส่วนประกอบถูกลบไปแล้ว = ประกอบชุดไม่ได้ ต้องเป็น 0 ไม่ใช่ข้ามแล้วบอกว่ายังขายได้ */
  it('ส่วนประกอบหายไปจากระบบ = 0', () => {
    expect(bundleStockLeft(MIXER, make({ 1: 100, 2: 'ไม่มี', 3: 40 }))).toBe(0)
  })

  it('สต็อกติดลบไม่กลายเป็นจำนวนชุดติดลบ', () => {
    expect(bundleStockLeft(MIXER, make({ 1: -8, 2: 10, 3: 40 }))).toBe(0)
  })
})

describe('snapshotBundle', () => {
  const nameOf = (id: number) => ({ 1: 'โซดา', 2: 'โค้ก', 3: 'น้ำแข็ง' })[id]

  it('ติดชื่อไปกับสำเนา', () => {
    expect(snapshotBundle(MIXER, nameOf)).toEqual([
      { productId: 1, name: 'โซดา', qty: 4 },
      { productId: 2, name: 'โค้ก', qty: 2 },
      { productId: 3, name: 'น้ำแข็ง', qty: 1 },
    ])
  })

  it('สินค้าที่หาชื่อไม่เจอยังเก็บ id ไว้', () => {
    expect(snapshotBundle([{ productId: 77, qty: 1 }], nameOf)).toEqual([
      { productId: 77, name: 'สินค้า #77', qty: 1 },
    ])
  })
})

describe('bundleError', () => {
  const nameOf = (id: number) => ({ 1: 'โซดา', 2: 'โค้ก' })[id]

  it('สูตรถูกต้อง', () => {
    expect(bundleError(MIXER, 9, nameOf)).toBeNull()
  })

  it('ไม่ใช่ชุด (ว่าง) ผ่าน', () => {
    expect(bundleError([], 9, nameOf)).toBeNull()
  })

  it('ยังไม่ได้เลือกสินค้า', () => {
    expect(bundleError([{ productId: 0, qty: 1 }], 9, nameOf)).toContain('เลือกสินค้าให้ครบ')
  })

  /* ชุดที่มีตัวเองอยู่ข้างใน = ขายแล้วตัดสต็อกตัวเองวนไม่จบ */
  it('ชุดมีตัวเองเป็นส่วนประกอบไม่ได้', () => {
    expect(bundleError([{ productId: 9, qty: 1 }], 9, nameOf)).toContain('ตัวเองเป็นส่วนประกอบ')
  })

  it('สินค้าซ้ำกันในชุด', () => {
    expect(
      bundleError(
        [
          { productId: 1, qty: 2 },
          { productId: 1, qty: 3 },
        ],
        9,
        nameOf,
      ),
    ).toContain('ซ้ำกันในชุด')
  })

  it.each([
    ['จำนวน 0', 0],
    ['จำนวนติดลบ', -2],
    ['ไม่ใช่ตัวเลข', NaN],
  ])('%s', (_label, qty) => {
    expect(bundleError([{ productId: 1, qty }], 9, nameOf)).toContain('มากกว่า 0')
  })

  it('สินค้าใหม่ที่ยังไม่มี id ก็ตรวจได้', () => {
    expect(bundleError(MIXER, undefined, nameOf)).toBeNull()
  })
})
