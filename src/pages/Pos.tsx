import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import { useNavigate } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { useCurrentShift, useIsPhone, useSettings } from '../db/hooks'
import type { Product, ProductUnit } from '../db/types'
import { useCart } from '../stores/cartStore'
import { useAuth } from '../stores/authStore'
import { computeTotals } from '../lib/totals'
import { baht } from '../lib/format'
import { buildTiles, bundlesLeft } from '../lib/posGrid'
import { bundleStockLeft, isBundle } from '../lib/bundle'
import { childrenOf, inCategory, parentIdOf, topLevel } from '../lib/categoryTree'
import {
  Badge,
  Button,
  EmptyState,
  Icon,
  INPUT_CLS,
  isModalOpen,
  Spinner,
  toast,
} from '../components/ui'
import OptionModal from './pos/OptionModal'
import CustomItemModal from './pos/CustomItemModal'
import CartPanel from './pos/CartPanel'
import PaymentModal from './pos/PaymentModal'

/** เป้าหมายที่จะเปิดโมดัลตัวเลือก (พร้อมหน่วยที่ยิงบาร์โค้ดมา ถ้ามี) */
interface PickTarget {
  p: Product
  unit?: ProductUnit
}

/** ต้องถามรายละเอียดก่อนลงตะกร้าหรือไม่ (ตัวเลือก / หลายหน่วย / ชั่งน้ำหนัก) */
const needsDetail = (p: Product) =>
  (p.options?.length ?? 0) > 0 || (p.units?.length ?? 0) > 0 || !!p.allowDecimalQty

/** ข้อความที่ยิงมาดูเหมือนบาร์โค้ด (ตัวเลขล้วนตั้งแต่ 6 หลัก) ไม่ใช่คำค้นหาที่พนักงานพิมพ์เอง */
const looksLikeBarcode = (s: string) => /^\d{6,}$/.test(s)

/** ค้นบาร์โค้ดในรายการสินค้าที่กำหนด: บาร์โค้ดหลักก่อน แล้วค่อยไล่หาบาร์โค้ดหน่วยย่อย (แพ็ค/ลัง) */
function findCodeIn(list: Product[], code: string): PickTarget | null {
  const main = list.find((p) => (p.barcode ?? '') === code)
  if (main) return { p: main }
  for (const p of list) {
    const u = (p.units ?? []).find((x) => (x.barcode ?? '') === code)
    if (u) return { p, unit: u }
  }
  return null
}

/* ===== ชิปหมวดหมู่ ===== */
function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`shrink-0 cursor-pointer rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${
        active
          ? 'bg-emerald-600 text-white shadow-sm'
          : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
      }`}
    >
      {children}
    </button>
  )
}

/* ===== การ์ดสินค้า ===== */
function ProductCard({
  p,
  cafe,
  onPick,
  bundleLeft,
}: {
  p: Product
  cafe: boolean
  onPick: (p: Product) => void
  /** สินค้าแบบชุด: ขายได้อีกกี่ชุด (null = ไม่รู้/ไม่ใช่ชุด) */
  bundleLeft?: number | null
}) {
  const badgeCls = 'absolute top-1.5 right-1.5 z-10 shadow-sm'
  /* สินค้าแบบชุดไม่มีสต็อกของตัวเอง — ถ้าใช้ p.trackStock ตัดสินใจ มันจะไม่มีวันขึ้น "หมด"
     แล้วพนักงานจะกดขายต่อจนสต็อกส่วนประกอบติดลบโดยไม่มีอะไรเตือน */
  const bundleOut = bundleLeft != null && bundleLeft <= 0
  const stockBadge = bundleLeft != null ? (
    bundleOut ? (
      <Badge color="amber" className={badgeCls}>
        ของไม่พอ
      </Badge>
    ) : (
      <Badge color="slate" className={badgeCls}>
        {baht(bundleLeft)} ชุด
      </Badge>
    )
  ) : p.trackStock ? (
    p.stock <= 0 ? (
      <Badge color="amber" className={badgeCls}>
        หมด
      </Badge>
    ) : p.lowStockAt != null && p.stock <= p.lowStockAt ? (
      <Badge color="red" className={badgeCls}>
        {baht(p.stock)}
      </Badge>
    ) : (
      <Badge color="slate" className={badgeCls}>
        {baht(p.stock)}
      </Badge>
    )
  ) : null

  const multiUnit = (p.units?.length ?? 0) > 0
  const hasWholesale = p.wholesalePrice != null

  return (
    <button
      type="button"
      disabled={bundleOut}
      onClick={() => onPick(p)}
      className={`relative flex flex-col overflow-hidden rounded-2xl border bg-white text-left shadow-sm transition-all ${
        bundleOut
          ? 'cursor-not-allowed border-slate-200 opacity-60'
          : 'cursor-pointer border-slate-200 hover:-translate-y-0.5 hover:border-emerald-300 hover:shadow-md'
      }`}
    >
      {stockBadge}
      <div
        className={`flex w-full items-center justify-center overflow-hidden bg-emerald-50 ${cafe ? 'h-32' : 'h-20'}`}
      >
        {p.image ? (
          <img src={p.image} alt={p.name} className="h-full w-full object-cover" />
        ) : (
          <span className={`font-bold text-emerald-500 ${cafe ? 'text-3xl' : 'text-2xl'}`}>
            {p.name.trim().charAt(0) || '?'}
          </span>
        )}
      </div>
      <div className="flex w-full flex-1 flex-col p-2.5">
        <div
          className={`line-clamp-2 leading-snug font-medium text-slate-700 ${cafe ? 'text-[15px]' : 'text-sm'}`}
        >
          {p.name}
        </div>
        {(multiUnit || hasWholesale) && (
          <div className="mt-1 flex flex-wrap gap-1">
            {multiUnit && (
              <Badge color="blue" className="px-1.5 py-0 text-[10px]">
                หลายหน่วย
              </Badge>
            )}
            {hasWholesale && (
              <Badge color="amber" className="px-1.5 py-0 text-[10px]">
                ราคาส่ง
              </Badge>
            )}
          </div>
        )}
        <div className="mt-auto pt-1 text-sm font-bold text-emerald-700">
          ฿{baht(p.price)}
          {p.allowDecimalQty && (
            <span className="ml-0.5 text-xs font-normal text-slate-400">
              /{(p.unit ?? '').trim() || 'หน่วย'}
            </span>
          )}
        </div>
      </div>
    </button>
  )
}

/**
 * ปุ่มชุด (โปรชุด / แพ็ค) — กดครั้งเดียวลงตะกร้าด้วยหน่วยนั้นเลย
 *
 * หน้าตาต่างจากปุ่มสินค้าชัดเจน (แถบสีเหลืองอำพัน) เพราะมันนั่งอยู่ข้างๆ ปุ่มสินค้าต้นทาง
 * ที่ชื่อคล้ายกัน — ถ้าหน้าตาเหมือนกัน พนักงานจะกดผิดตัวแล้วตัดสต็อกผิดจำนวน
 */
function BundleCard({
  p,
  unit,
  cafe,
  onPick,
}: {
  p: Product
  unit: ProductUnit
  cafe: boolean
  onPick: (p: Product, unit: ProductUnit) => void
}) {
  const left = bundlesLeft(p, unit)
  const soldOut = left != null && left <= 0
  const baseUnit = (p.unit ?? '').trim() || 'หน่วย'

  return (
    <button
      type="button"
      disabled={soldOut}
      onClick={() => onPick(p, unit)}
      className={`relative flex flex-col overflow-hidden rounded-2xl border text-left shadow-sm transition-all ${
        soldOut
          ? 'cursor-not-allowed border-slate-200 bg-slate-50 opacity-60'
          : 'cursor-pointer border-amber-300 bg-amber-50/40 hover:-translate-y-0.5 hover:border-amber-400 hover:shadow-md'
      }`}
    >
      {left != null && (
        <Badge color={soldOut ? 'amber' : 'slate'} className="absolute top-1.5 right-1.5 z-10 shadow-sm">
          {soldOut ? 'ไม่พอขาย' : `${baht(left)} ชุด`}
        </Badge>
      )}
      <div
        className={`flex w-full items-center justify-center overflow-hidden bg-amber-100/70 ${cafe ? 'h-32' : 'h-20'}`}
      >
        {p.image ? (
          <img src={p.image} alt={p.name} className="h-full w-full object-cover" />
        ) : (
          <Icon name="tag" size={cafe ? 34 : 26} className="text-amber-500" />
        )}
      </div>
      <div className="flex w-full flex-1 flex-col p-2.5">
        <div
          className={`line-clamp-2 leading-snug font-semibold text-amber-800 ${cafe ? 'text-[15px]' : 'text-sm'}`}
        >
          {unit.name}
        </div>
        <div className="line-clamp-1 text-[11px] text-slate-500">{p.name}</div>
        {/* บอกผลต่อสต็อกไว้บนปุ่มเลย — คนกดต้องรู้ว่ากดทีเดียวของหายไปกี่ชิ้น */}
        <div className="mt-0.5 text-[11px] text-amber-700">
          = {baht(unit.factor)} {baseUnit}
        </div>
        <div className="mt-auto pt-1 text-sm font-bold text-amber-700">฿{baht(unit.price)}</div>
      </div>
    </button>
  )
}

/* ===== หน้าขายหน้าร้าน ===== */
export default function Pos() {
  const settings = useSettings()
  const cafe = settings.mode === 'cafe'
  const navigate = useNavigate()
  const { shift, loading: shiftLoading } = useCurrentShift()

  const items = useCart((s) => s.items)
  const memberId = useCart((s) => s.memberId)
  const billDiscountType = useCart((s) => s.billDiscountType)
  const billDiscountValue = useCart((s) => s.billDiscountValue)
  const redeemPoints = useCart((s) => s.redeemPoints)
  const couponCode = useCart((s) => s.couponCode)
  const addProduct = useCart((s) => s.addProduct)

  const [search, setSearch] = useState('')
  const [catId, setCatId] = useState<number | 'all'>('all')
  const [optionTarget, setOptionTarget] = useState<PickTarget | null>(null)
  const [customOpen, setCustomOpen] = useState(false)
  const [payOpen, setPayOpen] = useState(false)
  const isPhone = useIsPhone()
  /** มือถือ: ตะกร้าเป็นแผ่นเต็มจอที่เปิด-ปิดได้ ไม่ใช่คอลัมน์ที่อยู่ค้างข้างจอ */
  const [cartOpen, setCartOpen] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)

  const allProducts = useLiveQuery(() => db.products.toArray(), [])
  const categories = useLiveQuery(() => db.categories.orderBy('sortOrder').toArray(), []) ?? []
  const promos = useLiveQuery(() => db.promotions.toArray(), []) ?? []
  const member = useLiveQuery(
    () => (memberId != null ? db.members.get(memberId) : undefined),
    [memberId],
  )

  // คูปองที่ใส่ไว้กับบิลนี้ (null = หาแล้วไม่พบ, undefined = ยังโหลดอยู่)
  const couponRow = useLiveQuery(
    async () =>
      couponCode ? ((await db.coupons.where('code').equals(couponCode).first()) ?? null) : null,
    [couponCode],
  )
  const coupon = couponRow ?? undefined
  const couponLoading = couponCode != null && couponRow === undefined

  const products = useMemo(() => (allProducts ?? []).filter((p) => p.active), [allProducts])

  const filtered = useMemo(() => {
    let list = products
    // เลือกหมวดใหญ่ = เห็นสินค้าในหมวดย่อยด้วย (ดู src/lib/categoryTree.ts)
    if (catId !== 'all') list = list.filter((p) => inCategory(categories, p.categoryId, catId))
    const q = search.trim().toLowerCase()
    if (q)
      list = list.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.barcode ?? '').toLowerCase().includes(q) ||
          (p.units ?? []).some((u) => (u.barcode ?? '').toLowerCase().includes(q)),
      )
    return [...list].sort((a, b) => a.name.localeCompare(b.name, 'th'))
  }, [products, catId, search])

  /** ปุ่มในกริด = สินค้า + ชุดที่ขอให้แสดงเป็นปุ่มแยก (โปรชุด) */
  const tiles = useMemo(() => buildTiles(filtered), [filtered])

  /** สินค้าแบบชุดขายได้อีกกี่ชุด — คิดจากส่วนประกอบที่เหลือน้อยที่สุด */
  const productById = useMemo(() => new Map(products.map((p) => [p.id!, p])), [products])
  const bundleLeftOf = (p: Product): number | null | undefined =>
    isBundle(p) ? bundleStockLeft(p.bundleItems ?? [], (id) => productById.get(id)) : undefined

  /* ----- แถบหมวดหมู่ 2 ชั้น ----- */
  const mainCats = useMemo(() => topLevel(categories), [categories])
  /** หมวดใหญ่ที่กำลังอยู่ — เลือกหมวดย่อยอยู่ก็ยังนับเป็นหมวดใหญ่ของมัน */
  const activeMainId = useMemo(() => {
    if (catId === 'all') return undefined
    const cur = categories.find((c) => c.id === catId)
    return cur ? (parentIdOf(categories, cur) ?? cur.id) : undefined
  }, [categories, catId])
  const subCats = useMemo(
    () => (activeMainId != null ? childrenOf(categories, activeMainId) : []),
    [categories, activeMainId],
  )

  const totals = useMemo(
    () =>
      computeTotals({
        items,
        promos,
        settings,
        billDiscountType,
        billDiscountValue,
        redeemPoints,
        memberPoints: member?.points,
        coupon,
        categories,
      }),
    [
      items,
      promos,
      settings,
      billDiscountType,
      billDiscountValue,
      redeemPoints,
      member,
      coupon,
      categories,
    ],
  )

  /** หยิบสินค้าจากการ์ด: ต้องเลือกหน่วย/ตัวเลือก/น้ำหนัก → เปิดโมดัล / ไม่ต้อง → ลงตะกร้าทันที */
  const pick = (p: Product) => {
    if (needsDetail(p)) setOptionTarget({ p })
    else addProduct(p)
  }

  /**
   * กดปุ่มชุด — หน่วยถูกเลือกมาแล้วจากตัวปุ่ม จึงลงตะกร้าได้เลย
   * ยกเว้นสินค้าที่มีตัวเลือก (หวานน้อย ฯลฯ) ที่ยังต้องถาม — เปิดโมดัลโดยล็อกหน่วยไว้
   * เส้นทางเดียวกับตอนยิงบาร์โค้ดของหน่วยย่อย
   */
  const pickUnit = (p: Product, unit: ProductUnit) => {
    if ((p.options?.length ?? 0) > 0) setOptionTarget({ p, unit })
    else addProduct(p, { unit })
  }

  /** หาสินค้าจากบาร์โค้ด: บาร์โค้ดหลักก่อน แล้วค่อยไล่หาบาร์โค้ดของหน่วยย่อย (แพ็ค/ลัง) */
  const findByBarcode = (code: string): PickTarget | null => findCodeIn(products, code)

  /** Enter ในช่องค้นหา: บาร์โค้ดตรงเป๊ะ → หยิบลงตะกร้า + ล้างช่อง (โฟกัสค้างที่เดิม) */
  const onSearchKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    // มีโมดัลเปิดอยู่ (เช่น เลือกตัวเลือก/ชำระเงิน) → ห้ามรับบาร์โค้ดที่ตกมาถึงช่องนี้
    if (isModalOpen()) return
    const code = search.trim()
    if (!code) return
    const hit = findByBarcode(code)
    if (!hit) {
      // พิมพ์ค้นหาด้วยชื่อ → ปล่อยข้อความไว้ให้ดูผลค้นหาต่อ
      if (!looksLikeBarcode(code)) return
      // ยิงบาร์โค้ดที่ไม่พบ/ปิดขาย → ต้องล้างช่อง ไม่งั้นโค้ดถัดไปจะต่อท้ายกันเป็นข้อความขยะ
      e.preventDefault()
      setSearch('')
      const off = findCodeIn(
        (allProducts ?? []).filter((p) => !p.active),
        code,
      )
      toast.error(
        off
          ? `“${off.p.name}” ถูกปิดขายอยู่ — เปิดขายที่เมนูสินค้าก่อน`
          : `ไม่พบสินค้าของบาร์โค้ด “${code}” — ตรวจบาร์โค้ดอีกครั้ง หรือเพิ่มสินค้าที่เมนูสินค้า`,
      )
      return
    }
    e.preventDefault()
    setSearch('')
    const { p, unit } = hit
    if ((p.options?.length ?? 0) > 0) {
      // มีตัวเลือก → เปิดโมดัล (ล็อกหน่วยที่ยิงมา ถ้ายิงบาร์โค้ดหน่วยย่อย)
      setOptionTarget({ p, unit })
    } else if (unit) {
      addProduct(p, { unit })
    } else if (p.allowDecimalQty) {
      // สินค้าชั่งน้ำหนัก → ต้องกรอกน้ำหนักก่อน
      setOptionTarget({ p })
    } else {
      addProduct(p)
    }
  }

  // F9 = เปิดชำระเงิน (เมื่อตะกร้าไม่ว่าง)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F9') {
        // มีโมดัลเปิดอยู่ → ปล่อยให้โมดัลนั้นทำงานต่อ ห้ามเปิดโมดัลชำระเงินซ้อนทับ
        if (isModalOpen()) return
        // หน้าจอถูกล็อกอยู่ (ฉากล็อกทับอยู่ด้านหน้า) — คีย์ลัดต้องไม่ทำงาน
        if (useAuth.getState().locked) return
        e.preventDefault()
        if (useCart.getState().items.length > 0) setPayOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  /** จบการขาย: เคลียร์ตะกร้า ปิดโมดัล และกลับไปโฟกัสช่องค้นหา */
  const finishSale = () => {
    useCart.getState().clear()
    setPayOpen(false)
    // ขายจบแล้วต้องกลับไปหน้าเลือกสินค้าเอง ไม่ใช่ค้างอยู่ที่ตะกร้าเปล่า
    setCartOpen(false)
    setTimeout(() => searchRef.current?.focus(), 50)
  }

  return (
    <div className="flex h-full">
      {/* ===== ฝั่งซ้าย: เลือกสินค้า ===== */}
      <section className="flex min-w-0 flex-1 flex-col gap-3 bg-slate-100 p-3 md:p-4">
        {/* เตือนเมื่อตั้งค่าให้ต้องเปิดกะก่อนขาย แต่ยังไม่มีกะเปิดอยู่ (finalizeSale จะปฏิเสธการปิดบิล) */}
        {settings.shiftEnabled && settings.requireShiftToSell && !shift && !shiftLoading && (
          <div className="flex shrink-0 items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">
            <Icon name="alert" size={16} className="shrink-0 text-amber-600" />
            <span className="flex-1">ยังไม่ได้เปิดกะ — ปิดบิลไม่ได้จนกว่าจะเปิดกะ</span>
            <Button size="sm" variant="secondary" icon="clock" onClick={() => navigate('/shift')}>
              ไปเปิดกะ
            </Button>
          </div>
        )}

        {/* ค้นหา + รายการกำหนดเอง */}
        <div className="flex shrink-0 items-center gap-2">
          <div className="relative flex-1">
            <Icon
              name="search"
              size={16}
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400"
            />
            <input
              ref={searchRef}
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={onSearchKeyDown}
              placeholder="พิมพ์ชื่อสินค้าเพื่อค้นหา หรือยิงบาร์โค้ด…"
              className={`${INPUT_CLS} pl-9`}
            />
          </div>
          <Button variant="secondary" size="sm" icon="plus" onClick={() => setCustomOpen(true)}>
            รายการกำหนดเอง
          </Button>
        </div>

        {/* ชิปหมวดใหญ่ */}
        <div className="flex shrink-0 gap-2 overflow-x-auto pb-0.5">
          <Chip active={catId === 'all'} onClick={() => setCatId('all')}>
            ทั้งหมด
          </Chip>
          {mainCats.map((c) => (
            // หมวดใหญ่ติดไฟเมื่อเลือกตัวมันเองหรือหมวดย่อยของมัน — ไม่งั้นพอกดหมวดย่อย
            // แถวบนจะดับหมด แล้วคนมองไม่ออกว่าตัวเองอยู่ใต้หมวดใหญ่ไหน
            <Chip key={c.id} active={activeMainId === c.id} onClick={() => setCatId(c.id!)}>
              {c.name}
            </Chip>
          ))}
        </div>

        {/* ชิปหมวดย่อย — โผล่เฉพาะตอนที่หมวดใหญ่ที่เลือกอยู่มีหมวดย่อย */}
        {subCats.length > 0 && (
          <div className="flex shrink-0 gap-2 overflow-x-auto pb-0.5">
            <Chip active={catId === activeMainId} onClick={() => setCatId(activeMainId!)}>
              ทั้งหมดใน {mainCats.find((c) => c.id === activeMainId)?.name}
            </Chip>
            {subCats.map((c) => (
              <Chip key={c.id} active={catId === c.id} onClick={() => setCatId(c.id!)}>
                {c.name}
              </Chip>
            ))}
          </div>
        )}

        {/* กริดสินค้า */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {!allProducts ? (
            <div className="flex justify-center py-16">
              <Spinner />
            </div>
          ) : filtered.length === 0 ? (
            <EmptyState
              icon="box"
              title="ไม่พบสินค้า"
              hint="ลองเปลี่ยนคำค้นหา เลือกหมวดอื่น หรือเพิ่มสินค้าที่เมนูสินค้า"
            />
          ) : (
            <div
              className={`grid gap-3 ${
                cafe
                  ? 'grid-cols-[repeat(auto-fill,minmax(170px,1fr))]'
                  : 'grid-cols-[repeat(auto-fill,minmax(140px,1fr))]'
              }`}
            >
              {tiles.map((t) =>
                t.unit ? (
                  <BundleCard
                    key={t.key}
                    p={t.p}
                    unit={t.unit}
                    cafe={cafe}
                    onPick={pickUnit}
                  />
                ) : (
                  <ProductCard
                    key={t.key}
                    p={t.p}
                    cafe={cafe}
                    onPick={pick}
                    bundleLeft={bundleLeftOf(t.p)}
                  />
                ),
              )}
            </div>
          )}
        </div>

        {/* แถบตะกร้าของมือถือ — จอ 390px วางตะกร้าไว้ข้างๆ ไม่ได้ (ตะกร้ากว้าง 380px
            จะไม่เหลือที่ให้กริดสินค้าเลย) จึงยุบเป็นแถบล่างแล้วกางเป็นแผ่นเต็มจอแทน */}
        {isPhone && (
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setCartOpen(true)}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-left"
            >
              <span className="relative shrink-0 text-slate-500">
                <Icon name="cart" size={20} />
                {items.length > 0 && (
                  <span className="absolute -top-1.5 -right-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-600 px-1 text-[10px] font-bold text-white">
                    {items.length}
                  </span>
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[11px] text-slate-400">
                  {items.length > 0 ? 'ดูตะกร้า / แก้ไข' : 'ตะกร้าว่าง'}
                </span>
                <span className="block truncate text-sm font-bold text-slate-800">
                  ฿{baht(totals.payable)}
                </span>
              </span>
            </button>
            <Button
              size="lg"
              icon="cash"
              disabled={items.length === 0}
              onClick={() => setPayOpen(true)}
              className="shrink-0"
            >
              ชำระเงิน
            </Button>
          </div>
        )}
      </section>

      {/* ===== ตะกร้า ===== */}
      {isPhone ? (
        cartOpen && (
          <div className="fixed inset-0 z-40 flex flex-col bg-white">
            <div className="flex shrink-0 items-center gap-1 border-b border-slate-200 px-2 py-2">
              <button
                type="button"
                onClick={() => setCartOpen(false)}
                aria-label="กลับไปเลือกสินค้า"
                className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100"
              >
                <Icon name="chevronleft" size={20} />
              </button>
              <span className="text-sm font-bold text-slate-800">ตะกร้า</span>
            </div>
            <div className="flex min-h-0 flex-1">
              <CartPanel
                settings={settings}
                totals={totals}
                member={member}
                coupon={coupon}
                couponLoading={couponLoading}
                onCheckout={() => {
                  if (items.length > 0) setPayOpen(true)
                }}
              />
            </div>
          </div>
        )
      ) : (
        <CartPanel
          settings={settings}
          totals={totals}
          member={member}
          coupon={coupon}
          couponLoading={couponLoading}
          onCheckout={() => {
            if (items.length > 0) setPayOpen(true)
          }}
        />
      )}

      {/* ===== โมดัล ===== */}
      {optionTarget && (
        <OptionModal
          key={`${optionTarget.p.id}|${optionTarget.unit?.name ?? ''}`}
          product={optionTarget.p}
          lockedUnit={optionTarget.unit}
          onClose={() => setOptionTarget(null)}
        />
      )}
      <CustomItemModal open={customOpen} onClose={() => setCustomOpen(false)} />
      <PaymentModal
        open={payOpen}
        totals={totals}
        settings={settings}
        coupon={coupon}
        onClose={() => setPayOpen(false)}
        onDone={finishSale}
      />
    </div>
  )
}
