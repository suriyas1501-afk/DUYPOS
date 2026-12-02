/** ดาวน์โหลดไฟล์ CSV (ใส่ BOM ให้ Excel อ่านภาษาไทยถูกต้อง) */
export function downloadCsv(filename: string, rows: (string | number)[][]) {
  const escapeCell = (v: string | number) => {
    const s = String(v)
    return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
  }
  const BOM = String.fromCharCode(0xfeff)
  const csv = BOM + rows.map((r) => r.map(escapeCell).join(',')).join('\r\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

/* =========================================================
   ตัวคั่นคอลัมน์ — ต้องเดาเอง ห้ามสมมติว่าเป็นจุลภาคเสมอ

   ของจริงที่ร้านส่งเข้ามามี 3 แบบ:
     ","  ไฟล์ CSV มาตรฐาน
     ";"  Excel บนเครื่องที่ตั้งภูมิภาคใช้ , เป็นจุดทศนิยม จึงเลี่ยงไปใช้ ;
     TAB  "คัดลอกจาก Excel แล้ววาง" — คลิปบอร์ดของ Excel เป็นแท็บเสมอ
   ถ้าเดาผิด ทั้งบรรทัดจะกลายเป็นคอลัมน์เดียว แล้วไปโผล่เป็น
   "ไม่พบคอลัมน์ชื่อสินค้า" ซึ่งไม่ได้บอกผู้ใช้เลยว่าปัญหาอยู่ที่ตัวคั่น
   ========================================================= */

const DELIMITERS = [',', ';', '\t'] as const
export type CsvDelimiter = (typeof DELIMITERS)[number]

/**
 * เดาตัวคั่นจากบรรทัดแรกที่มีข้อมูล (นับเฉพาะตัวที่อยู่นอกเครื่องหมายคำพูด)
 * เสมอกันหรือไม่เจอเลย → จุลภาค (ไฟล์คอลัมน์เดียวก็ยังอ่านได้ถูก)
 */
export function detectDelimiter(text: string): CsvDelimiter {
  const src = text.replace(/^﻿/, '')
  const count: Record<string, number> = { ',': 0, ';': 0, '\t': 0 }
  let inQuotes = false
  let seenContent = false

  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') i++
        else inQuotes = false
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
      seenContent = true
      continue
    }
    if (ch === '\n' || ch === '\r') {
      // บรรทัดว่างนำหน้า (ไฟล์ที่ Excel แถมมา) ยังไม่นับว่าจบบรรทัดแรก
      if (seenContent) break
      continue
    }
    if (ch in count) count[ch]++
    else if (ch.trim() !== '') seenContent = true
  }

  let best: CsvDelimiter = ','
  for (const d of DELIMITERS) if (count[d] > count[best]) best = d
  return best
}

/**
 * แปลงข้อความ CSV เป็นตาราง (รองรับเซลล์ในเครื่องหมายคำพูด, ขึ้นบรรทัดในเซลล์, BOM, CRLF)
 * ใช้กับการนำเข้าสินค้าจากไฟล์ CSV/Excel และข้อมูลที่คัดลอกมาวางจาก Excel
 *
 * `delimiter` ไม่ระบุ = เดาจากบรรทัดแรกให้เอง
 */
export function parseCsv(text: string, delimiter?: CsvDelimiter): string[][] {
  const src = text.replace(/^﻿/, '')
  const sep = delimiter ?? detectDelimiter(src)
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false

  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"'
          i++
        } else inQuotes = false
      } else cell += ch
      continue
    }
    if (ch === '"') inQuotes = true
    else if (ch === sep) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(cell)
      cell = ''
      if (row.some((c) => c.trim() !== '')) rows.push(row)
      row = []
    } else cell += ch
  }
  row.push(cell)
  if (row.some((c) => c.trim() !== '')) rows.push(row)
  return rows.map((r) => r.map((c) => c.trim()))
}
