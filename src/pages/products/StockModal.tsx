import { useEffect, useRef, useState } from 'react'
import { db } from '../../db/db'
import { usePermissions } from '../../db/hooks'
import type { Product } from '../../db/types'
import { Button, Field, Input, Modal, toast } from '../../components/ui'
import {
  applyStockEntry,
  moveTypeOf,
  stockEntryError,
  type StockEntryKind,
} from '../../lib/stockEntry'
import { qty3 } from './shared'

const KINDS: { key: StockEntryKind; label: string }[] = [
  { key: 'receive', label: 'รับเข้า' },
  { key: 'set', label: 'ตั้งยอดใหม่' },
  { key: 'adjust', label: 'ปรับปรุง' },
]

const HINT: Record<StockEntryKind, string> = {
  receive: 'จำนวนที่รับเข้า จะถูกบวกเพิ่มในสต็อกเสมอ',
  set: 'กรอกจำนวนที่นับได้จริง ระบบจะคิดส่วนต่างให้เอง — ไม่ต้องคิดเลขลบ',
  adjust: 'ใส่ค่าบวกเพื่อเพิ่ม หรือค่าลบเพื่อตัดออก เช่น -3',
}

const PLACEHOLDER: Record<StockEntryKind, string> = {
  receive: 'เช่น 10',
  set: 'เช่น 7',
  adjust: 'เช่น -3 หรือ 5',
}

const NOTE_PLACEHOLDER: Record<StockEntryKind, string> = {
  receive: 'เช่น รับของจากซัพพลายเออร์',
  set: 'เช่น นับของบนชั้นวาง',
  adjust: 'เช่น ของเสีย / แตกหัก',
}

/** โมดัลปรับสต็อก — เปิดเมื่อ product != null */
export default function StockModal({
  product,
  onClose,
}: {
  product: Product | null
  onClose: () => void
}) {
  const [kind, setKind] = useState<StockEntryKind>('receive')
  const [qty, setQty] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  /** กันกดซ้ำ/Enter ค้าง — state ยังไม่ทันอัปเดตในเฟรมเดียวกัน จึงต้องล็อกด้วย ref */
  const savingRef = useRef(false)
  // ดึง can ที่ระดับคอมโพเนนต์ (ห้ามเรียก hook ในฟังก์ชัน async) แล้วไปตรวจซ้ำใน save()
  const { can } = usePermissions()

  useEffect(() => {
    if (product) {
      setKind('receive')
      setQty('')
      setNote('')
      setSaving(false)
      savingRef.current = false
    }
  }, [product])

  const q = qty.trim() === '' ? NaN : Number(qty)
  const entryError = stockEntryError(kind, q)
  /* ตัวอย่างผลลัพธ์บนหน้าจอ — คิดจากสต็อกที่เห็นตอนนี้เพื่อให้ผู้ใช้เห็นภาพ
     ส่วนตัวเลขที่เขียนจริงถูกคิดใหม่จากสต็อกสดใน save() เสมอ */
  const pre = product && !entryError ? applyStockEntry(kind, q, product.stock) : null

  const save = async () => {
    if (product?.id == null || savingRef.current) return
    // กันสิทธิ์ชั้นที่สอง ณ จุดเขียนฐานข้อมูล — ปุ่มในหน้าสินค้าถูกปิดไว้แล้วก็จริง
    // แต่โมดัลอาจเปิดค้างไว้ตั้งแต่ก่อนสิทธิ์ถูกถอน (สิทธิ์อ่านสดจากตาราง staff ตลอด)
    // หรือถูกกดผ่าน Enter/ช่องทางอื่นในอนาคต จึงต้องตรวจตรงนี้ก่อนแตะ products/stockMoves
    if (!can('stock')) {
      toast.error('ไม่มีสิทธิ์ปรับสต็อก — ต้องมีสิทธิ์ “รับของเข้า / ปรับสต็อก / นับสต็อก”')
      return
    }
    if (entryError) {
      toast.error(entryError)
      return
    }
    const id = product.id
    const name = product.name
    const unit = product.unit
    savingRef.current = true
    setSaving(true)
    try {
      // อ่านสต็อกสดในทรานแซกชัน แล้วคิดส่วนต่างตรงนั้น — ห้ามใช้ค่าจาก snapshot ของ prop
      // (สต็อกอาจถูกตัดจากการขายระหว่างเปิดโมดัลอยู่) โหมด "ตั้งยอดใหม่" สำคัญเป็นพิเศษ
      // เพราะถ้าคิดส่วนต่างจากเลขเก่า ของที่เพิ่งขายไปจะถูกเติมกลับคืนมาเงียบๆ
      const stock = await db.transaction('rw', db.products, db.stockMoves, async () => {
        const p = await db.products.get(id)
        if (!p) throw new Error('ไม่พบสินค้า')
        const { next, delta } = applyStockEntry(kind, q, p.stock)
        if (delta === 0) return next
        await db.products.update(id, { stock: next })
        await db.stockMoves.add({
          productId: id,
          type: moveTypeOf(kind),
          qty: delta,
          note: note.trim() || (kind === 'set' ? 'ตั้งยอดจากการนับ' : undefined),
          createdAt: Date.now(),
        })
        return next
      })
      toast.success(`ปรับสต็อก “${name}” เป็น ${qty3(stock)} ${unit}`)
      onClose()
    } catch {
      toast.error('ปรับสต็อกไม่สำเร็จ ข้อมูลไม่ถูกแก้ไข กรุณาลองใหม่')
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  return (
    <Modal
      open={product != null}
      onClose={onClose}
      title="ปรับสต็อก"
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            ยกเลิก
          </Button>
          <Button disabled={saving} onClick={() => void save()}>
            {saving ? 'กำลังบันทึก…' : 'บันทึก'}
          </Button>
        </>
      }
    >
      {product && (
        <div className="space-y-4">
          {/* ข้อมูลสินค้า */}
          <div className="flex items-center gap-3 rounded-xl bg-slate-50 p-3">
            {product.image ? (
              <img
                src={product.image}
                alt=""
                className="h-11 w-11 shrink-0 rounded-lg object-cover"
              />
            ) : (
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-sm font-bold text-emerald-600">
                {product.name.charAt(0)}
              </div>
            )}
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-slate-800">{product.name}</div>
              <div className="text-xs text-slate-500">
                สต็อกปัจจุบัน: {qty3(product.stock)} {product.unit}
              </div>
            </div>
          </div>

          {/* ประเภทการปรับ */}
          <div>
            <span className="mb-1 block text-sm font-medium text-slate-600">ประเภท</span>
            <div className="grid grid-cols-3 gap-2">
              {KINDS.map((k) => (
                <button
                  key={k.key}
                  type="button"
                  onClick={() => setKind(k.key)}
                  className={`cursor-pointer rounded-xl border px-2 py-2 text-sm font-medium transition-colors ${
                    kind === k.key
                      ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                      : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {k.label}
                </button>
              ))}
            </div>
          </div>

          <Field
            label={kind === 'set' ? `นับได้จริง (${product.unit})` : `จำนวน (${product.unit})`}
            hint={HINT[kind]}
          >
            <Input
              autoFocus
              type="number"
              step="any"
              min={kind === 'adjust' ? undefined : 0}
              placeholder={PLACEHOLDER[kind]}
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.repeat) void save()
              }}
            />
          </Field>

          <Field label="โน้ต">
            <Input
              placeholder={NOTE_PLACEHOLDER[kind]}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>

          {pre != null && (
            <div
              className={`rounded-xl px-4 py-3 text-sm font-medium ${
                pre.next < 0 ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'
              }`}
            >
              สต็อกใหม่: {qty3(pre.next)} {product.unit}
              {/* โหมดตั้งยอดใหม่ต้องโชว์ส่วนต่างที่ระบบคิดให้ ไม่งั้นผู้ใช้ไม่มีทางรู้ว่า
                  ระบบกำลังจะตัดหรือเติมของเท่าไร — ซึ่งคือตัวเลขที่ลงบัญชีสต็อกจริง */}
              {kind === 'set' && pre.delta !== 0 && (
                <span className="font-normal">
                  {' '}
                  ({pre.delta > 0 ? 'เกินระบบ เติมเข้า' : 'ขาดจากระบบ ตัดออก'}{' '}
                  {qty3(Math.abs(pre.delta))} {product.unit})
                </span>
              )}
              {kind === 'set' && pre.delta === 0 && (
                <span className="font-normal"> — ตรงกับระบบพอดี ไม่มีอะไรเปลี่ยน</span>
              )}
              {pre.next < 0 && ' — ติดลบ กรุณาตรวจสอบจำนวนอีกครั้ง'}
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
