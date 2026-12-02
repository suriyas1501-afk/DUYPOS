import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../../db/db'
import type { Category } from '../../db/types'
import {
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  Modal,
  Select,
  toast,
} from '../../components/ui'
import { childrenOf, flatTree, parentChangeError, topLevel } from '../../lib/categoryTree'

/** โมดัลจัดการหมวดหมู่ — หมวดใหญ่ + หมวดย่อย, แก้ชื่อ inline, ย้ายหมวด, ลบ */
export default function CategoryModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const categories = useLiveQuery(() => db.categories.orderBy('sortOrder').toArray(), [])
  const productCounts = useLiveQuery(async () => {
    const counts = new Map<number, number>()
    await db.products.each((p) => {
      if (p.categoryId != null) counts.set(p.categoryId, (counts.get(p.categoryId) ?? 0) + 1)
    })
    return counts
  }, [])

  const [newName, setNewName] = useState('')
  /** '' = เพิ่มเป็นหมวดใหญ่ */
  const [newParent, setNewParent] = useState<string>('')
  const [deleting, setDeleting] = useState<Category | null>(null)

  const cats = useMemo(() => categories ?? [], [categories])
  const rows = useMemo(() => flatTree(cats), [cats])
  const parents = useMemo(() => topLevel(cats), [cats])

  const rename = async (cat: Category, value: string) => {
    if (cat.id == null) return
    const name = value.trim()
    if (!name || name === cat.name) return
    await db.categories.update(cat.id, { name })
    toast.success('เปลี่ยนชื่อหมวดหมู่แล้ว')
  }

  /** ย้ายหมวดไปอยู่ใต้หมวดใหญ่อื่น หรือดึงขึ้นมาเป็นหมวดใหญ่ */
  const move = async (cat: Category, parentValue: string) => {
    if (cat.id == null) return
    const parentId = parentValue === '' ? undefined : Number(parentValue)
    const err = parentChangeError(cats, cat.id, parentId)
    if (err) {
      toast.error(err)
      return
    }
    await db.categories.update(cat.id, { parentId })
    toast.success(
      parentId == null
        ? `“${cat.name}” เป็นหมวดใหญ่แล้ว`
        : `ย้าย “${cat.name}” ไปอยู่ใต้ “${cats.find((c) => c.id === parentId)?.name}” แล้ว`,
    )
  }

  const remove = async (cat: Category) => {
    if (cat.id == null) return
    const id = cat.id
    await db.transaction('rw', db.categories, db.products, async () => {
      // หมวดย่อยของมันไม่ถูกลบตาม — เลื่อนขึ้นมาเป็นหมวดใหญ่แทน
      // (ลบตามทั้งสาขา = สินค้าหลายสิบตัวหลุดหมวดพร้อมกันจากการกดปุ่มเดียว)
      await db.categories.where('parentId').equals(id).modify({ parentId: undefined })
      // สินค้าในหมวดนี้จะกลายเป็น "ไม่ระบุหมวดหมู่"
      await db.products.where('categoryId').equals(id).modify({ categoryId: undefined })
      await db.categories.delete(id)
    })
    toast.success(`ลบหมวดหมู่ “${cat.name}” แล้ว`)
  }

  const add = async () => {
    const name = newName.trim()
    if (!name) {
      toast.error('กรุณากรอกชื่อหมวดหมู่')
      return
    }
    const parentId = newParent === '' ? undefined : Number(newParent)
    const err = parentChangeError(cats, undefined, parentId)
    if (err) {
      toast.error(err)
      return
    }
    // เรียงต่อท้ายในชั้นของตัวเอง — หมวดย่อยนับเฉพาะพี่น้องใต้พ่อเดียวกัน
    const siblings = parentId == null ? topLevel(cats) : childrenOf(cats, parentId)
    const maxOrder = siblings.reduce((m, c) => Math.max(m, c.sortOrder), 0)
    await db.categories.add({ name, sortOrder: maxOrder + 1, parentId })
    setNewName('')
    toast.success(`เพิ่มหมวดหมู่ “${name}” แล้ว`)
  }

  const countOf = (id: number | undefined) => (id != null ? (productCounts?.get(id) ?? 0) : 0)
  /** จำนวนสินค้าที่อยู่ในหมวดย่อยของหมวดนี้ */
  const childCountOf = (id: number | undefined) =>
    id == null ? 0 : childrenOf(cats, id).reduce((s, c) => s + countOf(c.id), 0)

  const deletingCount = countOf(deleting?.id)
  const deletingKids = deleting?.id != null ? childrenOf(cats, deleting.id) : []

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="จัดการหมวดหมู่"
        // กว้างขึ้นเพราะแต่ละแถวมี 4 ช่อง (ชื่อ · หมวดใหญ่ · จำนวนสินค้า · ลบ)
        // ขนาดเดิมบีบจนช่องชื่อหายและปุ่มลบหลุดขอบ
        size="lg"
        footer={
          <Button variant="secondary" onClick={onClose}>
            ปิด
          </Button>
        }
      >
        <div className="space-y-4">
          {/* รายการหมวดหมู่ */}
          {rows.length === 0 ? (
            <EmptyState icon="tag" title="ยังไม่มีหมวดหมู่" hint="เพิ่มหมวดหมู่แรกได้จากช่องด้านล่าง" />
          ) : (
            <div className="space-y-1.5">
              {rows.map(({ cat: c, depth }) => {
                const kids = childCountOf(c.id)
                return (
                  <div
                    key={c.id}
                    className={`flex items-center gap-2 ${depth > 0 ? 'ml-5 border-l-2 border-slate-200 pl-3' : ''}`}
                  >
                    <div className="min-w-0 flex-1">
                      <Input
                        key={`${c.id}-${c.name}`}
                        defaultValue={c.name}
                        className={depth === 0 ? 'font-medium' : ''}
                        onBlur={(e) => void rename(c, e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                        }}
                      />
                    </div>
                    {/* เลือกหมวดใหญ่ได้จากตรงนี้เลย = ย้ายหมวดโดยไม่ต้องลบแล้วสร้างใหม่
                        (ลบแล้วสร้างใหม่ทำให้สินค้าทั้งหมวดหลุดหมวดไปด้วย) */}
                    {/* ครอบด้วย div กว้างคงที่ — Select มี w-full ติดมาในตัว
                        ใส่ w-36 ที่ className ของมันตรงๆ จะถูกทับแล้วกินพื้นที่ช่องชื่อจนหมด */}
                    <div className="w-36 shrink-0">
                      <Select
                        className="text-xs"
                        value={c.parentId != null ? String(c.parentId) : ''}
                        onChange={(e) => void move(c, e.target.value)}
                      >
                        <option value="">— หมวดใหญ่ —</option>
                        {parents
                          .filter((p) => p.id !== c.id)
                          .map((p) => (
                            <option key={p.id} value={String(p.id)}>
                              ใต้ {p.name}
                            </option>
                          ))}
                      </Select>
                    </div>
                    <span className="w-24 shrink-0 text-right text-xs text-slate-400">
                      {countOf(c.id)} สินค้า
                      {kids > 0 && <span className="block text-[10px]">+{kids} ในหมวดย่อย</span>}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon="trash"
                      title="ลบหมวดหมู่"
                      className="text-rose-500 hover:bg-rose-50"
                      onClick={() => setDeleting(c)}
                    />
                  </div>
                )
              })}
            </div>
          )}

          <ul className="space-y-0.5 text-xs leading-relaxed text-slate-400">
            <li>· แก้ชื่อในช่องได้เลย ระบบบันทึกให้เอง · ช่องขวาคือย้ายหมวด</li>
            <li className="font-medium text-slate-500">
              · เลือกหมวดใหญ่ที่หน้าขาย จะเห็นสินค้าในหมวดย่อยทั้งหมดด้วย
            </li>
            <li>· ซ้อนได้ 2 ชั้น — หมวดย่อยมีหมวดย่อยซ้อนอีกไม่ได้</li>
          </ul>

          {/* เพิ่มหมวดใหม่ */}
          <div className="border-t border-slate-100 pt-4">
            <span className="mb-1 block text-sm font-medium text-slate-600">เพิ่มหมวดหมู่ใหม่</span>
            <div className="flex flex-wrap gap-2">
              <Input
                className="min-w-40 flex-1"
                placeholder={newParent === '' ? 'เช่น เครื่องดื่ม' : 'เช่น แอลกอฮอล์'}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void add()
                }}
              />
              <div className="w-52 shrink-0">
                <Select value={newParent} onChange={(e) => setNewParent(e.target.value)}>
                  <option value="">เป็นหมวดใหญ่</option>
                  {parents.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      เป็นหมวดย่อยของ {p.name}
                    </option>
                  ))}
                </Select>
              </div>
              <Button icon="plus" onClick={add}>
                เพิ่ม
              </Button>
            </div>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={deleting != null}
        title="ลบหมวดหมู่"
        message={
          <>
            ต้องการลบหมวดหมู่ <b>“{deleting?.name}”</b> ใช่ไหม?
            {deletingCount > 0 && (
              <>
                <br />
                สินค้า {deletingCount} รายการในหมวดนี้จะกลายเป็น “ไม่ระบุหมวดหมู่”
              </>
            )}
            {deletingKids.length > 0 && (
              <>
                <br />
                หมวดย่อย {deletingKids.length} หมวด ({deletingKids.map((c) => c.name).join(', ')}){' '}
                จะถูกเลื่อนขึ้นมาเป็นหมวดใหญ่ — <b>สินค้าข้างในไม่หาย</b>
              </>
            )}
          </>
        }
        confirmLabel="ลบหมวดหมู่"
        danger
        onConfirm={() => {
          if (deleting) void remove(deleting)
        }}
        onClose={() => setDeleting(null)}
      />
    </>
  )
}
