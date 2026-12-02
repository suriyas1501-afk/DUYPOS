import type { Category } from '../db/types'

/* =========================================================
   หมวดหมู่ 2 ชั้น — หมวดใหญ่ → หมวดย่อย

   เช่น เครื่องดื่ม → แอลกอฮอล์ / มิกเซอร์ / น้ำ / โปรโมชัน

   กฎทั้งหมดอยู่ในไฟล์นี้ที่เดียว เพราะมีที่กรองสินค้าตามหมวดอยู่หลายจอ
   (หน้าขาย · หน้าสินค้า · ออเดอร์ที่โต๊ะ · เงื่อนไขโปรโมชัน) ถ้าแต่ละจอไล่ parentId เอง
   จะมีจอใดจอหนึ่งลืมนับหมวดย่อย แล้วสินค้าจะ "หายไป" เฉพาะในจอนั้น

   สองกติกาที่ยึดไว้:
   - **ลึกได้ 2 ชั้น** หมวดย่อยเป็นพ่อของใครไม่ได้ ร้านค้าปลีกไม่ต้องการชั้นที่ 3
     และ UI กริด/ชิปรับได้แค่นี้
   - **หมวดกำพร้าต้องไม่หาย** ถ้า parentId ชี้ไปหมวดที่ถูกลบไปแล้ว ให้นับเป็นหมวดใหญ่
     ดีกว่าปล่อยให้หมวดนั้นหลุดหายไปจากทุกจอพร้อมสินค้าที่อยู่ข้างใน
   ========================================================= */

/** ตัวคั่นชั้นในไฟล์ CSV — **ห้ามใช้ "/"** เพราะชื่อหมวดจริงมี เช่น "กาแฟ / ชา" */
const PATH_SEP = /[>›]/

export interface CategoryPath {
  /** ชื่อหมวดใหญ่ — ไม่มี = เป็นหมวดใหญ่เอง */
  parent?: string
  name: string
}

/**
 * อ่านชื่อหมวดจากไฟล์นำเข้า รองรับรูปแบบ "เครื่องดื่ม › แอลกอฮอล์"
 * (รูปแบบเดียวกับที่หน้าสินค้าส่งออก CSV ออกไป — ส่งออกแล้วนำเข้ากลับได้ครบ)
 *
 * ลึกเกิน 2 ชั้นให้ยุบเหลือ 2 ชั้นสุดท้าย ดีกว่าทิ้งทั้งแถว
 */
export function parseCategoryPath(raw: string): CategoryPath | null {
  const parts = raw
    .split(PATH_SEP)
    .map((s) => s.trim())
    .filter((s) => s !== '')
  if (parts.length === 0) return null
  if (parts.length === 1) return { name: parts[0] }
  return { parent: parts[parts.length - 2], name: parts[parts.length - 1] }
}

/** หมวดนี้มีพ่อที่ยังมีอยู่จริงไหม (คืน id ของพ่อ หรือ undefined ถ้าเป็นหมวดใหญ่/กำพร้า) */
export function parentIdOf(cats: Category[], cat: Category): number | undefined {
  if (cat.parentId == null) return undefined
  const parent = cats.find((c) => c.id === cat.parentId)
  // พ่อถูกลบไปแล้ว หรือชี้มาที่ตัวเอง → ถือว่าเป็นหมวดใหญ่
  if (!parent || parent.id === cat.id) return undefined
  return parent.id
}

/** หมวดใหญ่ทั้งหมด (รวมหมวดกำพร้าที่พ่อหายไปแล้ว) */
export const topLevel = (cats: Category[]): Category[] =>
  cats.filter((c) => parentIdOf(cats, c) === undefined)

/** หมวดย่อยของหมวดนี้ */
export const childrenOf = (cats: Category[], parentId: number): Category[] =>
  cats.filter((c) => parentIdOf(cats, c) === parentId)

export const hasChildren = (cats: Category[], id: number): boolean =>
  cats.some((c) => parentIdOf(cats, c) === id)

/**
 * id ของหมวดนี้ + หมวดย่อยทั้งหมด — ตัวที่ใช้กรองสินค้า
 *
 * เลือก "เครื่องดื่ม" ต้องเห็นเบียร์ที่อยู่ในหมวดย่อย "แอลกอฮอล์" ด้วย
 * ไม่งั้นหมวดใหญ่จะกลายเป็นหมวดว่างทันทีที่ย้ายสินค้าลงหมวดย่อย
 */
export function categoryIdsIn(cats: Category[], id: number): Set<number> {
  const ids = new Set<number>([id])
  for (const c of cats) if (c.id != null && parentIdOf(cats, c) === id) ids.add(c.id)
  return ids
}

/** สินค้าชิ้นนี้อยู่ในหมวดที่กรองอยู่ไหม ('all' = ทุกหมวด รวมสินค้าที่ไม่ระบุหมวด) */
export function inCategory(
  cats: Category[],
  productCategoryId: number | undefined,
  filterId: number | 'all',
): boolean {
  if (filterId === 'all') return true
  if (productCategoryId == null) return false
  return categoryIdsIn(cats, filterId).has(productCategoryId)
}

/** ชื่อเต็มพร้อมหมวดใหญ่ เช่น "เครื่องดื่ม › แอลกอฮอล์" (หมวดใหญ่คืนชื่อตัวเอง) */
export function pathLabel(cats: Category[], id: number | undefined): string {
  if (id == null) return ''
  const cat = cats.find((c) => c.id === id)
  if (!cat) return ''
  const pid = parentIdOf(cats, cat)
  if (pid == null) return cat.name
  const parent = cats.find((c) => c.id === pid)
  return parent ? `${parent.name} › ${cat.name}` : cat.name
}

export interface TreeRow {
  cat: Category
  /** 0 = หมวดใหญ่, 1 = หมวดย่อย */
  depth: number
}

/**
 * เรียงเป็นลำดับขั้นสำหรับ dropdown/รายการ — หมวดย่อยตามหลังหมวดใหญ่ของมันทันที
 * เรียงตาม sortOrder ในแต่ละชั้น
 */
export function flatTree(cats: Category[]): TreeRow[] {
  const bySort = (a: Category, b: Category) => a.sortOrder - b.sortOrder
  const rows: TreeRow[] = []
  for (const top of [...topLevel(cats)].sort(bySort)) {
    rows.push({ cat: top, depth: 0 })
    if (top.id == null) continue
    for (const kid of [...childrenOf(cats, top.id)].sort(bySort)) {
      rows.push({ cat: kid, depth: 1 })
    }
  }
  return rows
}

/**
 * ตั้ง `parentId` ของหมวด `childId` เป็น `parentId` ได้ไหม — คืนเหตุผลภาษาไทยถ้าไม่ได้
 *
 * กันสามอย่าง: เป็นพ่อตัวเอง · ย้ายไปอยู่ใต้ลูกตัวเอง (วนลูปจนจอค้าง) ·
 * และทำให้ลึกเกิน 2 ชั้น (เอาหมวดที่มีลูกไปเป็นลูกคนอื่น หรือไปอยู่ใต้หมวดย่อย)
 */
export function parentChangeError(
  cats: Category[],
  childId: number | undefined,
  parentId: number | undefined,
): string | null {
  if (parentId == null) return null // ย้ายขึ้นเป็นหมวดใหญ่ได้เสมอ
  if (childId != null && parentId === childId) return 'หมวดหมู่เป็นหมวดใหญ่ของตัวเองไม่ได้'

  const parent = cats.find((c) => c.id === parentId)
  if (!parent) return 'ไม่พบหมวดใหญ่ที่เลือก'
  if (parentIdOf(cats, parent) != null)
    return `“${parent.name}” เป็นหมวดย่อยอยู่แล้ว — หมวดย่อยซ้อนหมวดย่อยไม่ได้`

  if (childId != null && hasChildren(cats, childId))
    return 'หมวดนี้มีหมวดย่อยอยู่ ย้ายไปเป็นหมวดย่อยของหมวดอื่นไม่ได้ — ย้ายหมวดย่อยออกก่อน'

  return null
}
