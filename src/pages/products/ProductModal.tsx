import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../../db/db'
import type { BundleComponent, Product, ProductOption, ProductUnit } from '../../db/types'
import {
  Button,
  ConfirmDialog,
  Field,
  Icon,
  Input,
  Modal,
  Select,
  Toggle,
  toast,
} from '../../components/ui'
import { resizeImage } from '../../lib/image'
import { usePermissions } from '../../db/hooks'
import {
  childrenOf,
  flatTree,
  parentChangeError,
  pathLabel,
  topLevel,
} from '../../lib/categoryTree'
import { baht, r2 } from '../../lib/format'
import { bundleCost, bundleError, bundleStockLeft, isBundle } from '../../lib/bundle'

/* ---------- ร่างข้อมูลในฟอร์ม (เก็บตัวเลขเป็น string เพื่อให้เว้นว่างได้) ---------- */

interface ChoiceDraft {
  label: string
  priceDelta: string
}

interface OptionDraft {
  name: string
  choices: ChoiceDraft[]
}

/** ร่างหน่วยขายเพิ่มเติม / โปรชุด */
interface UnitDraft {
  name: string
  barcode: string
  factor: string
  price: string
  /** แสดงเป็นปุ่มของตัวเองในกริดหน้าขาย */
  showOnGrid: boolean
}

/** ร่างส่วนประกอบของสินค้าแบบชุด */
interface BundleDraft {
  productId: string // '' = ยังไม่เลือก
  qty: string
}

interface FormState {
  name: string
  barcode: string
  categoryId: string // '' = ไม่ระบุ
  price: string
  cost: string
  unit: string
  trackStock: boolean
  stock: string
  lowStockAt: string
  image?: string
  options: OptionDraft[]
  active: boolean
  allowDecimalQty: boolean
  wholesalePrice: string
  wholesaleMinQty: string
  units: UnitDraft[]
  bundle: BundleDraft[]
}

const emptyForm = (): FormState => ({
  name: '',
  barcode: '',
  categoryId: '',
  price: '',
  cost: '',
  unit: 'ชิ้น',
  trackStock: false,
  stock: '0',
  lowStockAt: '5',
  image: undefined,
  options: [],
  active: true,
  allowDecimalQty: false,
  wholesalePrice: '',
  wholesaleMinQty: '',
  units: [],
  bundle: [],
})

const toForm = (p: Product): FormState => ({
  name: p.name,
  barcode: p.barcode ?? '',
  categoryId: p.categoryId != null ? String(p.categoryId) : '',
  price: String(p.price),
  cost: String(p.cost),
  unit: p.unit,
  trackStock: p.trackStock,
  stock: String(p.stock),
  lowStockAt: p.lowStockAt != null ? String(p.lowStockAt) : '',
  image: p.image,
  options: (p.options ?? []).map((g) => ({
    name: g.name,
    choices: g.choices.map((c) => ({ label: c.label, priceDelta: String(c.priceDelta) })),
  })),
  active: p.active,
  allowDecimalQty: p.allowDecimalQty ?? false,
  wholesalePrice: p.wholesalePrice != null ? String(p.wholesalePrice) : '',
  wholesaleMinQty: p.wholesaleMinQty != null ? String(p.wholesaleMinQty) : '',
  units: (p.units ?? []).map((u) => ({
    name: u.name,
    barcode: u.barcode ?? '',
    factor: String(u.factor),
    price: String(u.price),
    showOnGrid: u.showOnGrid === true,
  })),
  bundle: (p.bundleItems ?? []).map((c) => ({
    productId: String(c.productId),
    qty: String(c.qty),
  })),
})

/** แปลงร่างกลุ่มตัวเลือกเป็นข้อมูลจริง (ตัดกลุ่ม/ตัวเลือกที่ว่างทิ้ง) */
const cleanOptions = (drafts: OptionDraft[]): ProductOption[] =>
  drafts
    .map((g) => ({
      name: g.name.trim(),
      choices: g.choices
        .filter((c) => c.label.trim() !== '')
        .map((c) => ({ label: c.label.trim(), priceDelta: r2(Number(c.priceDelta) || 0) })),
    }))
    .filter((g) => g.name !== '' && g.choices.length > 0)

/** แถวหน่วยที่ผู้ใช้เริ่มกรอกแล้ว (แถวว่างล้วนถือว่าไม่ได้ใช้) */
const usedUnitRows = (drafts: UnitDraft[]) =>
  drafts.filter(
    (u) =>
      u.name.trim() !== '' ||
      u.barcode.trim() !== '' ||
      u.factor.trim() !== '' ||
      u.price.trim() !== '',
  )

/* ---------- โมดัลเพิ่ม/แก้ไขสินค้า ---------- */

export default function ProductModal({
  open,
  product,
  preset,
  onClose,
}: {
  open: boolean
  product: Product | null // null = เพิ่มใหม่
  /** ค่าตั้งต้นตอนเพิ่มใหม่ — ใช้เมื่อเปิดมาจากหน้าอื่นที่ผู้ใช้พิมพ์ชื่อ/ยิงบาร์โค้ดไว้แล้ว */
  preset?: { name?: string; barcode?: string }
  /** `saved` มีค่าเฉพาะตอนเพิ่งสร้างสินค้าใหม่สำเร็จ */
  onClose: (saved?: Product) => void
}) {
  const categories = useLiveQuery(() => db.categories.orderBy('sortOrder').toArray(), [])
  // ใช้ตรวจบาร์โค้ดซ้ำกับสินค้าอื่น (รวมบาร์โค้ดของหน่วยเพิ่มเติม)
  const allProducts = useLiveQuery(() => db.products.toArray(), [])

  const [form, setForm] = useState<FormState>(emptyForm)
  const [showNewCat, setShowNewCat] = useState(false)
  const [newCatName, setNewCatName] = useState('')
  /** หมวดใหญ่ของหมวดใหม่ที่กำลังจะสร้าง ('' = สร้างเป็นหมวดใหญ่) */
  const [newCatParent, setNewCatParent] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [saving, setSaving] = useState(false)
  const [catBusy, setCatBusy] = useState(false)
  /** กันกดปุ่มซ้ำ (ดับเบิลคลิกบนจอสัมผัส) — state ยังไม่ทันอัปเดตในเฟรมเดียวกัน */
  const savingRef = useRef(false)
  const catBusyRef = useRef(false)

  const isEdit = product?.id != null
  /** สิทธิ์แตะสต็อก — ใช้กับช่อง "สต็อกเริ่มต้น" ตอนสร้างสินค้าใหม่ (ดูเหตุผลในฟังก์ชัน save) */
  const canStock = usePermissions().can('stock')

  useEffect(() => {
    if (!open) return
    setForm(
      product
        ? toForm(product)
        : { ...emptyForm(), name: preset?.name ?? '', barcode: preset?.barcode ?? '' },
    )
    setShowNewCat(false)
    setNewCatName('')
    setNewCatParent('')
    setConfirmDelete(false)
    setSaving(false)
    setCatBusy(false)
    savingRef.current = false
    catBusyRef.current = false
  }, [open, product])

  /* ----- หมวดหมู่ใหม่แบบกรอกในฟอร์มได้เลย ----- */
  const addNewCategory = async () => {
    if (catBusyRef.current) return
    const name = newCatName.trim()
    if (!name) {
      toast.error('กรุณากรอกชื่อหมวดหมู่')
      return
    }
    const parentId = newCatParent === '' ? undefined : Number(newCatParent)
    const parentErr = parentChangeError(categories ?? [], undefined, parentId)
    if (parentErr) {
      toast.error(parentErr)
      return
    }
    catBusyRef.current = true
    setCatBusy(true)
    try {
      // ตรวจชื่อซ้ำจากข้อมูลสดในทรานแซกชันเดียวกับการเพิ่ม (กันกดซ้ำได้หมวดชื่อเดียวกัน 2 หมวด)
      const id = await db.transaction('rw', db.categories, async () => {
        const rows = await db.categories.toArray()
        // ชื่อซ้ำได้ถ้าอยู่คนละหมวดใหญ่ (เช่น "น้ำ" ใต้เครื่องดื่ม กับ "น้ำ" ใต้ของใช้)
        // จึงต้องเทียบทั้งชื่อและหมวดใหญ่ ไม่ใช่ชื่ออย่างเดียว
        const same = rows.find(
          (c) =>
            c.name.trim().toLowerCase() === name.toLowerCase() &&
            (c.parentId ?? undefined) === parentId,
        )
        if (same?.id != null) return same.id
        // เรียงต่อท้ายในชั้นของตัวเอง
        const siblings = parentId == null ? topLevel(rows) : childrenOf(rows, parentId)
        const maxOrder = siblings.reduce((m, c) => Math.max(m, c.sortOrder), 0)
        return db.categories.add({ name, sortOrder: maxOrder + 1, parentId })
      })
      setForm((f) => ({ ...f, categoryId: String(id) }))
      setNewCatName('')
      setNewCatParent('')
      setShowNewCat(false)
      const parentName = (categories ?? []).find((c) => c.id === parentId)?.name
      toast.success(
        parentName
          ? `เพิ่มหมวดย่อย “${name}” ใต้ “${parentName}” แล้ว`
          : `เพิ่มหมวดหมู่ “${name}” แล้ว`,
      )
    } catch {
      toast.error('เพิ่มหมวดหมู่ไม่สำเร็จ กรุณาลองใหม่')
    } finally {
      catBusyRef.current = false
      setCatBusy(false)
    }
  }

  /* ----- รูปสินค้า ----- */
  const onPickImage = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const dataUrl = await resizeImage(file)
      setForm((f) => ({ ...f, image: dataUrl }))
    } catch {
      toast.error('อ่านไฟล์รูปไม่สำเร็จ')
    }
  }

  /* ----- ตัวแก้ไขกลุ่มตัวเลือก ----- */
  const addGroup = () =>
    setForm((f) => ({
      ...f,
      options: [...f.options, { name: '', choices: [{ label: '', priceDelta: '' }] }],
    }))

  const removeGroup = (gi: number) =>
    setForm((f) => ({ ...f, options: f.options.filter((_, i) => i !== gi) }))

  const setGroupName = (gi: number, name: string) =>
    setForm((f) => ({
      ...f,
      options: f.options.map((g, i) => (i === gi ? { ...g, name } : g)),
    }))

  const addChoice = (gi: number) =>
    setForm((f) => ({
      ...f,
      options: f.options.map((g, i) =>
        i === gi ? { ...g, choices: [...g.choices, { label: '', priceDelta: '' }] } : g,
      ),
    }))

  const removeChoice = (gi: number, ci: number) =>
    setForm((f) => ({
      ...f,
      options: f.options.map((g, i) =>
        i === gi ? { ...g, choices: g.choices.filter((_, j) => j !== ci) } : g,
      ),
    }))

  const setChoice = (gi: number, ci: number, patch: Partial<ChoiceDraft>) =>
    setForm((f) => ({
      ...f,
      options: f.options.map((g, i) =>
        i === gi
          ? { ...g, choices: g.choices.map((c, j) => (j === ci ? { ...c, ...patch } : c)) }
          : g,
      ),
    }))

  /* ----- ตัวแก้ไขหน่วยขายเพิ่มเติม ----- */
  const addUnit = () =>
    setForm((f) => ({
      ...f,
      units: [...f.units, { name: '', barcode: '', factor: '', price: '', showOnGrid: false }],
    }))

  /* ทางลัด "โปรชุด" — กลไกเดียวกับหน่วยแพ็ค/ลังทุกประการ (ขาย 1 ชุดนี้ = ตัดสต็อก factor ชิ้น)
     แยกปุ่มไว้เพราะร้านมองว่าเป็นคนละเรื่องกับ "หน่วย" จึงหาไม่เจอใต้หัวข้อที่พูดถึงแพ็ค/ลัง */
  const addBundle = () =>
    setForm((f) => ({
      ...f,
      units: [
        ...f.units,
        // โปรชุดตั้งใจให้กดขาย จึงขึ้นปุ่มในกริดให้ตั้งแต่แรก
        { name: `โปร 3 ${f.unit.trim() || 'ชิ้น'}`, barcode: '', factor: '3', price: '', showOnGrid: true },
      ],
    }))

  /* ----- สินค้าแบบชุด (ตัดสต็อกหลายตัว) -----
     เลือกเป็นส่วนประกอบได้เฉพาะสินค้าธรรมดา — ชุดซ้อนชุดยังไม่รองรับ
     (ต้องไล่ตัดสต็อกหลายชั้น ซึ่งเอนจินยังไม่ได้ออกแบบไว้) และตัวเองก็เลือกไม่ได้ */
  const bundleChoices = useMemo(
    () =>
      (allProducts ?? [])
        .filter((p) => p.id != null && p.id !== product?.id && !isBundle(p))
        .sort((a, b) => a.name.localeCompare(b.name, 'th')),
    [allProducts, product?.id],
  )

  /** ตัวอย่างต้นทุน/จำนวนชุดที่ขายได้ จากสูตรที่กำลังกรอก */
  const bundlePreview = useMemo(() => {
    const parts = form.bundle
      .filter((c) => c.productId !== '')
      .map((c) => ({ productId: Number(c.productId), qty: Number(c.qty) }))
    const byId = new Map((allProducts ?? []).map((p) => [p.id!, p]))
    return {
      cost: bundleCost(parts, (id) => byId.get(id)?.cost),
      left: bundleStockLeft(parts, (id) => byId.get(id)),
    }
  }, [form.bundle, allProducts])

  const addBundlePart = () =>
    setForm((f) => ({ ...f, bundle: [...f.bundle, { productId: '', qty: '1' }] }))
  const removeBundlePart = (bi: number) =>
    setForm((f) => ({ ...f, bundle: f.bundle.filter((_, i) => i !== bi) }))
  const setBundlePart = (bi: number, patch: Partial<BundleDraft>) =>
    setForm((f) => ({
      ...f,
      bundle: f.bundle.map((c, i) => (i === bi ? { ...c, ...patch } : c)),
    }))

  const removeUnit = (ui: number) =>
    setForm((f) => ({ ...f, units: f.units.filter((_, i) => i !== ui) }))

  const setUnit = (ui: number, patch: Partial<UnitDraft>) =>
    setForm((f) => ({
      ...f,
      units: f.units.map((u, i) => (i === ui ? { ...u, ...patch } : u)),
    }))

  /* ----- บันทึก ----- */
  const save = async () => {
    if (savingRef.current) return
    const name = form.name.trim()
    if (!name) {
      toast.error('กรุณากรอกชื่อสินค้า')
      return
    }
    const price = Number(form.price)
    if (form.price.trim() === '' || Number.isNaN(price) || price < 0) {
      toast.error('ราคาขายต้องเป็นตัวเลขและไม่ติดลบ')
      return
    }
    const cost = Number(form.cost) || 0
    if (cost < 0) {
      toast.error('ต้นทุนต้องไม่ติดลบ')
      return
    }
    /* สต็อกเริ่มต้นตอนสร้างสินค้าใหม่ = การนำของเข้าสต็อกจริง (เขียน stockMoves ด้วย)
       จึงต้องมีสิทธิ์ 'stock' เหมือนหน้ารับของเข้า/ปรับสต็อก ไม่ใช่แค่สิทธิ์ 'products'
       ไม่งั้นพนักงานที่แก้ได้แค่ชื่อ/ราคา จะเสกสต็อกได้ด้วยการ "สร้างสินค้าใหม่พร้อมสต็อก 999" */
    const initStock = Number(form.stock) || 0
    if (!isEdit && form.trackStock && initStock < 0) {
      toast.error('สต็อกเริ่มต้นต้องไม่ติดลบ')
      return
    }
    if (!isEdit && form.trackStock && initStock > 0 && !canStock) {
      toast.error('ไม่มีสิทธิ์ตั้งสต็อกเริ่มต้น — ต้องมีสิทธิ์ "รับของเข้า / ปรับสต็อก / นับสต็อก"')
      return
    }
    const lowRaw = Number(form.lowStockAt)
    const lowStockAt =
      form.trackStock && form.lowStockAt.trim() !== '' && !Number.isNaN(lowRaw) && lowRaw >= 0
        ? lowRaw
        : undefined
    const options = cleanOptions(form.options)

    /* ----- ราคาขายส่ง: กรอกอย่างใดอย่างหนึ่ง = ต้องกรอกทั้งคู่ ----- */
    const wpRaw = form.wholesalePrice.trim()
    const wqRaw = form.wholesaleMinQty.trim()
    let wholesalePrice: number | undefined
    let wholesaleMinQty: number | undefined
    if (wpRaw !== '' || wqRaw !== '') {
      if (wpRaw === '' || wqRaw === '') {
        toast.error('ราคาขายส่ง: ต้องกรอกทั้งราคาและจำนวนขั้นต่ำ (หรือเว้นว่างทั้งคู่)')
        return
      }
      const wp = Number(wpRaw)
      const wq = Number(wqRaw)
      if (!Number.isFinite(wp) || wp <= 0) {
        toast.error('ราคาขายส่งต้องเป็นตัวเลขมากกว่า 0')
        return
      }
      if (!Number.isFinite(wq) || wq <= 0) {
        toast.error('จำนวนขั้นต่ำของราคาขายส่งต้องมากกว่า 0')
        return
      }
      wholesalePrice = r2(wp)
      wholesaleMinQty = r2(wq)
    }

    /* ----- หน่วยขายเพิ่มเติม ----- */
    const unitRows = usedUnitRows(form.units)
    const units: ProductUnit[] = []
    for (let i = 0; i < unitRows.length; i++) {
      const u = unitRows[i]
      const label = `ชุดแถวที่ ${i + 1}`
      const uname = u.name.trim()
      if (!uname) {
        toast.error(`${label}: กรุณากรอกชื่อชุด`)
        return
      }
      const factor = Number(u.factor)
      if (!Number.isInteger(factor) || factor < 2) {
        toast.error(`${label}: ช่อง “ตัดสต็อก” ต้องเป็นจำนวนเต็มตั้งแต่ 2 ขึ้นไป`)
        return
      }
      const uprice = Number(u.price)
      if (!Number.isFinite(uprice) || uprice <= 0) {
        toast.error(`${label}: ราคาต้องเป็นตัวเลขมากกว่า 0`)
        return
      }
      units.push({
        name: uname,
        barcode: u.barcode.trim() || undefined,
        factor,
        price: r2(uprice),
        // เก็บเฉพาะตอนเปิด — ของเดิมที่ไม่เคยตั้งค่านี้จะได้ไม่มีฟิลด์งอกเข้ามาทั้งฐาน
        showOnGrid: u.showOnGrid ? true : undefined,
      })
    }
    /* ----- สินค้าแบบชุด ----- */
    const bundleRows = form.bundle.filter((c) => c.productId !== '' || c.qty.trim() !== '')
    const bundleItems: BundleComponent[] = bundleRows.map((c) => ({
      productId: c.productId === '' ? 0 : Number(c.productId),
      qty: Number(c.qty),
    }))
    const bundleMsg = bundleError(bundleItems, product?.id, (id) =>
      (allProducts ?? []).find((p) => p.id === id)?.name,
    )
    if (bundleMsg) {
      toast.error(bundleMsg)
      return
    }

    if (units.some((u) => u.name === form.unit.trim())) {
      toast.error('ชื่อชุดต้องไม่ซ้ำกับชื่อหน่วยปกติ')
      return
    }
    const unitNames = units.map((u) => u.name)
    const dupUnitName = unitNames.find((n, i) => unitNames.indexOf(n) !== i)
    if (dupUnitName) {
      toast.error(`ชื่อชุด “${dupUnitName}” ซ้ำกัน`)
      return
    }

    /* ----- บาร์โค้ดต้องไม่ซ้ำ (ทั้งในสินค้านี้เองและกับสินค้าอื่น) ----- */
    const mainBarcode = form.barcode.trim()
    const codes = [mainBarcode, ...units.map((u) => u.barcode ?? '')].filter((c) => c !== '')
    const dupCode = codes.find((c, i) => codes.indexOf(c) !== i)
    if (dupCode) {
      toast.error(`บาร์โค้ด ${dupCode} ซ้ำกันเองในสินค้านี้`)
      return
    }
    const others = (allProducts ?? []).filter((p) => p.id !== product?.id)
    for (const c of codes) {
      const clash = others.find(
        (p) => (p.barcode ?? '').trim() === c || (p.units ?? []).some((u) => (u.barcode ?? '').trim() === c),
      )
      if (clash) {
        toast.error(`บาร์โค้ด ${c} ถูกใช้กับสินค้า “${clash.name}” อยู่แล้ว`)
        return
      }
    }

    const data: Product = {
      name,
      barcode: mainBarcode || undefined,
      categoryId: form.categoryId !== '' ? Number(form.categoryId) : undefined,
      price: r2(price),
      cost: r2(cost),
      unit: form.unit.trim() || 'ชิ้น',
      // ตัวชุดไม่มีสต็อกของตัวเอง — ของที่ขายได้คิดจากส่วนประกอบที่เหลือน้อยที่สุด
      // ถ้าปล่อยให้นับสต็อกด้วย จะมีสองแหล่งที่ขัดกันเอง
      trackStock: bundleItems.length > 0 ? false : form.trackStock,
      // เพิ่มใหม่: ใช้สต็อกเริ่มต้น / แก้ไข: ไม่เขียน field นี้ (ดูตอนบันทึกด้านล่าง)
      stock: !isEdit && form.trackStock && bundleItems.length === 0 ? r2(initStock) : 0,
      lowStockAt,
      options: options.length > 0 ? options : undefined,
      image: form.image,
      active: form.active,
      createdAt: product?.createdAt ?? Date.now(),
      allowDecimalQty: form.allowDecimalQty,
      units: units.length > 0 ? units : undefined,
      bundleItems: bundleItems.length > 0 ? bundleItems : undefined,
      wholesalePrice,
      wholesaleMinQty,
    }

    savingRef.current = true
    setSaving(true)
    /* สินค้าที่เพิ่งสร้าง — ส่งกลับให้ผู้เรียกใช้ต่อได้ทันที (หน้ารับของเข้าเอาไปลงเป็นแถวเลย)
       ต้องเป็นค่าที่ "เขียนลงจริงแล้ว" พร้อม id ไม่ใช่ร่างในฟอร์ม */
    let saved: Product | undefined
    try {
      // ตรวจบาร์โค้ดซ้ำอีกครั้งจากข้อมูลสดในทรานแซกชันเดียวกับการเขียน —
      // allProducts มาจาก useLiveQuery ซึ่งยังไม่เห็นแถวที่เพิ่งเพิ่ม (กดซ้ำเร็วๆ จะได้สินค้าซ้ำ)
      const clashName = await db.transaction('rw', db.products, db.stockMoves, async () => {
        const fresh = await db.products.toArray()
        for (const c of codes) {
          const clash = fresh.find(
            (p) =>
              p.id !== product?.id &&
              ((p.barcode ?? '').trim() === c ||
                (p.units ?? []).some((u) => (u.barcode ?? '').trim() === c)),
          )
          if (clash) return `บาร์โค้ด ${c} ถูกใช้กับสินค้า “${clash.name}” อยู่แล้ว`
        }
        if (isEdit && product?.id != null) {
          // อัปเดตเฉพาะฟิลด์จากฟอร์ม ไม่ส่ง stock (ปรับผ่านโมดัลปรับสต็อกเท่านั้น)
          // กันเขียนทับสต็อกที่ถูกตัดจากการขายระหว่างเปิดโมดัลอยู่
          const { stock: _stock, ...fields } = data
          await db.products.update(product.id, fields)
        } else {
          const id = await db.products.add(data)
          saved = { ...data, id }
          if (data.trackStock && data.stock > 0) {
            await db.stockMoves.add({
              productId: id,
              type: 'receive',
              qty: data.stock,
              note: 'สต็อกเริ่มต้น',
              createdAt: Date.now(),
            })
          }
        }
        return ''
      })
      if (clashName) {
        toast.error(clashName)
        return
      }
      toast.success(isEdit ? 'บันทึกสินค้าแล้ว' : 'เพิ่มสินค้าแล้ว')
      onClose(saved)
    } catch {
      toast.error('บันทึกสินค้าไม่สำเร็จ ข้อมูลไม่ถูกแก้ไข กรุณาลองใหม่')
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  /* ----- ลบสินค้า ----- */
  const remove = async () => {
    if (product?.id == null) return
    await db.products.delete(product.id)
    toast.success(`ลบสินค้า “${product.name}” แล้ว`)
    onClose()
  }

  const baseUnitLabel = form.unit.trim() || 'ชิ้น'
  const retailPrice = Number(form.price)
  const wholesaleNum = Number(form.wholesalePrice)
  const wholesaleTooHigh =
    form.wholesalePrice.trim() !== '' &&
    Number.isFinite(wholesaleNum) &&
    Number.isFinite(retailPrice) &&
    form.price.trim() !== '' &&
    wholesaleNum > retailPrice

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={isEdit ? 'แก้ไขสินค้า' : 'เพิ่มสินค้า'}
        size="lg"
        footer={
          <>
            {isEdit && (
              <Button
                variant="danger"
                icon="trash"
                className="mr-auto"
                onClick={() => setConfirmDelete(true)}
              >
                ลบสินค้า
              </Button>
            )}
            <Button variant="secondary" onClick={() => onClose()} disabled={saving}>
              ยกเลิก
            </Button>
            <Button disabled={saving} onClick={() => void save()}>
              {saving ? 'กำลังบันทึก…' : isEdit ? 'บันทึก' : 'เพิ่มสินค้า'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="ชื่อสินค้า *">
            <Input
              autoFocus
              placeholder="เช่น ลาเต้เย็น"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            />
          </Field>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <div className="mb-1 flex items-center justify-between">
                <span className="text-sm font-medium text-slate-600">หมวดหมู่</span>
                <button
                  type="button"
                  className="cursor-pointer text-xs font-medium text-emerald-600 hover:underline"
                  onClick={() => setShowNewCat((s) => !s)}
                >
                  + หมวดใหม่
                </button>
              </div>
              <Select
                value={form.categoryId}
                onChange={(e) => setForm((f) => ({ ...f, categoryId: e.target.value }))}
              >
                <option value="">— ไม่ระบุ —</option>
                {/* หมวดย่อยแสดงเป็นชื่อเต็ม "เครื่องดื่ม › แอลกอฮอล์"
                    ไม่ใช้การเยื้องด้วยขีด เพราะช่องที่ปิดอยู่แสดงได้แค่ข้อความของตัวเลือก
                    ไม่แสดงหัวข้อ — จะเหลือขีดลอยๆ ที่ไม่บอกว่าอยู่ใต้หมวดไหน
                    และชื่อหมวดย่อยซ้ำกันได้ (เช่น "น้ำ" ใต้สองหมวด) ถ้าไม่มีชื่อหมวดใหญ่นำ
                    จะแยกไม่ออกว่าอันไหนเป็นอันไหน */}
                {flatTree(categories ?? []).map(({ cat }) => (
                  <option key={cat.id} value={String(cat.id)}>
                    {pathLabel(categories ?? [], cat.id)}
                  </option>
                ))}
              </Select>
              {showNewCat && (
                /* สร้างหมวดย่อยได้จากตรงนี้เลย — ไม่ต้องปิดหน้าแก้ไขสินค้าออกไป
                   ที่ "จัดการหมวดหมู่" แล้วกลับมาเริ่มกรอกใหม่
                   เรียง "จะไปอยู่ที่ไหน" ก่อน "ชื่ออะไร" เพราะช่องชื่อเปลี่ยนคำใบ้ตามที่เลือก */
                <div className="mt-2 space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/60 p-2.5">
                  <Select
                    value={newCatParent}
                    onChange={(e) => setNewCatParent(e.target.value)}
                  >
                    <option value="">สร้างเป็นหมวดใหญ่</option>
                    {topLevel(categories ?? []).map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        สร้างเป็นหมวดย่อยของ {c.name}
                      </option>
                    ))}
                  </Select>
                  <div className="flex gap-2">
                    <Input
                      autoFocus
                      placeholder={newCatParent === '' ? 'ชื่อหมวดใหญ่ใหม่' : 'ชื่อหมวดย่อยใหม่'}
                      value={newCatName}
                      onChange={(e) => setNewCatName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.repeat) void addNewCategory()
                      }}
                    />
                    <Button
                      variant="secondary"
                      disabled={catBusy || newCatName.trim() === ''}
                      onClick={() => void addNewCategory()}
                    >
                      {catBusy ? '…' : 'เพิ่ม'}
                    </Button>
                  </div>
                </div>
              )}
            </div>
            <Field label="บาร์โค้ด">
              <Input
                placeholder="สแกนหรือพิมพ์บาร์โค้ด"
                value={form.barcode}
                onChange={(e) => setForm((f) => ({ ...f, barcode: e.target.value }))}
              />
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="ราคาขาย (บาท) *">
              <Input
                type="number"
                min={0}
                step="any"
                placeholder="0"
                value={form.price}
                onChange={(e) => setForm((f) => ({ ...f, price: e.target.value }))}
              />
            </Field>
            <Field label="ต้นทุน (บาท)">
              <Input
                type="number"
                min={0}
                step="any"
                placeholder="0"
                value={form.cost}
                onChange={(e) => setForm((f) => ({ ...f, cost: e.target.value }))}
              />
            </Field>
            <Field label="หน่วย">
              <Input
                placeholder="ชิ้น"
                value={form.unit}
                onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))}
              />
            </Field>
          </div>

          {/* ----- ขายเป็นทศนิยม (สินค้าชั่งน้ำหนัก) ----- */}
          <div className="rounded-xl border border-slate-200 p-4">
            <Toggle
              checked={form.allowDecimalQty}
              onChange={(v) => setForm((f) => ({ ...f, allowDecimalQty: v }))}
              label="ขายเป็นทศนิยม (ชั่งน้ำหนัก)"
            />
            <p className="mt-1.5 text-xs text-slate-400">เช่น ผัก ผลไม้ ขาย 0.5 กก.</p>
          </div>

          {/* ----- ราคาขายส่ง ----- */}
          <div className="rounded-xl border border-slate-200 p-4">
            <span className="mb-1 block text-sm font-medium text-slate-600">ราคาขายส่ง</span>
            <p className="mb-3 text-xs text-slate-400">
              ซื้อครบกี่หน่วยขึ้นไปได้ราคานี้ — เว้นว่าง = ไม่ใช้
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="ราคาขายส่ง (บาท)">
                <Input
                  type="number"
                  min={0}
                  step="any"
                  placeholder="เช่น 6"
                  value={form.wholesalePrice}
                  onChange={(e) => setForm((f) => ({ ...f, wholesalePrice: e.target.value }))}
                />
              </Field>
              <Field label={`ซื้อขั้นต่ำ (${baseUnitLabel})`}>
                <Input
                  type="number"
                  min={0}
                  step="any"
                  placeholder="เช่น 12"
                  value={form.wholesaleMinQty}
                  onChange={(e) => setForm((f) => ({ ...f, wholesaleMinQty: e.target.value }))}
                />
              </Field>
            </div>
            {wholesaleTooHigh && (
              <p className="mt-2 flex items-start gap-1.5 text-xs font-medium text-amber-600">
                <Icon name="alert" size={14} className="mt-px" />
                ราคาขายส่ง ({baht(wholesaleNum)}) สูงกว่าราคาปลีก ({baht(retailPrice)}) — ตรวจสอบอีกครั้ง
              </p>
            )}
            {form.wholesalePrice.trim() !== '' &&
              form.wholesaleMinQty.trim() !== '' &&
              !wholesaleTooHigh && (
                <p className="mt-2 text-xs text-slate-500">
                  ซื้อครบ {form.wholesaleMinQty} {baseUnitLabel} ขึ้นไป ใช้ราคา{' '}
                  {baht(wholesaleNum || 0)} บาท/{baseUnitLabel} อัตโนมัติ
                </p>
              )}
          </div>

          {/* ----- สินค้าแบบชุด (ตัดสต็อกหลายตัว) ----- */}
          <div className="rounded-xl border border-slate-200 p-4">
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium text-slate-600">
                ชุดรวมหลายสินค้า (ตัดสต็อกหลายตัว)
              </span>
              <Button variant="secondary" size="sm" icon="plus" onClick={addBundlePart}>
                เพิ่มส่วนประกอบ
              </Button>
            </div>
            <p className="mb-3 text-xs leading-relaxed text-slate-400">
              ขาย 1 ชุดแล้วตัดสต็อกของ <b className="text-slate-500">สินค้าตัวอื่น</b> ตามสูตร —
              เช่น “ชุดมิกเซอร์” ตัดโซดา 4 โค้ก 2 น้ำแข็ง 1 ·
              ต่างจาก “โปรชุด” ด้านล่างที่ตัดสต็อกของสินค้าตัวเดียวกันหลายชิ้น
            </p>

            {form.bundle.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 py-4 text-center text-xs text-slate-400">
                ไม่ใช่สินค้าแบบชุด — ขายแล้วตัดสต็อกของตัวเองตามปกติ
              </div>
            ) : (
              <>
                <div className="space-y-2">
                  {form.bundle.map((c, bi) => (
                    <div key={bi} className="flex items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <Select
                          value={c.productId}
                          onChange={(e) => setBundlePart(bi, { productId: e.target.value })}
                        >
                          <option value="">— เลือกสินค้า —</option>
                          {bundleChoices.map((p) => (
                            <option key={p.id} value={String(p.id)}>
                              {p.name}
                              {p.trackStock ? ` (เหลือ ${baht(p.stock)})` : ' (ไม่นับสต็อก)'}
                            </option>
                          ))}
                        </Select>
                      </div>
                      <div className="w-24 shrink-0">
                        <Input
                          type="number"
                          min={0}
                          step="any"
                          inputMode="decimal"
                          placeholder="จำนวน"
                          title="ใช้กี่หน่วยต่อ 1 ชุด"
                          value={c.qty}
                          onChange={(e) => setBundlePart(bi, { qty: e.target.value })}
                        />
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        icon="trash"
                        title="เอาออกจากชุด"
                        className="text-rose-500 hover:bg-rose-50"
                        onClick={() => removeBundlePart(bi)}
                      />
                    </div>
                  ))}
                </div>

                {/* ตัวเลขสองตัวนี้คือสิ่งที่ผู้ใช้ต้องเห็นก่อนบันทึก:
                    ต้นทุนชุดคิดสดจากส่วนประกอบ (ช่อง "ต้นทุน" ด้านบนไม่ถูกใช้)
                    และขายได้กี่ชุด ซึ่งถูกจำกัดด้วยส่วนประกอบที่เหลือน้อยที่สุด */}
                <div className="mt-3 flex flex-wrap gap-2 text-xs">
                  <span className="rounded-lg bg-emerald-50 px-2.5 py-1.5 text-emerald-700">
                    ต้นทุนชุด <b>฿{baht(bundlePreview.cost)}</b> (คิดจากส่วนประกอบ)
                  </span>
                  <span className="rounded-lg bg-slate-100 px-2.5 py-1.5 text-slate-600">
                    ตอนนี้ขายได้{' '}
                    <b>{bundlePreview.left == null ? '— ' : baht(bundlePreview.left)}</b> ชุด
                  </span>
                </div>
                <p className="mt-2 text-xs text-amber-600">
                  สินค้าแบบชุดจะไม่นับสต็อกของตัวเอง — ของที่ขายได้คิดจากส่วนประกอบให้อัตโนมัติ
                </p>
              </>
            )}
          </div>

          {/* ----- หน่วยขายเพิ่มเติม / โปรชุด ----- */}
          <div className="rounded-xl border border-slate-200 p-4">
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium text-slate-600">
                ขายยกแพ็ค / ยกลัง / โปรชุด
              </span>
              <div className="flex gap-2">
                <Button variant="secondary" size="sm" icon="tag" onClick={addBundle}>
                  เพิ่มโปรชุด
                </Button>
                <Button variant="secondary" size="sm" icon="plus" onClick={addUnit}>
                  เพิ่มหน่วย
                </Button>
              </div>
            </div>
            <p className="mb-3 text-xs leading-relaxed text-slate-400">
              บอกว่า <b className="text-slate-500">ขาย 1 ชุด = ตัดสต็อกกี่ {baseUnitLabel}</b> เช่น
              “โปร 3 {baseUnitLabel} 100 บาท” ตัดสต็อก 3 · ติ๊ก{' '}
              <b className="text-slate-500">ปุ่มหน้าขาย</b> ให้ชุดนั้นมีปุ่มของตัวเองที่หน้าขาย
            </p>
            {form.units.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 py-4 text-center text-xs text-slate-400">
                ยังไม่มีชุด — ขายเป็น {baseUnitLabel} ละ 1 เท่านั้น
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-slate-500">
                      <th className="pb-1.5 font-medium">ชื่อชุด *</th>
                      <th className="pb-1.5 font-medium">บาร์โค้ด</th>
                      <th className="w-32 pb-1.5 font-medium">ตัดสต็อก ({baseUnitLabel}) *</th>
                      <th className="w-28 pb-1.5 font-medium">ราคาทั้งชุด *</th>
                      <th className="w-24 pb-1.5 text-center font-medium">ปุ่มหน้าขาย</th>
                      <th className="w-9 pb-1.5" />
                    </tr>
                  </thead>
                  <tbody>
                    {form.units.map((u, ui) => (
                      <tr key={ui}>
                        <td className="py-1 pr-2">
                          <Input
                            placeholder={`เช่น แพ็ค 6 ${baseUnitLabel} / โปร 3 ${baseUnitLabel}`}
                            value={u.name}
                            onChange={(e) => setUnit(ui, { name: e.target.value })}
                          />
                        </td>
                        <td className="py-1 pr-2">
                          <Input
                            placeholder="ไม่บังคับ"
                            value={u.barcode}
                            onChange={(e) => setUnit(ui, { barcode: e.target.value })}
                          />
                        </td>
                        <td className="py-1 pr-2">
                          <Input
                            type="number"
                            min={2}
                            step={1}
                            placeholder="3"
                            title={`ขาย 1 ชุดนี้ = ตัดสต็อกกี่ ${baseUnitLabel}`}
                            value={u.factor}
                            onChange={(e) => setUnit(ui, { factor: e.target.value })}
                          />
                        </td>
                        <td className="py-1 pr-2">
                          <Input
                            type="number"
                            min={0}
                            step="any"
                            placeholder="0"
                            value={u.price}
                            onChange={(e) => setUnit(ui, { price: e.target.value })}
                          />
                        </td>
                        <td className="py-1 text-center">
                          <input
                            type="checkbox"
                            className="h-4 w-4 cursor-pointer accent-emerald-600"
                            title={`แสดงเป็นปุ่มของตัวเองในหน้าขาย — กดครั้งเดียวลงตะกร้า (ตัดสต็อก ${u.factor || '?'} ${baseUnitLabel})`}
                            checked={u.showOnGrid}
                            onChange={(e) => setUnit(ui, { showOnGrid: e.target.checked })}
                          />
                        </td>
                        <td className="py-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            icon="trash"
                            title="ลบหน่วยนี้"
                            className="text-rose-500 hover:bg-rose-50"
                            onClick={() => removeUnit(ui)}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* ----- สต็อก ----- */}
          <div className="rounded-xl border border-slate-200 p-4">
            <Toggle
              checked={form.trackStock}
              onChange={(v) => setForm((f) => ({ ...f, trackStock: v }))}
              label="นับสต็อกสินค้านี้"
            />
            {form.trackStock && (
              <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
                {isEdit ? (
                  <Field label="สต็อกปัจจุบัน" hint="ปรับได้จากปุ่ม “ปรับสต็อก” ในตารางสินค้า">
                    <Input value={`${product?.stock ?? 0}`} disabled />
                  </Field>
                ) : (
                  <Field
                    label="สต็อกเริ่มต้น"
                    hint={
                      canStock
                        ? undefined
                        : 'ต้องมีสิทธิ์ “รับของเข้า / ปรับสต็อก / นับสต็อก” — สร้างสินค้าไว้ก่อนได้ แล้วให้ผู้มีสิทธิ์รับของเข้า'
                    }
                  >
                    <Input
                      type="number"
                      min={0}
                      step="any"
                      placeholder="0"
                      disabled={!canStock}
                      value={canStock ? form.stock : ''}
                      onChange={(e) => setForm((f) => ({ ...f, stock: e.target.value }))}
                    />
                  </Field>
                )}
                <Field label="จุดแจ้งเตือนใกล้หมด" hint="แสดงป้าย “ใกล้หมด” เมื่อสต็อกเหลือเท่านี้">
                  <Input
                    type="number"
                    min={0}
                    step="any"
                    placeholder="เช่น 5"
                    value={form.lowStockAt}
                    onChange={(e) => setForm((f) => ({ ...f, lowStockAt: e.target.value }))}
                  />
                </Field>
              </div>
            )}
          </div>

          {/* ----- รูปสินค้า ----- */}
          <div>
            <span className="mb-1 block text-sm font-medium text-slate-600">รูปสินค้า</span>
            <div className="flex items-center gap-3">
              {form.image ? (
                <div className="relative">
                  <img
                    src={form.image}
                    alt="รูปสินค้า"
                    className="h-20 w-20 rounded-xl border border-slate-200 object-cover"
                  />
                  <button
                    type="button"
                    title="ลบรูป"
                    className="absolute -top-2 -right-2 cursor-pointer rounded-full bg-rose-600 p-1 text-white shadow hover:bg-rose-700"
                    onClick={() => setForm((f) => ({ ...f, image: undefined }))}
                  >
                    <Icon name="x" size={12} />
                  </button>
                </div>
              ) : (
                <label className="flex h-20 w-20 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-slate-300 text-slate-400 transition-colors hover:border-emerald-400 hover:text-emerald-500">
                  <Icon name="upload" size={20} />
                  <span className="text-[11px]">อัปโหลด</span>
                  <input type="file" accept="image/*" className="hidden" onChange={onPickImage} />
                </label>
              )}
              <p className="text-xs text-slate-400">
                รูปจะถูกย่อเป็นสี่เหลี่ยมจัตุรัสอัตโนมัติ
                <br />
                เพื่อประหยัดพื้นที่จัดเก็บในเครื่อง
              </p>
            </div>
          </div>

          {/* ----- กลุ่มตัวเลือก ----- */}
          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="text-sm font-medium text-slate-600">กลุ่มตัวเลือกสินค้า</span>
              <Button variant="secondary" size="sm" icon="plus" onClick={addGroup}>
                เพิ่มกลุ่ม
              </Button>
            </div>
            <p className="mb-2 text-xs text-slate-400">
              สำหรับร้านกาแฟ เช่น ความหวาน / เพิ่มช็อต (ลูกค้าเลือกได้ 1 ตัวเลือกต่อกลุ่ม)
            </p>
            {form.options.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 py-4 text-center text-xs text-slate-400">
                ยังไม่มีกลุ่มตัวเลือก
              </div>
            ) : (
              <div className="space-y-3">
                {form.options.map((g, gi) => (
                  <div key={gi} className="rounded-xl border border-slate-200 bg-slate-50/50 p-3">
                    <div className="mb-2 flex items-center gap-2">
                      <Input
                        placeholder="ชื่อกลุ่ม เช่น ความหวาน"
                        value={g.name}
                        onChange={(e) => setGroupName(gi, e.target.value)}
                      />
                      <Button
                        variant="ghost"
                        size="sm"
                        icon="trash"
                        title="ลบกลุ่มนี้"
                        onClick={() => removeGroup(gi)}
                      />
                    </div>
                    <div className="space-y-2">
                      {g.choices.map((c, ci) => (
                        <div key={ci} className="flex items-center gap-2">
                          <div className="flex-1">
                            <Input
                              placeholder="ตัวเลือก เช่น หวานน้อย"
                              value={c.label}
                              onChange={(e) => setChoice(gi, ci, { label: e.target.value })}
                            />
                          </div>
                          <div className="w-28">
                            <Input
                              type="number"
                              step="any"
                              placeholder="+บาท"
                              title="ราคาบวกเพิ่ม (บาท)"
                              value={c.priceDelta}
                              onChange={(e) => setChoice(gi, ci, { priceDelta: e.target.value })}
                            />
                          </div>
                          <Button
                            variant="ghost"
                            size="sm"
                            icon="x"
                            title="ลบตัวเลือกนี้"
                            onClick={() => removeChoice(gi, ci)}
                          />
                        </div>
                      ))}
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon="plus"
                      className="mt-2 text-emerald-600"
                      onClick={() => addChoice(gi)}
                    >
                      เพิ่มตัวเลือก
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* ----- สถานะขาย ----- */}
          <div className="rounded-xl border border-slate-200 p-4">
            <Toggle
              checked={form.active}
              onChange={(v) => setForm((f) => ({ ...f, active: v }))}
              label="เปิดขายสินค้านี้"
            />
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmDelete}
        title="ลบสินค้า"
        message={
          <>
            ต้องการลบ <b>“{product?.name}”</b> ออกจากระบบถาวรใช่ไหม?
            <br />
            บิลขายเก่าจะยังแสดงชื่อสินค้านี้ตามเดิม
          </>
        }
        confirmLabel="ลบสินค้า"
        danger
        onConfirm={() => void remove()}
        onClose={() => setConfirmDelete(false)}
      />
    </>
  )
}
