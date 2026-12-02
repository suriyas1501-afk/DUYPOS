import { describe, expect, it } from 'vitest'
import type { Category } from '../db/types'
import {
  categoryIdsIn,
  childrenOf,
  flatTree,
  hasChildren,
  inCategory,
  parentChangeError,
  parseCategoryPath,
  parentIdOf,
  pathLabel,
  topLevel,
} from './categoryTree'

/* =========================================================
   หมวดหมู่ 2 ชั้น

   ตัวอย่างที่ใช้ทั้งไฟล์:
     1 เครื่องดื่ม
       4 แอลกอฮอล์
       5 มิกเซอร์
       6 น้ำ
     2 ขนม
     3 ของใช้
   ========================================================= */

const cat = (id: number, name: string, sortOrder: number, parentId?: number): Category => ({
  id,
  name,
  sortOrder,
  ...(parentId != null ? { parentId } : {}),
})

const CATS: Category[] = [
  cat(1, 'เครื่องดื่ม', 1),
  cat(2, 'ขนม', 2),
  cat(3, 'ของใช้', 3),
  cat(4, 'แอลกอฮอล์', 1, 1),
  cat(5, 'มิกเซอร์', 2, 1),
  cat(6, 'น้ำ', 3, 1),
]

describe('topLevel / childrenOf', () => {
  it('หมวดใหญ่คือหมวดที่ไม่มีพ่อ', () => {
    expect(topLevel(CATS).map((c) => c.name)).toEqual(['เครื่องดื่ม', 'ขนม', 'ของใช้'])
  })

  it('หมวดย่อยของเครื่องดื่ม', () => {
    expect(childrenOf(CATS, 1).map((c) => c.name)).toEqual(['แอลกอฮอล์', 'มิกเซอร์', 'น้ำ'])
  })

  it('หมวดที่ไม่มีลูก', () => {
    expect(childrenOf(CATS, 2)).toEqual([])
    expect(hasChildren(CATS, 2)).toBe(false)
    expect(hasChildren(CATS, 1)).toBe(true)
  })

  /* ลบหมวดใหญ่ทิ้งแล้วลูกต้องไม่หายไปจากทุกจอพร้อมสินค้าข้างใน
     — ให้เลื่อนขึ้นมาเป็นหมวดใหญ่แทน */
  it('หมวดกำพร้า (พ่อถูกลบไปแล้ว) นับเป็นหมวดใหญ่ ไม่ใช่หายไป', () => {
    const orphaned = CATS.filter((c) => c.id !== 1)
    expect(topLevel(orphaned).map((c) => c.name)).toEqual([
      'ขนม',
      'ของใช้',
      'แอลกอฮอล์',
      'มิกเซอร์',
      'น้ำ',
    ])
  })

  it('หมวดที่ชี้พ่อเป็นตัวเอง (ข้อมูลเพี้ยน) ไม่ทำให้วนลูป', () => {
    const weird = [cat(9, 'งง', 1, 9)]
    expect(parentIdOf(weird, weird[0])).toBeUndefined()
    expect(topLevel(weird).map((c) => c.name)).toEqual(['งง'])
  })
})

describe('categoryIdsIn', () => {
  /* หัวใจของทั้งฟีเจอร์: เลือก "เครื่องดื่ม" ต้องเห็นเบียร์ที่อยู่ในหมวดย่อยด้วย
     ไม่งั้นหมวดใหญ่จะกลายเป็นหมวดว่างทันทีที่ย้ายสินค้าลงหมวดย่อย */
  it('หมวดใหญ่ = ตัวเอง + ลูกทุกตัว', () => {
    expect([...categoryIdsIn(CATS, 1)].sort()).toEqual([1, 4, 5, 6])
  })

  it('หมวดย่อย = ตัวเองอย่างเดียว', () => {
    expect([...categoryIdsIn(CATS, 4)]).toEqual([4])
  })

  it('หมวดใหญ่ที่ไม่มีลูก = ตัวเองอย่างเดียว', () => {
    expect([...categoryIdsIn(CATS, 2)]).toEqual([2])
  })
})

describe('inCategory', () => {
  it('ทั้งหมด = ผ่านทุกชิ้น รวมสินค้าที่ไม่ระบุหมวด', () => {
    expect(inCategory(CATS, 4, 'all')).toBe(true)
    expect(inCategory(CATS, undefined, 'all')).toBe(true)
  })

  it('สินค้าในหมวดย่อย ต้องโผล่ตอนกรองด้วยหมวดใหญ่', () => {
    expect(inCategory(CATS, 4, 1)).toBe(true)
  })

  it('สินค้าในหมวดใหญ่ ต้องไม่โผล่ตอนกรองด้วยหมวดย่อย', () => {
    expect(inCategory(CATS, 1, 4)).toBe(false)
  })

  it('คนละสาขากันไม่ปน', () => {
    expect(inCategory(CATS, 4, 2)).toBe(false)
    expect(inCategory(CATS, 5, 4)).toBe(false)
  })

  it('สินค้าที่ไม่ระบุหมวด ไม่เข้าหมวดไหนเลย', () => {
    expect(inCategory(CATS, undefined, 1)).toBe(false)
  })
})

describe('pathLabel', () => {
  it('หมวดย่อยแสดงพร้อมหมวดใหญ่', () => {
    expect(pathLabel(CATS, 4)).toBe('เครื่องดื่ม › แอลกอฮอล์')
  })

  it('หมวดใหญ่แสดงชื่อตัวเอง', () => {
    expect(pathLabel(CATS, 1)).toBe('เครื่องดื่ม')
  })

  it('ไม่ระบุหมวด / หมวดที่ถูกลบไปแล้ว → ข้อความว่าง', () => {
    expect(pathLabel(CATS, undefined)).toBe('')
    expect(pathLabel(CATS, 999)).toBe('')
  })

  it('หมวดกำพร้าแสดงชื่อตัวเองเฉยๆ ไม่ค้างชื่อพ่อที่ถูกลบ', () => {
    expect(pathLabel(CATS.filter((c) => c.id !== 1), 4)).toBe('แอลกอฮอล์')
  })
})

describe('flatTree', () => {
  it('หมวดย่อยตามหลังหมวดใหญ่ของตัวเองทันที และเรียงตาม sortOrder', () => {
    expect(flatTree(CATS).map((r) => `${'-'.repeat(r.depth)}${r.cat.name}`)).toEqual([
      'เครื่องดื่ม',
      '-แอลกอฮอล์',
      '-มิกเซอร์',
      '-น้ำ',
      'ขนม',
      'ของใช้',
    ])
  })

  it('ไม่มีหมวดเลย', () => {
    expect(flatTree([])).toEqual([])
  })

  it('ทุกหมวดต้องโผล่ครบ ไม่ตกหล่น', () => {
    expect(flatTree(CATS)).toHaveLength(CATS.length)
  })
})

describe('parseCategoryPath', () => {
  it('ชื่อเดี่ยว = หมวดใหญ่', () => {
    expect(parseCategoryPath('เครื่องดื่ม')).toEqual({ name: 'เครื่องดื่ม' })
  })

  it('รูปแบบที่หน้าสินค้าส่งออกไป (›) อ่านกลับได้', () => {
    expect(parseCategoryPath('เครื่องดื่ม › แอลกอฮอล์')).toEqual({
      parent: 'เครื่องดื่ม',
      name: 'แอลกอฮอล์',
    })
  })

  it('พิมพ์ด้วย > ธรรมดาก็ได้ (คนพิมพ์เองใน Excel)', () => {
    expect(parseCategoryPath('เครื่องดื่ม>น้ำ')).toEqual({ parent: 'เครื่องดื่ม', name: 'น้ำ' })
  })

  /* ชื่อหมวดจริงในระบบมี "/" อยู่ (กาแฟ / ชา) ถ้าใช้ "/" เป็นตัวคั่นด้วย
     หมวดนั้นจะถูกหั่นเป็นสองชั้นทุกครั้งที่นำเข้า */
  it('"/" ไม่ใช่ตัวคั่น — ชื่อหมวดจริงมี / อยู่', () => {
    expect(parseCategoryPath('กาแฟ / ชา')).toEqual({ name: 'กาแฟ / ชา' })
  })

  it('ลึกเกิน 2 ชั้น ยุบเหลือสองชั้นสุดท้าย ไม่ทิ้งทั้งแถว', () => {
    expect(parseCategoryPath('ก › ข › ค')).toEqual({ parent: 'ข', name: 'ค' })
  })

  it('ช่องว่าง / ตัวคั่นลอยๆ → ไม่มีหมวด', () => {
    expect(parseCategoryPath('')).toBeNull()
    expect(parseCategoryPath('   ')).toBeNull()
    expect(parseCategoryPath('›')).toBeNull()
  })

  it('ตัวคั่นค้างท้าย ถือว่าเป็นหมวดใหญ่ชื่อนั้น', () => {
    expect(parseCategoryPath('เครื่องดื่ม › ')).toEqual({ name: 'เครื่องดื่ม' })
  })
})

describe('parentChangeError', () => {
  it('ย้ายขึ้นเป็นหมวดใหญ่ทำได้เสมอ', () => {
    expect(parentChangeError(CATS, 4, undefined)).toBeNull()
  })

  it('ย้ายหมวดใหญ่ที่ไม่มีลูก ไปอยู่ใต้หมวดใหญ่อื่นได้', () => {
    expect(parentChangeError(CATS, 2, 1)).toBeNull()
  })

  it('เป็นพ่อตัวเองไม่ได้', () => {
    expect(parentChangeError(CATS, 1, 1)).toBe('หมวดหมู่เป็นหมวดใหญ่ของตัวเองไม่ได้')
  })

  /* ถ้าปล่อยให้ลึก 3 ชั้น จอชิปในหน้าขายกับ dropdown จะแสดงไม่ไหว
     และการกรองจะต้องไล่ซ้ำหลายชั้นซึ่งไม่ได้ออกแบบไว้ */
  it('เอาไปอยู่ใต้หมวดย่อยไม่ได้ (จะลึก 3 ชั้น)', () => {
    expect(parentChangeError(CATS, 2, 4)).toContain('หมวดย่อยซ้อนหมวดย่อยไม่ได้')
  })

  it('หมวดที่มีลูกอยู่ ย้ายไปเป็นลูกคนอื่นไม่ได้', () => {
    expect(parentChangeError(CATS, 1, 2)).toContain('มีหมวดย่อยอยู่')
  })

  it('เลือกพ่อที่ไม่มีอยู่จริง', () => {
    expect(parentChangeError(CATS, 2, 999)).toBe('ไม่พบหมวดใหญ่ที่เลือก')
  })

  it('หมวดใหม่ (ยังไม่มี id) เลือกพ่อที่เป็นหมวดใหญ่ได้', () => {
    expect(parentChangeError(CATS, undefined, 1)).toBeNull()
  })
})
