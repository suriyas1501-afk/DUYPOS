import { describe, expect, it } from 'vitest'
import type { Product, ProductUnit } from '../db/types'
import { buildTiles, bundlesLeft, gridUnitsOf } from './posGrid'

/* =========================================================
   กริดสินค้าในหน้าขาย — ปุ่มชุด

   สองเรื่องที่ห้ามพลาด:
   1. หน่วยที่ไม่ได้ขอปุ่มต้องไม่งอกขึ้นมาเอง (ร้านเดิมที่ใช้แพ็ค/ลังไว้ยิงบาร์โค้ด
      จะเจอกริดรกขึ้นมาทั้งที่ไม่ได้แตะอะไร)
   2. ตัวเลขบนปุ่มชุดต้องเป็น "จำนวนชุดที่ขายได้" ไม่ใช่จำนวนหน่วยฐาน
   ========================================================= */

const prod = (over: Partial<Product> = {}): Product => ({
  id: 1,
  name: 'น้ำดื่ม 600 มล.',
  price: 8,
  cost: 5,
  unit: 'ขวด',
  trackStock: true,
  stock: 100,
  active: true,
  createdAt: 0,
  ...over,
})

const unit = (over: Partial<ProductUnit> = {}): ProductUnit => ({
  name: 'โปร 3 ขวด',
  factor: 3,
  price: 20,
  ...over,
})

describe('gridUnitsOf', () => {
  it('สินค้าที่ไม่มีหน่วยเพิ่มเติมเลย', () => {
    expect(gridUnitsOf(prod())).toEqual([])
  })

  it('หน่วยที่ไม่ได้ติดธงต้องไม่ขึ้นปุ่ม (ของเดิมที่ไม่เคยตั้งค่านี้)', () => {
    const p = prod({ units: [unit({ name: 'แพ็ค 6 ขวด', factor: 6, price: 39 })] })
    expect(gridUnitsOf(p)).toEqual([])
  })

  it('showOnGrid: false ก็ยังไม่ขึ้น', () => {
    const p = prod({ units: [unit({ showOnGrid: false })] })
    expect(gridUnitsOf(p)).toEqual([])
  })

  it('เฉพาะหน่วยที่ติดธงเท่านั้น', () => {
    const p = prod({
      units: [
        unit({ name: 'แพ็ค 6 ขวด', factor: 6, price: 39 }),
        unit({ name: 'โปร 3 ขวด', showOnGrid: true }),
      ],
    })
    expect(gridUnitsOf(p).map((u) => u.name)).toEqual(['โปร 3 ขวด'])
  })
})

describe('buildTiles', () => {
  it('สินค้าธรรมดาได้ปุ่มเดียว', () => {
    const tiles = buildTiles([prod()])
    expect(tiles).toHaveLength(1)
    expect(tiles[0].unit).toBeUndefined()
  })

  it('ปุ่มชุดอยู่ถัดจากสินค้าต้นทางเสมอ', () => {
    const a = prod({ id: 1, units: [unit({ showOnGrid: true })] })
    const b = prod({ id: 2, name: 'โค้ก' })
    expect(buildTiles([a, b]).map((t) => [t.p.id, t.unit?.name])).toEqual([
      [1, undefined],
      [1, 'โปร 3 ขวด'],
      [2, undefined],
    ])
  })

  it('คีย์ของปุ่มสินค้ากับปุ่มชุดต้องไม่ชนกัน', () => {
    const p = prod({
      units: [unit({ showOnGrid: true }), unit({ name: 'โปร 5 ขวด', factor: 5, showOnGrid: true })],
    })
    const keys = buildTiles([p]).map((t) => t.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('สินค้าหลายตัวที่มีชุดชื่อเหมือนกัน คีย์ก็ยังไม่ชน', () => {
    const a = prod({ id: 1, units: [unit({ showOnGrid: true })] })
    const b = prod({ id: 2, units: [unit({ showOnGrid: true })] })
    const keys = buildTiles([a, b]).map((t) => t.key)
    expect(new Set(keys).size).toBe(keys.length)
  })
})

describe('bundlesLeft', () => {
  it('นับเป็นจำนวนชุด ไม่ใช่จำนวนขวด', () => {
    // 100 ขวด ÷ ชุดละ 3 = ขายได้ 33 ชุด (ไม่ใช่ 100)
    expect(bundlesLeft(prod({ stock: 100 }), unit({ factor: 3 }))).toBe(33)
  })

  /* หัวใจของตัวนี้: เหลือ 2 ขวด ชุดละ 3 ขวด = ขายไม่ได้แล้ว
     ถ้าโชว์ 2 พนักงานจะกดขายแล้วสต็อกติดลบ */
  it('เหลือไม่ถึง 1 ชุด = 0', () => {
    expect(bundlesLeft(prod({ stock: 2 }), unit({ factor: 3 }))).toBe(0)
  })

  it('พอดีชุดเดียว', () => {
    expect(bundlesLeft(prod({ stock: 3 }), unit({ factor: 3 }))).toBe(1)
  })

  it('เศษถูกปัดลง ไม่ปัดขึ้น', () => {
    expect(bundlesLeft(prod({ stock: 8 }), unit({ factor: 3 }))).toBe(2)
  })

  it('สต็อกติดลบอยู่แล้วก็ไม่กลายเป็นบวก', () => {
    expect(bundlesLeft(prod({ stock: -4 }), unit({ factor: 3 }))).toBeLessThanOrEqual(0)
  })

  it('สินค้าที่ไม่นับสต็อก → ไม่ต้องแสดงเลข', () => {
    expect(bundlesLeft(prod({ trackStock: false }), unit())).toBeNull()
  })

  it('factor เพี้ยน (0 หรือไม่ใช่ตัวเลข) → ไม่แสดงเลข ดีกว่าแสดงค่าอนันต์', () => {
    expect(bundlesLeft(prod(), unit({ factor: 0 }))).toBeNull()
    expect(bundlesLeft(prod(), unit({ factor: NaN }))).toBeNull()
  })
})
