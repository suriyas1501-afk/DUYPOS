import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { usePermissions } from '../db/hooks'
import type { Product } from '../db/types'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Input,
  PageHeader,
  Select,
  Spinner,
  Toggle,
  toast,
} from '../components/ui'
import { flatTree, inCategory, pathLabel } from '../lib/categoryTree'
import { baht, dayKey } from '../lib/format'
import { downloadCsv } from '../lib/csv'
import ProductModal from './products/ProductModal'
import StockModal from './products/StockModal'
import CategoryModal from './products/CategoryModal'
import ImportCsvModal, {
  PRODUCT_CSV_HEADER,
  PRODUCT_CSV_SAMPLE,
  productCsvRow,
} from './products/ImportCsvModal'
import { ProductBadges, qty3 } from './products/shared'

type StatusFilter = 'all' | 'active' | 'inactive'

/** ข้อความอธิบายเมื่อปุ่มที่แตะสต็อกถูกปิดไว้ (ตรงกับป้ายสิทธิ์ใน PERMISSION_LABELS.stock) */
const STOCK_PERM_HINT = 'ต้องมีสิทธิ์ “รับของเข้า / ปรับสต็อก / นับสต็อก”'

export default function Products() {
  const products = useLiveQuery(() => db.products.toArray(), [])
  const categories = useLiveQuery(() => db.categories.orderBy('sortOrder').toArray(), [])
  // สิทธิ์ 'products' (เข้าหน้านี้ได้) ไม่ได้แปลว่าแก้สต็อกได้ — การเพิ่ม/ลดสต็อกและนำเข้า CSV
  // เขียนทั้ง products.stock และ stockMoves จึงต้องมีสิทธิ์ 'stock' แยกอีกชั้น
  const { can } = usePermissions()
  const canStock = can('stock')

  const [search, setSearch] = useState('')
  const [catFilter, setCatFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')

  const [productModal, setProductModal] = useState<{ open: boolean; product: Product | null }>({
    open: false,
    product: null,
  })
  const [stockProduct, setStockProduct] = useState<Product | null>(null)
  const [catModalOpen, setCatModalOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)

  const cats = useMemo(() => categories ?? [], [categories])
  /** ชื่อเต็มพร้อมหมวดใหญ่ เช่น "เครื่องดื่ม › น้ำ" — ชื่อหมวดย่อยลอยๆ บอกไม่ได้ว่าอยู่ใต้อะไร */
  const catNames = useMemo(() => {
    const m = new Map<number, string>()
    for (const c of cats) if (c.id != null) m.set(c.id, pathLabel(cats, c.id))
    return m
  }, [cats])

  const filtered = useMemo(() => {
    if (!products) return []
    const q = search.trim().toLowerCase()
    return products
      .filter((p) => {
        if (q && !p.name.toLowerCase().includes(q) && !(p.barcode ?? '').toLowerCase().includes(q))
          return false
        // เลือกหมวดใหญ่ = เห็นสินค้าในหมวดย่อยด้วย
        if (catFilter !== 'all' && !inCategory(cats, p.categoryId, Number(catFilter))) return false
        if (statusFilter === 'active' && !p.active) return false
        if (statusFilter === 'inactive' && p.active) return false
        return true
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'th'))
  }, [products, cats, search, catFilter, statusFilter])

  /* ----- CSV ----- */
  const downloadTemplate = () => {
    downloadCsv('เทมเพลตนำเข้าสินค้า.csv', [[...PRODUCT_CSV_HEADER], ...PRODUCT_CSV_SAMPLE])
    toast.success('ดาวน์โหลดเทมเพลต CSV แล้ว — กรอกข้อมูลแล้วนำเข้ากลับได้เลย')
  }

  const exportProducts = () => {
    if (filtered.length === 0) {
      toast.error('ไม่มีสินค้าที่จะส่งออก')
      return
    }
    downloadCsv(`สินค้า-${dayKey(Date.now())}.csv`, [
      [...PRODUCT_CSV_HEADER],
      ...filtered.map((p) =>
        productCsvRow(p, p.categoryId != null ? (catNames.get(p.categoryId) ?? '') : ''),
      ),
    ])
    toast.success(`ส่งออกสินค้า ${filtered.length} รายการแล้ว`)
  }

  return (
    <div className="h-full overflow-y-auto p-3 md:p-6">
      <PageHeader
        title="สินค้า"
        subtitle={products ? `ทั้งหมด ${products.length} รายการ` : undefined}
        actions={
          <>
            <Button
              variant="secondary"
              icon="download"
              title="ดาวน์โหลดไฟล์ตัวอย่างพร้อมหัวตารางที่ระบบรองรับ"
              onClick={downloadTemplate}
            >
              เทมเพลต CSV
            </Button>
            <Button
              variant="secondary"
              icon="upload"
              title={canStock ? 'เพิ่ม/แก้ไขสินค้าจำนวนมากจากไฟล์ CSV' : STOCK_PERM_HINT}
              disabled={!canStock}
              onClick={() => setImportOpen(true)}
            >
              นำเข้า CSV
            </Button>
            <Button
              variant="secondary"
              icon="download"
              title="ส่งออกรายการสินค้าที่แสดงอยู่เป็นไฟล์ CSV"
              onClick={exportProducts}
            >
              ส่งออกสินค้า CSV
            </Button>
            <Button variant="secondary" icon="tag" onClick={() => setCatModalOpen(true)}>
              จัดการหมวดหมู่
            </Button>
            <Button icon="plus" onClick={() => setProductModal({ open: true, product: null })}>
              เพิ่มสินค้า
            </Button>
          </>
        }
      />

      {/* ===== แถวกรอง ===== */}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative min-w-60 flex-1">
          <Icon
            name="search"
            size={16}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400"
          />
          <Input
            className="pl-9"
            placeholder="ค้นหาชื่อสินค้า หรือบาร์โค้ด…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="w-44">
          <Select value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
            <option value="all">หมวดหมู่: ทั้งหมด</option>
            {flatTree(cats).map(({ cat, depth }) => (
              <option key={cat.id} value={String(cat.id)}>
                {depth > 0 ? `   └ ${cat.name}` : cat.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="w-40">
          <Select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
          >
            <option value="all">สถานะ: ทั้งหมด</option>
            <option value="active">ขายอยู่</option>
            <option value="inactive">ปิดขาย</option>
          </Select>
        </div>
      </div>

      {/* ===== ตารางสินค้า ===== */}
      <Card padded={false}>
        {!products ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : products.length === 0 ? (
          <EmptyState
            icon="box"
            title="ยังไม่มีสินค้า"
            hint="กดปุ่ม “เพิ่มสินค้า” เพื่อเริ่มสร้างรายการสินค้าของร้าน หรือ “นำเข้า CSV” ถ้ามีไฟล์อยู่แล้ว"
          />
        ) : filtered.length === 0 ? (
          <EmptyState icon="search" title="ไม่พบสินค้าตามเงื่อนไข" hint="ลองเปลี่ยนคำค้นหาหรือตัวกรอง" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs text-slate-500">
                  <th className="px-4 py-3 font-medium">สินค้า</th>
                  <th className="px-4 py-3 font-medium">หมวดหมู่</th>
                  <th className="px-4 py-3 text-right font-medium">ราคา</th>
                  <th className="px-4 py-3 text-right font-medium">ต้นทุน</th>
                  <th className="px-4 py-3 text-right font-medium">สต็อก</th>
                  <th className="px-4 py-3 text-center font-medium">เปิดขาย</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => (
                  <tr
                    key={p.id}
                    className="border-b border-slate-50 transition-colors last:border-0 hover:bg-slate-50"
                  >
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-3">
                        {p.image ? (
                          <img
                            src={p.image}
                            alt=""
                            className="h-10 w-10 shrink-0 rounded-lg object-cover"
                          />
                        ) : (
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-sm font-bold text-emerald-600">
                            {p.name.charAt(0)}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate font-medium text-slate-800">{p.name}</span>
                            <ProductBadges p={p} />
                          </div>
                          {p.barcode && (
                            <div className="truncate text-xs text-slate-400">{p.barcode}</div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">
                      {p.categoryId != null ? (catNames.get(p.categoryId) ?? '—') : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold text-slate-800">
                      <div>{baht(p.price)}</div>
                      {p.wholesalePrice != null && p.wholesaleMinQty != null && (
                        <div className="text-xs font-normal text-emerald-600">
                          ส่ง {baht(p.wholesalePrice)} ตั้งแต่ {qty3(p.wholesaleMinQty)} {p.unit}
                        </div>
                      )}
                      {(p.units?.length ?? 0) > 0 && (
                        <div className="text-xs font-normal text-slate-400">
                          {p.units?.map((u) => `${u.name} ${baht(u.price)}`).join(' · ')}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right text-slate-500">{baht(p.cost)}</td>
                    <td className="px-4 py-2.5 text-right">
                      {p.trackStock ? (
                        <span className="inline-flex items-center justify-end gap-1.5">
                          <span
                            className={
                              p.stock <= 0 ||
                              (p.lowStockAt != null && p.stock <= p.lowStockAt)
                                ? 'font-semibold text-rose-600'
                                : 'text-slate-700'
                            }
                          >
                            {qty3(p.stock)}
                          </span>
                          {p.stock <= 0 ? (
                            <Badge color="red">หมด</Badge>
                          ) : p.lowStockAt != null && p.stock <= p.lowStockAt ? (
                            <Badge color="red">ใกล้หมด</Badge>
                          ) : null}
                        </span>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-center">
                      <Toggle
                        checked={p.active}
                        onChange={(v) => {
                          if (p.id != null) void db.products.update(p.id, { active: v })
                        }}
                      />
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          icon="box"
                          title={
                            !canStock
                              ? STOCK_PERM_HINT
                              : p.trackStock
                                ? 'ปรับสต็อก'
                                : 'สินค้านี้ไม่นับสต็อก'
                          }
                          disabled={!p.trackStock || !canStock}
                          onClick={() => setStockProduct(p)}
                        >
                          ปรับสต็อก
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          icon="pencil"
                          title="แก้ไข"
                          onClick={() => setProductModal({ open: true, product: p })}
                        >
                          แก้ไข
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* ===== โมดัล ===== */}
      <ProductModal
        open={productModal.open}
        product={productModal.product}
        onClose={() => setProductModal({ open: false, product: null })}
      />
      <StockModal product={stockProduct} onClose={() => setStockProduct(null)} />
      <CategoryModal open={catModalOpen} onClose={() => setCatModalOpen(false)} />
      <ImportCsvModal
        open={importOpen}
        products={products ?? []}
        categoryNames={(categories ?? []).map((c) => c.name)}
        onClose={() => setImportOpen(false)}
      />
    </div>
  )
}
