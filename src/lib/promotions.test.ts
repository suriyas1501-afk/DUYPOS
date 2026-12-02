import { describe, expect, it } from 'vitest'
import type { Category, Promotion } from '../db/types'
import { applyPromotions, type PromoLine } from './promotions'

/* =========================================================
   โปรโมชันที่ผูกกับหมวดหมู่ × หมวดย่อย

   ความเสี่ยงที่เทสต์ชุดนี้กัน: ร้านตั้งโปร "ลดเครื่องดื่ม 10%" ไว้ก่อน
   แล้ววันหนึ่งจัดหมวดย่อย ย้ายเบียร์ไปอยู่ใต้ "แอลกอฮอล์"
   ถ้าเอนจินเทียบ categoryId ตรงตัว โปรจะเงียบไปเฉยๆ โดยไม่มีอะไรเตือน
   — ลูกค้าจ่ายแพงขึ้นทั้งที่ป้ายหน้าร้านยังติดโปรอยู่
   ========================================================= */

const CATS: Category[] = [
  { id: 1, name: 'เครื่องดื่ม', sortOrder: 1 },
  { id: 2, name: 'ขนม', sortOrder: 2 },
  { id: 4, name: 'แอลกอฮอล์', sortOrder: 1, parentId: 1 },
  { id: 5, name: 'น้ำ', sortOrder: 2, parentId: 1 },
]

const line = (over: Partial<PromoLine> = {}): PromoLine => ({
  productId: 10,
  categoryId: 4,
  price: 100,
  qty: 1,
  manualDiscount: 0,
  ...over,
})

/** โปรลด 10% ของหมวดที่ระบุ */
const catPromo = (categoryId: number): Promotion => ({
  name: 'ลดหมวด 10%',
  type: 'percent',
  scope: 'category',
  value: 10,
  categoryId,
  active: true,
})

describe('โปรระดับหมวด + หมวดย่อย', () => {
  it('โปรของหมวดใหญ่ ต้องลดสินค้าที่อยู่ในหมวดย่อยด้วย', () => {
    const res = applyPromotions([line({ categoryId: 4 })], [catPromo(1)], Date.now(), CATS)
    expect(res.lineDiscounts).toEqual([10])
  })

  it('โปรของหมวดใหญ่ ยังลดสินค้าที่อยู่ในหมวดใหญ่ตรงๆ ได้เหมือนเดิม', () => {
    const res = applyPromotions([line({ categoryId: 1 })], [catPromo(1)], Date.now(), CATS)
    expect(res.lineDiscounts).toEqual([10])
  })

  it('โปรของหมวดย่อย ต้องไม่ลามไปทั้งหมวดใหญ่', () => {
    const res = applyPromotions([line({ categoryId: 1 })], [catPromo(4)], Date.now(), CATS)
    expect(res.lineDiscounts).toEqual([0])
  })

  it('โปรของหมวดย่อย ต้องไม่ลามไปหมวดย่อยพี่น้อง', () => {
    const res = applyPromotions([line({ categoryId: 5 })], [catPromo(4)], Date.now(), CATS)
    expect(res.lineDiscounts).toEqual([0])
  })

  it('คนละสาขากันไม่โดน', () => {
    const res = applyPromotions([line({ categoryId: 2 })], [catPromo(1)], Date.now(), CATS)
    expect(res.lineDiscounts).toEqual([0])
  })

  it('สินค้าที่ไม่ระบุหมวด ไม่เข้าโปรหมวดไหนเลย', () => {
    const res = applyPromotions(
      [line({ categoryId: undefined })],
      [catPromo(1)],
      Date.now(),
      CATS,
    )
    expect(res.lineDiscounts).toEqual([0])
  })

  /* ร้านที่ยังไม่เคยจัดหมวดย่อย ต้องได้ผลเหมือนก่อนมีฟีเจอร์นี้เป๊ะ */
  it('ไม่ส่งรายการหมวดมา = เทียบตรงตัวแบบเดิม', () => {
    expect(applyPromotions([line({ categoryId: 4 })], [catPromo(4)]).lineDiscounts).toEqual([10])
    expect(applyPromotions([line({ categoryId: 4 })], [catPromo(1)]).lineDiscounts).toEqual([0])
  })

  it('รายการกำหนดเอง (productId 0) ไม่ร่วมโปรหมวด', () => {
    const res = applyPromotions(
      [line({ productId: 0, categoryId: 4 })],
      [catPromo(1)],
      Date.now(),
      CATS,
    )
    expect(res.lineDiscounts).toEqual([0])
  })

  it('หลายบรรทัดคนละหมวดย่อยใต้หมวดใหญ่เดียวกัน โดนทุกบรรทัด', () => {
    const res = applyPromotions(
      [line({ categoryId: 4 }), line({ productId: 11, categoryId: 5 })],
      [catPromo(1)],
      Date.now(),
      CATS,
    )
    expect(res.lineDiscounts).toEqual([10, 10])
  })
})
