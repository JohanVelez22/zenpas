/**
 * Lectura de documentos (solo lectura, nunca escribe): PDF, Word (.docx), Excel (.xlsx) y texto plano.
 *
 * Seguridad:
 * - Solo se leen archivos regulares con extensiones conocidas y por debajo de un tamaño máximo.
 * - Se rechazan rutas de red (\\servidor\recurso) y de dispositivo (\\.\, \\?\): abrir una ruta UNC
 *   haría que Windows enviara las credenciales del usuario a un servidor ajeno.
 * - El texto devuelto se acota para no desbordar el contexto del modelo.
 */
import { readFile, stat } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, normalize, resolve } from 'node:path'
import type { Entorno } from '../herramientas/tipos'

export type RutasUsuario = Entorno['rutas']

export const MAX_BYTES_DOCUMENTO = 25 * 1024 * 1024
export const MAX_CARACTERES_DOCUMENTO = 12_000
/** máximo de filas y columnas por hoja de cálculo */
const MAX_FILAS_HOJA = 400
const MAX_COLUMNAS_HOJA = 40
const MAX_CELDA = 200

export const EXTENSIONES_TEXTO = ['.txt', '.md', '.markdown', '.csv', '.tsv', '.json', '.log', '.xml', '.yaml', '.yml', '.ini', '.html', '.htm']
export const EXTENSIONES_DOCUMENTO = ['.pdf', '.docx', '.xlsx', ...EXTENSIONES_TEXTO]

export class ErrorDocumento extends Error {
  constructor(mensaje: string) {
    super(mensaje)
    this.name = 'ErrorDocumento'
  }
}

/* ───────────────────────── Rutas ───────────────────────── */

/** true si la ruta es de red o de dispositivo (no se permite). */
export function esRutaRedODispositivo(ruta: string): boolean {
  const r = ruta.replace(/\//g, '\\')
  return r.startsWith('\\\\') || /^[a-z][a-z0-9+.-]+:\/\//i.test(ruta)
}

/** Quita comillas envolventes y espacios que a veces añade el modelo. */
function limpiarRuta(ruta: string): string {
  let r = String(ruta ?? '').trim().replace(/\0/g, '')
  if ((r.startsWith('"') && r.endsWith('"')) || (r.startsWith("'") && r.endsWith("'"))) r = r.slice(1, -1).trim()
  if (/^file:\/\//i.test(r)) {
    try {
      r = decodeURIComponent(new URL(r).pathname).replace(/^\/([a-z]:)/i, '$1')
    } catch {
      /* se queda como está y fallará más abajo */
    }
  }
  return r
}

async function esArchivo(ruta: string): Promise<boolean> {
  try {
    return (await stat(ruta)).isFile()
  } catch {
    return false
  }
}

/** Alias de carpetas del usuario en español e inglés: "Escritorio/notas.txt", "Downloads\\a.pdf"… */
function aliasCarpeta(primero: string, rutas: RutasUsuario): string | null {
  const p = primero.toLowerCase()
  if (['documentos', 'documents', 'mis documentos'].includes(p)) return rutas.documentos
  if (['escritorio', 'desktop'].includes(p)) return rutas.escritorio
  if (['descargas', 'downloads'].includes(p)) return rutas.descargas
  if (['imágenes', 'imagenes', 'pictures', 'mis imágenes'].includes(p)) return rutas.imagenes
  return null
}

/**
 * Resuelve una ruta dada por el usuario o el modelo:
 * - absoluta → tal cual;
 * - "~/..." → carpeta de inicio;
 * - "Escritorio/x.pdf" → carpeta conocida;
 * - relativa → se busca en Documentos, Escritorio, Descargas, Imágenes e inicio (en ese orden).
 * Lanza ErrorDocumento con un mensaje claro si no existe.
 */
export async function resolverRutaUsuario(ruta: string, rutas: RutasUsuario): Promise<string> {
  const r = limpiarRuta(ruta)
  if (!r) throw new ErrorDocumento('Indica la ruta o el nombre del archivo.')
  if (esRutaRedODispositivo(r)) throw new ErrorDocumento('Por seguridad no se leen archivos de rutas de red ni de dispositivos.')

  const candidatos: string[] = []
  if (r === '~' || /^~[\\/]/.test(r)) {
    candidatos.push(join(rutas.inicio, r.slice(1)))
  } else if (isAbsolute(r) || /^[a-z]:[\\/]/i.test(r)) {
    candidatos.push(normalize(r))
  } else {
    const partes = r.split(/[\\/]+/)
    const alias = partes.length > 1 ? aliasCarpeta(partes[0]!, rutas) : null
    if (alias) candidatos.push(join(alias, ...partes.slice(1)))
    for (const base of [rutas.documentos, rutas.escritorio, rutas.descargas, rutas.imagenes, rutas.inicio]) {
      candidatos.push(resolve(base, r))
    }
  }
  for (const c of candidatos) {
    if (esRutaRedODispositivo(c)) continue
    if (await esArchivo(c)) return c
  }
  const nombre = basename(r)
  throw new ErrorDocumento(
    isAbsolute(r) || /^[a-z]:[\\/]/i.test(r)
      ? `No encuentro el archivo "${r}".`
      : `No encuentro "${nombre}" en Documentos, Escritorio ni Descargas. Indica la ruta completa.`
  )
}

/* ───────────────────────── Selección de páginas ───────────────────────── */

/**
 * Interpreta "3", "1-5", "2,4,7-9" (base 1). Devuelve las páginas válidas ordenadas (sin repetir)
 * dentro de 1..total. Lanza si el formato no es válido.
 */
export function parsearPaginas(spec: unknown, total: number): number[] {
  if (spec === undefined || spec === null || String(spec).trim() === '') return rango(1, total)
  const texto = String(spec).replace(/\s+/g, '').replace(/[–—]/g, '-')
  if (!/^\d+(-\d*)?(,\d+(-\d*)?)*$/.test(texto)) {
    throw new ErrorDocumento('Formato de páginas no válido. Usa por ejemplo "3", "1-5" o "2,4,7-9".')
  }
  const set = new Set<number>()
  for (const parte of texto.split(',')) {
    const [a, b] = parte.split('-')
    const ini = Math.max(1, Number(a))
    const fin = parte.includes('-') ? (b ? Number(b) : total) : ini
    for (let p = ini; p <= Math.min(fin, total) && set.size < 5000; p++) set.add(p)
  }
  const lista = [...set].sort((x, y) => x - y)
  if (!lista.length) throw new ErrorDocumento(`El documento solo tiene ${total} ${total === 1 ? 'página' : 'páginas'}.`)
  return lista
}

function rango(a: number, b: number): number[] {
  const out: number[] = []
  for (let i = a; i <= b; i++) out.push(i)
  return out
}

/** Compacta una lista de números en rangos legibles: [1,2,3,5] → "1-3, 5" */
export function describirRangos(nums: number[]): string {
  const partes: string[] = []
  let i = 0
  while (i < nums.length) {
    let j = i
    while (j + 1 < nums.length && nums[j + 1] === nums[j]! + 1) j++
    partes.push(i === j ? String(nums[i]) : `${nums[i]}-${nums[j]}`)
    i = j + 1
  }
  return partes.join(', ')
}

/* ───────────────────────── Lectores ───────────────────────── */

interface Seccion {
  titulo?: string
  texto: string
}

interface Extraido {
  tipo: string
  secciones: Seccion[]
  /** "12 páginas", "3 hojas"… */
  resumenTotal?: string
  /** qué parte se muestra, si no es todo */
  seleccion?: string
  avisos: string[]
}

/** Decodifica texto: BOM UTF‑8/UTF‑16, UTF‑8 estricto y, si falla, Windows‑1252. */
export function decodificarTexto(buf: Buffer): string {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.subarray(3).toString('utf8')
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.subarray(2))
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf.subarray(2))
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    try {
      return new TextDecoder('windows-1252').decode(buf)
    } catch {
      return buf.toString('latin1')
    }
  }
}

function pareceBinario(texto: string): boolean {
  const muestra = texto.slice(0, 4000)
  if (!muestra) return false
  const raros = muestra.match(/[\u0000-\u0008\u000e-\u001f]/g)?.length ?? 0
  return raros / muestra.length > 0.05
}

/** Subconjunto de la API de PDF.js que usamos (los tipos de unpdf no lo exponen completo) */
interface DocumentoPdf {
  numPages: number
  getPage(n: number): Promise<{ getTextContent(): Promise<{ items: unknown[] }>; cleanup?(): unknown }>
  destroy?(): Promise<void>
}

async function leerPdf(buf: Buffer, paginas: unknown, limite: number): Promise<Extraido> {
  const { getDocumentProxy } = await import('unpdf')
  let doc: DocumentoPdf
  try {
    doc = (await getDocumentProxy(new Uint8Array(buf))) as unknown as DocumentoPdf
  } catch (e) {
    const msg = e instanceof Error ? `${e.name} ${e.message}` : String(e)
    if (/password/i.test(msg)) throw new ErrorDocumento('El PDF está protegido con contraseña y no se puede leer.')
    throw new ErrorDocumento('No se pudo abrir el PDF: el archivo parece dañado o no es un PDF válido.')
  }
  try {
    const total = doc.numPages
    const lista = parsearPaginas(paginas, total)
    const secciones: Seccion[] = []
    let acumulado = 0
    const leidas: number[] = []
    for (const n of lista) {
      // no merece la pena extraer páginas que se van a recortar
      if (acumulado > limite * 1.2) break
      const pagina = await doc.getPage(n)
      const contenido = await pagina.getTextContent()
      let texto = ''
      for (const item of contenido.items as { str?: string; hasEOL?: boolean }[]) {
        if (typeof item.str !== 'string') continue
        texto += item.str + (item.hasEOL ? '\n' : '')
      }
      texto = texto.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
      secciones.push({ titulo: `Página ${n}`, texto: texto || '(sin texto: puede ser una imagen escaneada)' })
      acumulado += texto.length
      leidas.push(n)
      pagina.cleanup?.()
    }
    const avisos: string[] = []
    const sinTexto = secciones.every((s) => s.texto.startsWith('(sin texto'))
    if (sinTexto) avisos.push('El PDF no contiene texto seleccionable (probablemente es un escaneo). Ábrelo y usa leer_pantalla para aplicar OCR.')
    const completo = leidas.length === total
    return {
      tipo: 'PDF',
      secciones,
      resumenTotal: `${total} ${total === 1 ? 'página' : 'páginas'}`,
      seleccion: completo ? undefined : `páginas ${describirRangos(leidas)}`,
      avisos
    }
  } finally {
    await Promise.resolve(doc.destroy?.()).catch(() => undefined)
  }
}

async function leerDocx(buf: Buffer): Promise<Extraido> {
  const mammoth = (await import('mammoth')).default
  let r: { value: string }
  try {
    r = await mammoth.extractRawText({ buffer: buf })
  } catch {
    throw new ErrorDocumento('No se pudo leer el documento de Word: el archivo parece dañado o no es un .docx válido.')
  }
  const texto = r.value.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  return { tipo: 'Word', secciones: [{ texto: texto || '(el documento no contiene texto)' }], avisos: [] }
}

/** Escapa un valor para una línea tipo CSV con separador ";" */
function celdaCsv(v: string): string {
  let s = v.replace(/\r?\n/g, ' ').trim()
  if (s.length > MAX_CELDA) s = s.slice(0, MAX_CELDA) + '…'
  return /[";]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

async function leerXlsx(buf: Buffer, hojasSpec: unknown, limite: number): Promise<Extraido> {
  const ExcelJS = (await import('exceljs')).default
  const libro = new ExcelJS.Workbook()
  try {
    await libro.xlsx.load(buf as unknown as ArrayBuffer)
  } catch {
    throw new ErrorDocumento('No se pudo leer el libro de Excel: el archivo parece dañado, está protegido o no es un .xlsx válido.')
  }
  const hojas = libro.worksheets
  if (!hojas.length) return { tipo: 'Excel', secciones: [{ texto: '(el libro no tiene hojas)' }], avisos: [] }
  const indices = parsearPaginas(hojasSpec, hojas.length)
  const secciones: Seccion[] = []
  const avisos: string[] = []
  let acumulado = 0
  const leidas: number[] = []
  for (const i of indices) {
    if (acumulado > limite * 1.2) break
    const hoja = hojas[i - 1]!
    const lineas: string[] = []
    const filasTotales = hoja.actualRowCount
    let filas = 0
    let anchoMax = 0
    hoja.eachRow({ includeEmpty: false }, (fila) => {
      if (filas >= MAX_FILAS_HOJA) return
      const valores: string[] = []
      const ultima = Math.min(fila.cellCount, MAX_COLUMNAS_HOJA)
      anchoMax = Math.max(anchoMax, fila.cellCount)
      for (let c = 1; c <= ultima; c++) {
        let t = ''
        try {
          t = fila.getCell(c).text ?? ''
        } catch {
          t = ''
        }
        valores.push(celdaCsv(String(t)))
      }
      while (valores.length && !valores[valores.length - 1]) valores.pop()
      lineas.push(valores.join(';'))
      filas++
    })
    let texto = lineas.join('\n').trim() || '(hoja vacía)'
    if (filasTotales > MAX_FILAS_HOJA) texto += `\n… (${filasTotales - MAX_FILAS_HOJA} filas más no mostradas)`
    if (anchoMax > MAX_COLUMNAS_HOJA) avisos.push(`La hoja "${hoja.name}" tiene ${anchoMax} columnas; se muestran las ${MAX_COLUMNAS_HOJA} primeras.`)
    secciones.push({ titulo: `Hoja ${i}: ${hoja.name}`, texto })
    acumulado += texto.length
    leidas.push(i)
  }
  const total = hojas.length
  return {
    tipo: 'Excel',
    secciones,
    resumenTotal: `${total} ${total === 1 ? 'hoja' : 'hojas'} (${hojas.map((h) => h.name).join(', ')})`,
    seleccion: leidas.length === total ? undefined : `hojas ${describirRangos(leidas)}`,
    avisos
  }
}

function leerTextoPlano(buf: Buffer, ext: string): Extraido {
  let texto = decodificarTexto(buf)
  if (pareceBinario(texto)) throw new ErrorDocumento('El archivo no parece contener texto legible.')
  texto = texto.replace(/\r\n/g, '\n')
  if (ext === '.json') {
    try {
      texto = JSON.stringify(JSON.parse(texto), null, 1)
    } catch {
      /* JSON inválido: se muestra tal cual */
    }
  }
  return { tipo: ext.slice(1).toUpperCase(), secciones: [{ texto: texto.trim() || '(archivo vacío)' }], avisos: [] }
}

/* ───────────────────────── API ───────────────────────── */

export interface OpcionesDocumento {
  rutas: RutasUsuario
  /** páginas (PDF) u hojas (Excel): "3", "1-5", "2,4" */
  paginas?: unknown
  maxCaracteres?: number
  maxBytes?: number
}

export interface ResultadoDocumento {
  ruta: string
  tipo: string
  texto: string
  recortado: boolean
  caracteresTotales: number
}

/** Lee un documento y devuelve su texto acotado con una cabecera descriptiva. */
export async function leerDocumento(ruta: string, opciones: OpcionesDocumento): Promise<ResultadoDocumento> {
  const maxCaracteres = opciones.maxCaracteres ?? MAX_CARACTERES_DOCUMENTO
  const maxBytes = opciones.maxBytes ?? MAX_BYTES_DOCUMENTO
  const absoluta = await resolverRutaUsuario(ruta, opciones.rutas)
  const ext = extname(absoluta).toLowerCase()
  if (ext === '.doc') throw new ErrorDocumento('El formato .doc antiguo no es compatible. Guárdalo como .docx desde Word y vuelve a intentarlo.')
  if (ext === '.xls') throw new ErrorDocumento('El formato .xls antiguo no es compatible. Guárdalo como .xlsx desde Excel y vuelve a intentarlo.')
  if (!EXTENSIONES_DOCUMENTO.includes(ext)) {
    throw new ErrorDocumento(`No sé leer archivos "${ext || 'sin extensión'}". Formatos admitidos: PDF, DOCX, XLSX, TXT, MD, CSV, JSON y LOG.`)
  }
  const info = await stat(absoluta)
  if (info.size > maxBytes) {
    throw new ErrorDocumento(`El archivo pesa ${(info.size / 1024 / 1024).toFixed(1)} MB; el máximo para leerlo es ${Math.round(maxBytes / 1024 / 1024)} MB.`)
  }
  const buf = await readFile(absoluta)

  let extraido: Extraido
  if (ext === '.pdf') extraido = await leerPdf(buf, opciones.paginas, maxCaracteres)
  else if (ext === '.docx') extraido = await leerDocx(buf)
  else if (ext === '.xlsx') extraido = await leerXlsx(buf, opciones.paginas, maxCaracteres)
  else extraido = leerTextoPlano(buf, ext)

  const cuerpo = extraido.secciones.map((s) => (s.titulo ? `--- ${s.titulo} ---\n${s.texto}` : s.texto)).join('\n\n')
  const caracteresTotales = cuerpo.length
  const recortado = caracteresTotales > maxCaracteres
  let texto = recortado ? cortarLimpio(cuerpo, maxCaracteres) : cuerpo

  const detalles = [extraido.tipo, extraido.resumenTotal, extraido.seleccion ? `se muestran ${extraido.seleccion}` : undefined].filter(Boolean).join(', ')
  const cabecera = `Documento: ${basename(absoluta)} (${detalles})\nRuta: ${absoluta}`
  const notas: string[] = [...extraido.avisos]
  if (recortado) {
    const fmt = (n: number): string => n.toLocaleString('es-ES')
    const sugerencia = ext === '.pdf' ? ' Pide páginas concretas con el parámetro "paginas".' : ext === '.xlsx' ? ' Pide hojas concretas con el parámetro "paginas".' : ''
    notas.push(`[Texto recortado: se muestran ${fmt(texto.length)} de ${fmt(caracteresTotales)} caracteres.${sugerencia}]`)
  }
  texto = `${cabecera}\n\n${texto}${notas.length ? '\n\n' + notas.join('\n') : ''}`
  return { ruta: absoluta, tipo: extraido.tipo, texto, recortado, caracteresTotales }
}

/** Corta sin partir una palabra ni un par sustituto (emoji) a la mitad. */
function cortarLimpio(texto: string, max: number): string {
  let corte = texto.slice(0, max)
  const ultimo = corte.charCodeAt(corte.length - 1)
  if (ultimo >= 0xd800 && ultimo <= 0xdbff) corte = corte.slice(0, -1)
  const espacio = corte.lastIndexOf(' ')
  if (espacio > max - 200) corte = corte.slice(0, espacio)
  return corte.trimEnd() + '…'
}
