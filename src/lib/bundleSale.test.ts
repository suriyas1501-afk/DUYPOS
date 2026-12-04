import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../db/db'
import type { Settings } from '../db/types'
import { computeTotals } from './totals'
import { finalizeSale, refundSale, saleCogs, voidSale } from './checkout'
import { addProduct, cartLine, resetDb, stockOf } from '../test/helpers'

/* =========================================================
   สินค้าแบบชุด ผ่านเอนจินคิดเงินจริง (ไม่ใช่แค่ฟังก์ชันล้วน)

   ชุดมิกเซอร์ = โซดา 4 + โค้ก 2 + น้ำแข็ง 1

   เทสต์ชุดนี้คุมจุดที่พังแล้วเงียบ: สต็อกขยับ 3 ที่ (ขาย · ยกเลิก · คืน)
   ถ้าที่ใดที่หนึ่งลืมนับส่วนประกอบ ของจะหาย/เกินแบบไล่ไม่เจอ
   ========================================================= */

let settings: Settings
let soda: number
let coke: number
let ice: number
let mixer: number

const totalsOf = (items: ReturnType<typeof cartLine>[]) =>
  computeTotals({
    items,
    promos: [],
    settings,
    billDiscountType: 'amount',
    billDiscountValue: 0,
    redeemPoints: 0,
  })

/** ขายชุดมิกเซอร์ `qty` ชุด ราคาชุดละ 250 */
const sellMixer = async (qty = 1) => {
  const items = [cartLine(mixer, { price: 250, cost: 0, qty, trackStock: false })]
  return finalizeSale({
    items,
    totals: totalsOf(items),
    settings,
    payments: [{ method: 'cash', amount: 250 * qty }],
  })
}

beforeEach(async () => {
  settings = await resetDb()
  soda = await addProduct({ name: 'โซดา', price: 25, cost: 10, stock: 100 })
  coke = await addProduct({ name: 'โค้ก', price: 30, cost: 12, stock: 50 })
  ice = await addProduct({ name: 'น้ำแข็ง', price: 20, cost: 5, stock: 40 })
  mixer = await addProduct({
    name: 'ชุดมิกเซอร์',
    price: 250,
    cost: 0,
    trackStock: false,
    stock: 0,
    bundleItems: [
      { productId: soda, qty: 4 },
      { productId: coke, qty: 2 },
      { productId: ice, qty: 1 },
    ],
  })
})

describe('ขายสินค้าแบบชุด', () => {
  it('ตัดสต็อกส่วนประกอบตามสูตร', async () => {
    await sellMixer(1)
    expect(await stockOf(soda)).toBe(96)
    expect(await stockOf(coke)).toBe(48)
    expect(await stockOf(ice)).toBe(39)
  })

  it('ขายหลายชุด คูณทุกส่วนประกอบ', async () => {
    await sellMixer(3)
    expect(await stockOf(soda)).toBe(88)
    expect(await stockOf(coke)).toBe(44)
    expect(await stockOf(ice)).toBe(37)
  })

  it('ตัวชุดเองไม่ถูกตัดสต็อก', async () => {
    await sellMixer(1)
    expect(await stockOf(mixer)).toBe(0)
  })

  /* ต้นทุนชุดต้องคิดสดจากส่วนประกอบ ไม่ใช่ค่า cost ที่แช่ไว้ในตัวชุด (ซึ่งเป็น 0)
     ถ้าไม่คิด กำไรขั้นต้นของบิลจะกลายเป็น 250 ทั้งก้อน = กำไรเกินจริงทุกบิล */
  it('ต้นทุนขายคิดจากส่วนประกอบ ไม่ใช่ต้นทุนของตัวชุด', async () => {
    const sale = await sellMixer(1)
    // โซดา 4×10 + โค้ก 2×12 + น้ำแข็ง 1×5 = 69
    expect(sale.items[0].cost).toBe(69)
    expect(saleCogs(sale)).toBe(69)
  })

  it('เก็บสำเนาสูตรไว้ในบิล พร้อมชื่อส่วนประกอบ', async () => {
    const sale = await sellMixer(1)
    expect(sale.items[0].bundleItems).toEqual([
      { productId: soda, name: 'โซดา', qty: 4 },
      { productId: coke, name: 'โค้ก', qty: 2 },
      { productId: ice, name: 'น้ำแข็ง', qty: 1 },
    ])
  })

  it('บันทึกความเคลื่อนไหวสต็อกแยกรายส่วนประกอบ', async () => {
    const sale = await sellMixer(1)
    const moves = await db.stockMoves.where('productId').equals(soda).toArray()
    const sold = moves.filter((m) => m.type === 'sale')
    expect(sold).toHaveLength(1)
    expect(sold[0].qty).toBe(-4)
    expect(sold[0].refDocNo).toBe(sale.receiptNo)
  })

  it('ส่วนประกอบที่ไม่นับสต็อกไม่ถูกแตะ', async () => {
    await db.products.update(ice, { trackStock: false, stock: 40 })
    await sellMixer(1)
    expect(await stockOf(ice)).toBe(40)
    expect(await stockOf(soda)).toBe(96)
  })
})

describe('ยกเลิกบิลที่มีสินค้าแบบชุด', () => {
  it('คืนสต็อกส่วนประกอบครบ', async () => {
    const sale = await sellMixer(2)
    expect(await stockOf(soda)).toBe(92)

    await voidSale(sale.id!, 'ทดสอบ')
    expect(await stockOf(soda)).toBe(100)
    expect(await stockOf(coke)).toBe(50)
    expect(await stockOf(ice)).toBe(40)
  })
})

describe('คืนสินค้าแบบชุด', () => {
  it('คืนทั้งหมด → สต็อกกลับเท่าเดิม', async () => {
    const sale = await sellMixer(2)
    await refundSale(sale.id!, [{ itemIndex: 0, qty: 2 }], { reason: 'ทดสอบ', payments: [] })
    expect(await stockOf(soda)).toBe(100)
    expect(await stockOf(coke)).toBe(50)
    expect(await stockOf(ice)).toBe(40)
  })

  it('คืนบางส่วน → คืนเฉพาะของชุดที่คืน', async () => {
    const sale = await sellMixer(3)
    expect(await stockOf(soda)).toBe(88)

    await refundSale(sale.id!, [{ itemIndex: 0, qty: 1 }], { reason: 'ทดสอบ', payments: [] })
    // คืน 1 ชุด = โซดา 4 กลับมา
    expect(await stockOf(soda)).toBe(92)
    expect(await stockOf(coke)).toBe(46)
    expect(await stockOf(ice)).toBe(38)
  })

  /* ===== จุดที่สำคัญที่สุดของทั้งฟีเจอร์ =====
     ร้านแก้สูตรชุดได้ทุกเมื่อ ถ้าตอนคืนของไปอ่านสูตร "ปัจจุบัน"
     จะคืนสต็อกไม่เท่ากับที่ตัดไปตอนขาย แล้วของขาด/เกินสะสมไปเรื่อยๆ
     โดยไม่มีอะไรเตือน — ต้องคืนตามสำเนาสูตรที่ติดอยู่กับบิลใบนั้น */
  it('แก้สูตรหลังขายแล้วคืนของ — ต้องคืนตามสูตรตอนที่ขาย ไม่ใช่สูตรใหม่', async () => {
    const sale = await sellMixer(1)
    expect(await stockOf(soda)).toBe(96) // ตัดไป 4

    // ร้านเปลี่ยนสูตร: โซดาเหลือ 1 ต่อชุด และเอาน้ำแข็งออก
    await db.products.update(mixer, {
      bundleItems: [
        { productId: soda, qty: 1 },
        { productId: coke, qty: 2 },
      ],
    })

    await refundSale(sale.id!, [{ itemIndex: 0, qty: 1 }], { reason: 'ทดสอบ', payments: [] })

    expect(await stockOf(soda)).toBe(100) // คืน 4 ตามที่ตัดไป ไม่ใช่ 1
    expect(await stockOf(ice)).toBe(40) // น้ำแข็งยังได้คืน แม้สูตรใหม่ไม่มีแล้ว
  })

  it('ส่วนประกอบถูกลบหลังขาย — คืนของตัวที่เหลือได้ ไม่ล้มทั้งบิล', async () => {
    const sale = await sellMixer(1)
    await db.products.delete(ice)

    await refundSale(sale.id!, [{ itemIndex: 0, qty: 1 }], { reason: 'ทดสอบ', payments: [] })
    expect(await stockOf(soda)).toBe(100)
    expect(await stockOf(coke)).toBe(50)
  })
})

describe('สินค้าธรรมดาต้องไม่เปลี่ยนพฤติกรรม', () => {
  it('ขายของธรรมดายังตัดสต็อกตัวเองตามเดิม', async () => {
    const items = [cartLine(soda, { price: 25, cost: 10, qty: 2 })]
    await finalizeSale({
      items,
      totals: totalsOf(items),
      settings,
      payments: [{ method: 'cash', amount: 50 }],
    })
    expect(await stockOf(soda)).toBe(98)
  })

  it('ขายยกแพ็คยังคูณตัวคูณหน่วยตามเดิม', async () => {
    const items = [cartLine(soda, { price: 120, cost: 60, unitName: 'แพ็ค 6', unitFactor: 6 })]
    await finalizeSale({
      items,
      totals: totalsOf(items),
      settings,
      payments: [{ method: 'cash', amount: 120 }],
    })
    expect(await stockOf(soda)).toBe(94)
  })
})
