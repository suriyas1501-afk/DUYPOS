import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { Link } from 'react-router-dom'
import { useSettings } from '../db/hooks'
import {
  DEFAULT_TABLE_COUNT,
  draftPayStage,
  draftPersistence,
  hasTableDraft,
  tableItemCount,
  useTableOrder,
} from '../stores/tableOrderStore'
import { computeTotals } from '../lib/totals'
import { baht } from '../lib/format'
import { pruneSlipQueue } from '../lib/slipPhoto'
import { ensureCatalogId } from '../lib/catalog'
import {
  TICKET_SCHEMA_VERSION,
  canBillHere,
  getDeviceRole,
  receiveTicket,
} from '../lib/tableOrderIntake'
import { getActor } from '../lib/actor'
import { Button, ConfirmDialog, Icon, Modal, Spinner, toast } from '../components/ui'
import TablePicker from './table/TablePicker'
import ItemPicker from './table/ItemPicker'
import OrderSummary from './table/OrderSummary'
import PayAndSlip from './table/PayAndSlip'

/* =========================================================
   รับออเดอร์ที่โต๊ะ — ขั้นที่ 1-3 ของ TABLE-ORDER-PLAN.md §18

   ขั้นที่แสดงอยู่ derive จาก store ทั้งหมด ไม่เก็บ step แยก
   เพราะดราฟต์ถูก persist ลง localStorage — เปิดแอปใหม่แล้วต้องกลับมา
   ที่ขั้นเดิมได้เอง (iOS ตัดหน้าเว็บทิ้งได้ทุกเมื่อ ดู §12)

      ไม่มี tableLabel          → ขั้นที่ 1 เลือกโต๊ะ
      มี tableLabel, ยังไม่ล็อก  → ขั้นที่ 2 กดรายการ
      ล็อกแล้ว                  → ขั้นที่ 3 สรุปยอด
   ========================================================= */

export default function TableOrder() {
  const settings = useSettings()
  const draft = useTableOrder()
  const {
    tableLabel,
    items,
    locked,
    start,
    changeTable,
    addProduct,
    setQty,
    setNote,
    removeItem,
    lock,
    unlock,
    clear,
    payStarted,
    slipId,
    slipMissingReason,
    payMethod,
    lockedPayable,
    ticketUid,
    startPay,
    backToSummary,
    attachSlip,
    clearSlip,
    setSlipMissing,
    setPayMethod,
    markVerified,
  } = draft

  /**
   * เก็บดราฟต์ลงเครื่องได้ไหม — ต้องอ่านแบบ subscribe เพราะเขียนพลาดกลางทางได้
   * (พื้นที่เครื่องเต็ม / ผู้ใช้ปิดการเก็บข้อมูลเว็บระหว่างใช้งาน)
   */
  const persistOk = useSyncExternalStore(
    draftPersistence.subscribe,
    () => draftPersistence.ok,
    () => true,
  )
  /** เตือนครั้งเดียวในจังหวะที่เพิ่งเขียนพลาด ไม่ใช่แค่แถบนิ่งๆ ที่อ่านข้าม */
  const warnedPersist = useRef(false)
  useEffect(() => {
    if (persistOk || warnedPersist.current) return
    warnedPersist.current = true
    toast.error('เก็บใบสั่งค้างไว้ในเครื่องไม่ได้ — อย่าสลับไปแอปอื่น ให้ทำจนจบทีเดียว')
  }, [persistOk])

  /* ล้างรูปสลิปเก่าออกจากเครื่อง — ยังไม่มีตัวส่งขึ้นคลาวด์ในเฟสนี้
     ถ้าไม่ล้าง รูปจะกองจนพื้นที่เครื่องเต็ม ซึ่งเป็นสาเหตุที่ทำให้เก็บดราฟต์ไม่ได้ */
  /* ให้เครื่องนี้มีรหัสชุดสินค้าของตัวเองไว้ก่อน (ดู src/lib/catalog.ts)
     ต้องมีตั้งแต่ก่อนกดส่ง เพราะใบสั่งพกค่านี้ไปให้เครื่องกลางเทียบ
     เครื่องเดียวที่ทั้งรับออเดอร์และออกบิลจะได้ค่าเดียวกันทั้งสองฝั่งเสมอ */
  useEffect(() => {
    if (settings == null) return
    void ensureCatalogId().catch(() => {
      /* เขียนไม่ได้ก็ยังรับออเดอร์ได้ ด่านจะถูกข้ามเหมือนร้านเครื่องเดียว */
    })
  }, [settings == null])

  useEffect(() => {
    void pruneSlipQueue(settings?.slipKeepDays ?? 90).then((r) => {
      // ลบได้แค่รูปที่ขึ้นคลาวด์แล้ว เฟสนี้ยังไม่มีตัวส่ง จึงต้องเตือนแทนการลบเงียบ
      if (r.unsentOverLimit > 0) {
        toast.error(
          `มีรูปสลิปที่ยังไม่ได้ส่งขึ้นคลาวด์เกินที่เครื่องเก็บได้ ${r.unsentOverLimit} รูป — ให้แจ้งเจ้าของร้าน`,
        )
      }
    })
  }, [settings?.slipKeepDays])

  /**
   * ยอดที่ใช้ทั้งหน้าสรุปและหน้ารับเงิน — **คิดที่เดียวตรงนี้**
   * ถ้าสองหน้าคิดกันเอง ยอดที่อ่านให้ลูกค้ากับยอดที่ฝังใน QR อาจไม่ตรงกัน
   */
  const promos = useLiveQuery(() => db.promotions.toArray(), []) ?? []
  /* ต้องส่งหมวดหมู่เข้า computeTotals ด้วย ไม่งั้นโปรที่ผูกกับหมวดใหญ่จะไม่ถูกคิดบนมือถือ
     แล้วยอดที่กาง QR ให้ลูกค้าจ่ายจะไม่ตรงกับบิลที่เครื่องกลางออก */
  const categories = useLiveQuery(() => db.categories.toArray(), []) ?? []
  const totals = useMemo(
    () =>
      settings
        ? computeTotals({
            items,
            promos,
            settings,
            billDiscountType: 'amount',
            billDiscountValue: 0,
            redeemPoints: 0,
            categories,
          })
        : null,
    [items, promos, settings, categories],
  )

  /* บทบาทของเครื่องนี้ — ยังไม่มีช่องทางส่งข้ามเครื่อง ดังนั้นออกบิลได้เฉพาะเมื่อ
     เครื่องที่รับออเดอร์กับเครื่องที่ออกบิลเป็นเครื่องเดียวกัน (ผู้เขียนบิลคนเดียว) */
  const deviceRole = useLiveQuery(() => getDeviceRole(), [])
  const billGate = canBillHere(deviceRole)
  const [sending, setSending] = useState(false)

  /** ถามครั้งเดียวตอนเข้าหน้า ห้ามเงียบ (§17 ข้อ 2) */
  const asked = useRef(false)
  const [resumeAsk, setResumeAsk] = useState<{ label: string; count: number } | null>(null)
  const [discardAsk, setDiscardAsk] = useState(false)
  /** เปิดหน้าเลือกโต๊ะทั้งที่มีใบสั่งอยู่แล้ว = กำลังย้ายโต๊ะ (ไม่ใช่เริ่มใหม่) */
  const [picking, setPicking] = useState(false)

  useEffect(() => {
    if (asked.current) return
    asked.current = true
    if (hasTableDraft({ tableLabel, items })) {
      setResumeAsk({ label: tableLabel!, count: tableItemCount(items) })
    }
    // ตั้งใจให้รันครั้งเดียวตอน mount — ค่าที่อ่านคือดราฟต์ที่ rehydrate มาแล้ว
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!settings) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner />
      </div>
    )
  }

  if (!settings.tableOrderEnabled) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <span className="rounded-2xl bg-slate-100 p-3 text-slate-400">
          <Icon name="pencil" size={26} />
        </span>
        <div>
          <h2 className="font-medium text-slate-700">ยังไม่ได้เปิดโหมดรับออเดอร์ที่โต๊ะ</h2>
          <p className="mt-1 text-sm text-slate-500">
            เปิดสวิตช์ในหน้าตั้งค่าก่อน แล้วกลับมาที่หน้านี้
          </p>
        </div>
        <Link to="/settings">
          <Button icon="gear">ไปที่หน้าตั้งค่า</Button>
        </Link>
      </div>
    )
  }

  /** ดราฟต์นี้รับเงินไปแล้วหรือยัง — ใช้คุมข้อความและปุ่มที่ทำลายข้อมูล */
  const payStage = draftPayStage({ payStarted, slipId, slipMissingReason, payMethod })

  /**
   * ยืนยันเงินเข้า + ส่งใบสั่งให้ออกบิล (ขั้นที่ 5-6 รวมเป็นปุ่มเดียวตามที่ตกลงไว้ §17)
   *
   * ส่งไม่สำเร็จ = **ห้ามล้างดราฟต์** ต้องคาไว้ให้กดซ้ำได้
   * กดซ้ำไม่เกิดบิล 2 ใบเพราะ ticketUid เป็น primary key ของ orderTickets
   */
  const send = async () => {
    if (sending || !settings || tableLabel == null || ticketUid == null) return
    if (lockedPayable == null) return
    if (!billGate.ok) return
    setSending(true)
    try {
      const res = await receiveTicket(
        {
          ticketUid,
          schemaVersion: TICKET_SCHEMA_VERSION,
          tableLabel,
          items,
          payments: [{ method: payMethod, amount: lockedPayable }],
          // ยอดที่ลูกค้าจ่ายไปจริง = ยอดที่ฝังใน QR ตอนขั้นที่ 4 = ยอดที่ล็อกไว้ขั้นที่ 3
          paidAmount: lockedPayable,
          actor: getActor(),
          // สแตมป์ครั้งเดียว กดซ้ำได้เวลาเดิม (ดูคอมเมนต์ที่ verifiedAt ใน tableOrderStore)
          verifiedAt: markVerified(),
          // ชุดรหัสสินค้าที่คิดยอดนี้ — เครื่องกลางใช้กันการตัดสต็อกผิดตัว
          catalogId: settings.catalogId,
          catalogRev: settings.catalogRev,
          slipId,
          slipMissingReason,
        },
        settings,
        promos,
      )
      if (!res.ok) {
        toast.error(res.reason)
        return
      }
      // ออกบิลแล้วจึงล้างดราฟต์ได้ (รูปสลิปยังอยู่ในเครื่อง ผูกกับบิลผ่าน slipId)
      clear()
      toast.success(
        res.duplicate
          ? `ใบสั่งนี้ออกบิลไปแล้ว — บิล ${res.sale.receiptNo}`
          : `ออกบิล ${res.sale.receiptNo} แล้ว`,
      )
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'ออกบิลไม่สำเร็จ กรุณาลองใหม่')
    } finally {
      setSending(false)
    }
  }

  const discard = () => {
    // **ห้ามลบแถวใน slipQueue** — แถวนั้นพกเลขโต๊ะกับยอดเงินไว้ และในเฟสนี้
    // (ยังไม่มีตัวอัปโหลดขึ้นคลาวด์) มันคือสำเนาเดียวที่บอกได้ว่ารับเงินโต๊ะไหนไปเท่าไร
    // ตาม TABLE-ORDER-PLAN.md §17 ข้อ 3 มันต้องรอด "แม้ใบสั่งหาย" ไม่ใช่ถูกลบไปพร้อมกัน
    // การเก็บกวาดระยะยาวเป็นหน้าที่ของ pruneSlipQueue ตามอายุ
    clear()
    setDiscardAsk(false)
    toast.success(
      payStage === 'paid'
        ? 'ทิ้งใบสั่งแล้ว — รูปสลิปยังเก็บไว้เป็นหลักฐาน'
        : 'ทิ้งใบสั่งแล้ว',
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-100">
      {/* เก็บดราฟต์ลงเครื่องไม่ได้ (Safari โหมดส่วนตัว / เบราว์เซอร์บล็อกข้อมูลเว็บ)
          ต้องเตือน ไม่ใช่ปล่อยให้พนักงานเชื่อว่าปลอดภัยแล้วออเดอร์หายทั้งใบ */}
      {!persistOk && (
        <div className="flex shrink-0 items-start gap-2 bg-rose-50 px-3 py-2.5 text-rose-800 ring-1 ring-rose-200">
          <Icon name="alert" size={16} className="mt-0.5 shrink-0" />
          <div className="text-xs leading-relaxed">
            <span className="font-medium">เครื่องนี้เก็บใบสั่งค้างไว้ไม่ได้</span> —
            ถ้าสลับไปแอปอื่นแล้วกลับมา ใบสั่งอาจหายทั้งใบ ให้ทำจนจบทีเดียว
            (มักเกิดจากเปิดในโหมดส่วนตัว)
          </div>
        </div>
      )}

      {tableLabel == null || picking ? (
        <TablePicker
          tableCount={settings.tableCount ?? DEFAULT_TABLE_COUNT}
          movingFrom={picking ? tableLabel : undefined}
          onPick={(label) => {
            // มีใบสั่งอยู่แล้ว = ย้ายโต๊ะ ต้องเก็บรายการและรหัสใบสั่งเดิมไว้
            if (tableLabel == null) start(label)
            else changeTable(label)
            setPicking(false)
          }}
          onCancel={picking ? () => setPicking(false) : undefined}
        />
      ) : locked && payStarted ? (
        <PayAndSlip
          tableLabel={tableLabel}
          items={items}
          // **ยอดที่ล็อกไว้ตอนขั้นที่ 3 เท่านั้น** ห้ามใช้ยอดที่คิดสดใหม่
          // ไม่งั้นใบสั่งที่ค้างข้ามช่วงโปรโมชันจะกาง QR ยอดใหม่ที่ไม่ตรงกับบิล
          payable={lockedPayable ?? 0}
          settings={settings}
          slipId={slipId}
          slipMissingReason={slipMissingReason}
          onAttachSlip={attachSlip}
          onClearSlip={clearSlip}
          onSetSlipMissing={setSlipMissing}
          payMethod={payMethod}
          onSetPayMethod={setPayMethod}
          // ส่งได้เฉพาะเมื่อเครื่องนี้เป็นเครื่องกลาง และมีหลักฐานการจ่ายแล้ว
          onSend={billGate.ok && payStage === 'paid' ? () => void send() : undefined}
          sendBlockReason={
            !billGate.ok
              ? billGate.reason
              : payStage !== 'paid'
                ? 'ต้องแนบรูปสลิป หรือระบุเหตุผลที่ไม่มีสลิปก่อน'
                : undefined
          }
          sending={sending}
          // มีหลักฐานการจ่ายแล้วห้ามย้อน — ไม่ส่งปุ่มกลับไปให้เลย
          onBack={slipId == null ? backToSummary : undefined}
          onDiscard={() => setDiscardAsk(true)}
        />
      ) : locked && totals ? (
        <OrderSummary
          tableLabel={tableLabel}
          items={items}
          settings={settings}
          totals={totals}
          onBack={unlock}
          onPay={startPay}
          onDiscard={() => setDiscardAsk(true)}
        />
      ) : (
        <ItemPicker
          tableLabel={tableLabel}
          items={items}
          onAdd={addProduct}
          onSetQty={setQty}
          onSetNote={setNote}
          onRemove={removeItem}
          onSummary={() => totals && lock(totals.payable)}
          onChangeTable={() => setPicking(true)}
          onDiscard={() => setDiscardAsk(true)}
        />
      )}

      {/* มีดราฟต์ค้างอยู่ตอนเปิดหน้า — ต้องถาม ไม่ใช่เดาให้ (§17 ข้อ 2)

          ใช้ Modal ไม่ใช่ ConfirmDialog เพราะ ConfirmDialog มีปุ่ม "ยกเลิก" ติดมาด้วย
          ซึ่งในกล่องนี้ให้ผลเหมือนปุ่ม "ทำต่อ" เป๊ะ — ปุ่มที่กดแล้วไม่เกิดอะไร
          ทำให้คนเลิกอ่านกล่องยืนยันทั้งระบบ ที่นี่จึงให้ทางเลือกจริง 2 ทาง
          และ "ทิ้ง" ต้องมาจากการกดปุ่มนั้นตรงๆ เท่านั้น
          (Esc / คลิกพื้นหลัง = ทำต่อ ห้ามลบข้อมูลจากท่าทางที่กดพลาดได้) */}
      <Modal
        open={resumeAsk != null}
        onClose={() => setResumeAsk(null)}
        title="มีใบสั่งค้างอยู่"
        size="sm"
        footer={
          <>
            {/* รับเงินไปแล้วห้ามเสนอปุ่มทิ้งในกล่องนี้ — กล่องนี้เด้งทับหน้ารับเงินได้
                ทุกครั้งที่เปิดแอปใหม่ ถ้ามีปุ่มทิ้งลอยๆ พนักงานจะเข้าใจว่าเป็นออเดอร์
                ที่ยังไม่ได้เก็บเงินแล้วกดทิ้ง = เงินเข้าแล้วแต่ไม่มีบิล
                การทิ้งต้องไปทำที่หน้ารับเงินซึ่งเห็นยอดและสถานะสลิปครบ */}
            {payStage !== 'paid' && (
              <Button
                variant="secondary"
                icon="trash"
                className="text-rose-600"
                onClick={() => {
                  setResumeAsk(null)
                  setDiscardAsk(true)
                }}
              >
                ทิ้งแล้วเริ่มใหม่
              </Button>
            )}
            <Button icon="check" onClick={() => setResumeAsk(null)}>
              ทำต่อ
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-slate-600">
          {resumeAsk
            ? `โต๊ะ ${resumeAsk.label} มี ${resumeAsk.count.toLocaleString('th-TH')} รายการที่ยังไม่ได้ส่ง`
            : ''}
        </p>
        {payStage === 'paid' && (
          <div className="mt-2.5 flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-900 ring-1 ring-amber-200">
            <Icon name="alert" size={15} className="mt-0.5 shrink-0" />
            <span>
              <span className="font-medium">ใบนี้รับเงินไปแล้ว ฿{baht(lockedPayable ?? 0)}</span> —
              {/* เงินสดคือทางที่สามที่ทำให้ payStage เป็น 'paid' โดยไม่มีทั้งสลิปและเหตุผล
                  ถ้าไม่แยกไว้ จะขึ้นว่า "บันทึกว่า undefined" ให้พนักงานอ่าน */}
              {slipId != null
                ? ' มีรูปสลิปแนบอยู่'
                : payMethod === 'cash'
                  ? ' รับเป็นเงินสดที่โต๊ะ'
                  : ` บันทึกว่า ${slipMissingReason}`}{' '}
              ให้กดทำต่อ แล้วจัดการที่หน้ารับเงิน
            </span>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={discardAsk}
        danger
        title="ทิ้งใบสั่งนี้"
        message={
          tableLabel == null
            ? ''
            : payStage === 'paid'
              ? `โต๊ะ ${tableLabel} รับเงินไปแล้ว ฿${baht(lockedPayable ?? 0)} — ทิ้งใบสั่งแล้วจะไม่มีบิลของยอดนี้ในระบบ${slipId != null ? ' (รูปสลิปยังเก็บไว้เป็นหลักฐาน)' : ''} ต้องการทิ้งไหม?`
              : `รายการของโต๊ะ ${tableLabel} จะหายทั้งหมด กู้คืนไม่ได้ ต้องการทิ้งไหม?`
        }
        confirmLabel="ทิ้งใบสั่ง"
        onConfirm={discard}
        onClose={() => setDiscardAsk(false)}
      />
    </div>
  )
}
