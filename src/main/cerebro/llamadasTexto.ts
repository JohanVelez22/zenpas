/**
 * Llamadas a herramientas escritas como texto.
 *
 * Muchos modelos locales (qwen2.5-coder, llama 3.x, mistral, hermes…) no usan el canal nativo
 * `tool_calls` aunque el servidor lo ofrezca: escriben la llamada en el texto de la respuesta, por
 * ejemplo `{"name": "navegador_leer", "arguments": {}}` o `<tool_call>{…}</tool_call>`. Sin este
 * módulo, ese JSON acababa en pantalla (y leído en voz alta) en lugar de ejecutarse.
 *
 * Aquí se detectan esas llamadas, se convierten en ToolCall y se filtra el streaming para que el
 * texto de la llamada nunca llegue a la interfaz.
 */
import { randomUUID } from 'node:crypto'
import type { ToolCall, ToolDefinition } from '@shared/types'
import { parseToolArguments, ToolNameMap } from './formatoHerramientas'

/* ───────────── Escáner de JSON ───────────── */

/** Devuelve el índice justo después del objeto/array JSON equilibrado que empieza en `start`, o -1. */
export function finJson(text: string, start: number): number {
  const open = text[start]
  if (open !== '{' && open !== '[') return -1
  const stack: string[] = []
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i++) {
    const ch = text[i]!
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{' || ch === '[') stack.push(ch)
    else if (ch === '}' || ch === ']') {
      const top = stack.pop()
      if ((ch === '}' && top !== '{') || (ch === ']' && top !== '[')) return -1
      if (!stack.length) return i + 1
    }
  }
  return -1
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

/* ───────────── Normalización de una llamada ───────────── */

interface Candidata {
  name: string
  args: Record<string, unknown>
  /** el objeto tenía exactamente forma de llamada ({name, arguments|parameters}) */
  estricta: boolean
}

const CLAVES_ARGS = ['arguments', 'parameters', 'args', 'input', 'params'] as const

function aCandidata(v: unknown): Candidata | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  // formato OpenAI: {"type":"function","function":{"name":…,"arguments":…}}
  if (o['function'] && typeof o['function'] === 'object') {
    const inner = aCandidata(o['function'])
    return inner ? { ...inner, estricta: true } : null
  }
  const name = [o['name'], o['tool_name'], o['tool'], o['function_name']].find((x): x is string => typeof x === 'string' && x.trim() !== '')
  if (!name) return null
  const claveArgs = CLAVES_ARGS.find((k) => k in o)
  const raw = claveArgs ? o[claveArgs] : undefined
  let args: Record<string, unknown> = {}
  if (typeof raw === 'string') args = parseToolArguments(raw)
  else if (raw && typeof raw === 'object' && !Array.isArray(raw)) args = raw as Record<string, unknown>
  const otras = Object.keys(o).filter((k) => !['name', 'tool_name', 'tool', 'function_name', 'id', 'type', ...CLAVES_ARGS].includes(k))
  return { name: name.trim(), args, estricta: claveArgs !== undefined && otras.length === 0 }
}

function candidatas(v: unknown): Candidata[] | null {
  if (Array.isArray(v)) {
    if (!v.length) return null
    const out: Candidata[] = []
    for (const x of v) {
      const c = aCandidata(x)
      if (!c) return null
      out.push(c)
    }
    return out
  }
  const c = aCandidata(v)
  return c ? [c] : null
}

/* ───────────── Extracción ───────────── */

export interface ExtraccionTexto {
  llamadas: ToolCall[]
  /** texto que queda al quitar las llamadas (lo que el usuario debe ver) */
  texto: string
}

interface Region {
  inicio: number
  fin: number
  cands: Candidata[]
  /** formato con marcas explícitas (<tool_call>, [TOOL_CALLS]…): se aceptan nombres desconocidos */
  marcada: boolean
}

/** Busca JSON de llamadas dentro de `cuerpo` (puede haber varios objetos seguidos). */
function jsonEn(cuerpo: string): Candidata[] | null {
  const out: Candidata[] = []
  let i = 0
  while (i < cuerpo.length) {
    const j = cuerpo.slice(i).search(/[[{]/)
    if (j < 0) break
    const ini = i + j
    const fin = finJson(cuerpo, ini)
    if (fin < 0) {
      // JSON truncado al final (el modelo cortó): intentamos cerrar llaves
      const c = candidatas(parseJson(cerrarJson(cuerpo.slice(ini))))
      if (c) out.push(...c)
      break
    }
    const c = candidatas(parseJson(cuerpo.slice(ini, fin)))
    if (c) out.push(...c)
    i = fin
  }
  return out.length ? out : null
}

/** Cierra llaves/corchetes que falten en un JSON truncado. */
function cerrarJson(s: string): string {
  const stack: string[] = []
  let inString = false
  let escaped = false
  for (const ch of s) {
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{') stack.push('}')
    else if (ch === '[') stack.push(']')
    else if (ch === '}' || ch === ']') stack.pop()
  }
  return (inString ? s + '"' : s) + stack.reverse().join('')
}

function regiones(texto: string): Region[] {
  const out: Region[] = []
  const ocupado = (a: number, b: number): boolean => out.some((r) => a < r.fin && b > r.inicio)

  // <tool_call>…</tool_call> (Qwen, Hermes). Puede quedar sin cerrar al final.
  for (const m of texto.matchAll(/<tool_call>([\s\S]*?)(?:<\/tool_call>|$)/g)) {
    const cands = jsonEn(m[1] ?? '')
    if (cands) out.push({ inicio: m.index!, fin: m.index! + m[0].length, cands, marcada: true })
  }
  // <function=nombre>{…}</function> (Llama 3.1)
  for (const m of texto.matchAll(/<function=([A-Za-z0-9_.:-]+)>([\s\S]*?)(?:<\/function>|$)/g)) {
    if (ocupado(m.index!, m.index! + m[0].length)) continue
    const cuerpo = (m[2] ?? '').trim()
    const args = cuerpo ? parseToolArguments(cuerpo) : {}
    out.push({ inicio: m.index!, fin: m.index! + m[0].length, cands: [{ name: m[1]!, args, estricta: true }], marcada: true })
  }
  // [TOOL_CALLS] […] (Mistral) y <|python_tag|> {…} (Llama 3.x)
  for (const m of texto.matchAll(/(\[TOOL_CALLS\]|<\|python_tag\|>)\s*/g)) {
    const ini = m.index! + m[0].length
    if (ocupado(m.index!, ini)) continue
    const fin = finJson(texto, ini)
    const cuerpo = fin > 0 ? texto.slice(ini, fin) : texto.slice(ini)
    const cands = jsonEn(cuerpo)
    if (cands) out.push({ inicio: m.index!, fin: fin > 0 ? fin : texto.length, cands, marcada: true })
  }
  // bloques ```json … ```
  for (const m of texto.matchAll(/```[a-zA-Z_]*\s*\n?([\s\S]*?)(?:```|$)/g)) {
    if (ocupado(m.index!, m.index! + m[0].length)) continue
    const cuerpo = (m[1] ?? '').trim()
    if (!cuerpo.startsWith('{') && !cuerpo.startsWith('[')) continue
    const fin = finJson(cuerpo, 0)
    // el bloque debe contener SOLO la llamada (no código con JSON dentro)
    if (fin > 0 && cuerpo.slice(fin).trim()) continue
    const cands = candidatas(parseJson(fin > 0 ? cuerpo : cerrarJson(cuerpo)))
    if (cands) out.push({ inicio: m.index!, fin: m.index! + m[0].length, cands, marcada: false })
  }
  // JSON suelto en el texto: {"name": …, "arguments": …}
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i]
    if (ch !== '{' && ch !== '[') continue
    if (ocupado(i, i + 1)) continue
    const fin = finJson(texto, i)
    const trozo = fin > 0 ? texto.slice(i, fin) : texto.slice(i)
    const cands = candidatas(parseJson(fin > 0 ? trozo : cerrarJson(trozo)))
    if (cands) {
      out.push({ inicio: i, fin: fin > 0 ? fin : texto.length, cands, marcada: false })
      i = (fin > 0 ? fin : texto.length) - 1
    } else if (fin > 0) {
      i = fin - 1
    }
  }
  return out.sort((a, b) => a.inicio - b.inicio)
}

/**
 * Extrae las llamadas a herramientas escritas en `texto`. Devuelve null si no hay ninguna.
 *
 * Para no confundir un JSON que el usuario pidió con una llamada, en los formatos sin marcas
 * (JSON suelto o en bloque de código) el nombre debe corresponder a una herramienta disponible o
 * tener forma estricta de llamada ({"name", "arguments"} sin más claves).
 */
export function extraerLlamadasTexto(texto: string, herramientas: ToolDefinition[]): ExtraccionTexto | null {
  if (!texto || !/[[{<]/.test(texto)) return null
  const nombres = new ToolNameMap(herramientas)
  const porNombre = new Map<string, string>()
  for (const t of herramientas) {
    porNombre.set(t.name.toLowerCase(), t.name)
    porNombre.set(nombres.safe(t.name).toLowerCase(), t.name)
  }
  const resolver = (n: string): string | undefined => porNombre.get(n.toLowerCase()) ?? porNombre.get(n.toLowerCase().replace(/^functions\./, ''))

  const llamadas: ToolCall[] = []
  const quitar: Region[] = []
  for (const r of regiones(texto)) {
    const validas = r.cands.every((c) => resolver(c.name) !== undefined || r.marcada || c.estricta)
    if (!validas) continue
    quitar.push(r)
    for (const c of r.cands) {
      llamadas.push({ id: `txt_${randomUUID().slice(0, 8)}`, name: resolver(c.name) ?? c.name, arguments: c.args })
    }
  }
  if (!llamadas.length) return null
  let resto = ''
  let pos = 0
  for (const r of quitar) {
    resto += texto.slice(pos, r.inicio)
    pos = r.fin
  }
  resto += texto.slice(pos)
  resto = resto
    .replace(/<\/?tool_call>|<\|eom_id\|>|<\|eot_id\|>/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return { llamadas, texto: resto }
}

/* ───────────── Filtro de streaming ───────────── */

const MARCAS = ['<tool_call>', '<function=', '[TOOL_CALLS]', '<|python_tag|>', '```', '<tool_response>', '[Usé', '[Resultado de ']
const CLAVES_LLAMADA = ['name', 'function', 'tool_name', 'tool', 'type']

type Estado = 'si' | 'quizas' | 'no'

/** ¿Puede empezar aquí una llamada escrita como texto? */
function estadoEn(s: string, alInicio: boolean): Estado {
  let quizas = false
  for (const marca of MARCAS) {
    if (s.startsWith(marca)) return 'si'
    if (marca.startsWith(s)) quizas = true
  }
  const c = s[0]
  if (c === '{' || c === '[') {
    if (alInicio) return 'si'
    // a mitad de texto solo retenemos JSON que empiece como una llamada: {"name"… o [{"name"…
    if (/^\[?\s*\{\s*"(name|function|tool_name|tool|type)"/.test(s)) return 'si'
    const m = /^\[?\s*(?:\{\s*(?:"([a-z_]*))?)?$/.exec(s)
    if (m && (m[1] === undefined || CLAVES_LLAMADA.some((k) => k.startsWith(m[1]!)))) return 'quizas'
  }
  return quizas ? 'quizas' : 'no'
}

/**
 * Filtra el texto en streaming: deja pasar el texto normal y retiene desde el momento en que
 * empieza algo que puede ser una llamada a herramienta. Al terminar, `terminar()` devuelve lo
 * retenido para que el orquestador decida si era una llamada (se ejecuta) o texto (se muestra).
 */
export class FiltroLlamadas {
  private pendiente = ''
  private reteniendo = false
  private emitidoAlgo = false

  constructor(private readonly emitir: (t: string) => void) {}

  push(t: string): void {
    if (!t) return
    this.pendiente += t
    if (this.reteniendo) return
    this.procesar()
  }

  private salida(t: string): void {
    // sin espacios ni saltos de línea delante del primer texto visible
    if (!this.emitidoAlgo) t = t.replace(/^\s+/, '')
    if (!t) return
    this.emitidoAlgo = true
    this.emitir(t)
  }

  private procesar(): void {
    const s = this.pendiente
    for (let i = 0; i < s.length; i++) {
      const ch = s[i]
      if (ch !== '{' && ch !== '[' && ch !== '<' && ch !== '`') continue
      const alInicio = !this.emitidoAlgo && s.slice(0, i).trim() === ''
      const e = estadoEn(s.slice(i), alInicio)
      if (e === 'no') continue
      this.salida(s.slice(0, i))
      this.pendiente = s.slice(i)
      if (e === 'si') this.reteniendo = true
      return
    }
    this.salida(s)
    this.pendiente = ''
  }

  /** ¿se está reteniendo texto ahora mismo? */
  get retenido(): string {
    return this.pendiente
  }

  /** Fin del stream: devuelve lo retenido (sin emitirlo) y reinicia el filtro. */
  terminar(): string {
    const r = this.pendiente
    this.pendiente = ''
    this.reteniendo = false
    return r
  }
}

/**
 * Quita ecos del formato interno que algunos modelos pequeños copian en su respuesta
 * («[Usé: abrir_app]», «<tool_response>…</tool_response>», «[Resultado de x]: …»).
 */
export function limpiarEcos(texto: string): string {
  return texto
    .replace(/<tool_response>[\s\S]*?(?:<\/tool_response>|$)/g, '')
    .replace(/\[Us[ée][^\]]*\]/g, '')
    .replace(/\[Resultado de [^\]]*\]:?[^\n]*/g, '')
    .replace(/<\/?tool_call>/g, '')
    .replace(/<\|im_(?:start|end)\|>(?:assistant|user|system)?/g, '')
    .replace(ROL_INICIAL, '')
    .replace(/\n{3,}/g, '\n\n')
}

/* ───────────── Etiqueta de rol filtrada («assistant») ───────────── */

/** «assistant», «<|im_start|>assistant», «Assistant:» al principio de una respuesta (plantilla de chat filtrada). */
const ROL_INICIAL = /^\s*(?:<\|im_start\|>\s*)?(?:assistant\b\s*:?|asistente\s*:)\s*/i
const ETIQUETAS_ROL = ['<|im_start|>assistant', 'assistant', 'asistente:']

/**
 * Algunos modelos locales (Qwen3 con la plantilla de llama.cpp) empiezan a veces la respuesta con
 * la palabra suelta «assistant», que luego se leía en voz alta. Se retiene el inicio de cada respuesta
 * hasta saber si empieza así y, en ese caso, se quita una vez.
 */
export class FiltroRol {
  private inicio = ''
  private decidido = false

  constructor(private readonly emitir: (t: string) => void) {}

  push(t: string): void {
    if (this.decidido) {
      if (t) this.emitir(t)
      return
    }
    this.inicio += t
    const x = this.inicio.trimStart()
    if (!x) return
    const m = ROL_INICIAL.exec(this.inicio)
    if (m && this.inicio.length > m[0].length) {
      this.decidido = true
      this.inicio = ''
      this.emitir(m.input.slice(m[0].length))
      return
    }
    // «as…» aún puede ser «assistant» (o «así»): se espera a ver más
    const xl = x.toLowerCase()
    if (m || ETIQUETAS_ROL.some((e) => e.startsWith(xl))) return
    this.soltar()
  }

  terminar(): void {
    if (this.decidido) return
    // si todo lo que llegó era la etiqueta, no queda nada que decir
    if (ROL_INICIAL.test(this.inicio) && !this.inicio.replace(ROL_INICIAL, '')) {
      this.decidido = true
      this.inicio = ''
      return
    }
    this.soltar()
  }

  private soltar(): void {
    this.decidido = true
    const t = this.inicio
    this.inicio = ''
    if (t) this.emitir(t)
  }
}

/* ───────────── Razonamiento <think> ───────────── */

const ABRE_PENSAMIENTO = ['<think>', '<thinking>']
const CIERRA_PENSAMIENTO = ['</think>', '</thinking>']

/**
 * Quita en streaming los bloques de razonamiento (<think>…</think>) que emiten algunos modelos
 * (DeepSeek-R1, Qwen3, QwQ) por los proveedores compatibles con OpenAI: no deben verse ni leerse en voz alta.
 */
export class FiltroPensamiento {
  private pendiente = ''
  private dentro = false

  constructor(private readonly emitir: (t: string) => void) {}

  push(t: string): void {
    this.pendiente += t
    for (;;) {
      const marcas = this.dentro ? CIERRA_PENSAMIENTO : ABRE_PENSAMIENTO
      let idx = -1
      let largo = 0
      for (const m of marcas) {
        const i = this.pendiente.indexOf(m)
        if (i >= 0 && (idx < 0 || i < idx)) {
          idx = i
          largo = m.length
        }
      }
      if (idx >= 0) {
        if (!this.dentro) this.emitir(this.pendiente.slice(0, idx))
        this.pendiente = this.pendiente.slice(idx + largo)
        if (this.dentro) this.pendiente = this.pendiente.replace(/^\s+/, '')
        this.dentro = !this.dentro
        continue
      }
      // retener un posible inicio de marca partido entre fragmentos
      let guardar = 0
      for (const m of marcas) {
        for (let k = Math.min(m.length - 1, this.pendiente.length); k > guardar; k--) {
          if (this.pendiente.endsWith(m.slice(0, k))) {
            guardar = k
            break
          }
        }
      }
      const listo = this.pendiente.slice(0, this.pendiente.length - guardar)
      this.pendiente = this.pendiente.slice(this.pendiente.length - guardar)
      if (!this.dentro) this.emitir(listo)
      return
    }
  }

  /** Fin del stream: suelta lo retenido (si no estaba dentro de un bloque de razonamiento). */
  terminar(): void {
    if (!this.dentro && this.pendiente) this.emitir(this.pendiente)
    this.pendiente = ''
    this.dentro = false
  }
}

/** Quita los bloques <think>…</think> de un texto completo. */
export function quitarPensamiento(texto: string): string {
  return texto.replace(/<think(?:ing)?>[\s\S]*?(?:<\/think(?:ing)?>|$)/g, '').replace(/^\s+/, '')
}

/* ───────────── Herramientas descritas en el prompt (modelos sin tool calling) ───────────── */

function describirParametros(t: ToolDefinition): string {
  const props = (t.parameters?.properties ?? {}) as Record<string, { type?: unknown; description?: unknown }>
  const req = new Set(Array.isArray(t.parameters?.required) ? (t.parameters.required as string[]) : [])
  const partes = Object.entries(props).map(([k, v]) => {
    const tipo = typeof v?.type === 'string' ? v.type : 'valor'
    return `${k}${req.has(k) ? '' : '?'}: ${tipo}`
  })
  return partes.length ? `{${partes.join(', ')}}` : '{}'
}

function primeraFrase(s: string, max = 140): string {
  const f = s.split(/(?<=[.!?])\s/)[0] ?? s
  return f.length > max ? f.slice(0, max - 1) + '…' : f
}

/**
 * Catálogo de herramientas para el prompt de sistema, para modelos que no admiten herramientas
 * nativas: se les explica cómo pedir una acción escribiendo <tool_call>{…}</tool_call>.
 */
export function catalogoHerramientasTexto(herramientas: ToolDefinition[]): string {
  if (!herramientas.length) return ''
  const lineas = herramientas.map((t) => `- ${t.name} ${describirParametros(t)}: ${primeraFrase(t.description)}`)
  return (
    'Puedes usar estas herramientas para actuar en el equipo del usuario. Para usar una, responde SOLO con:\n' +
    '<tool_call>{"name": "nombre_herramienta", "arguments": {…}}</tool_call>\n' +
    'y espera su resultado antes de seguir. No uses herramientas para saludar ni para charlar: en ese caso responde normalmente. Nunca digas que no puedes hacer algo que estas herramientas permiten.\n' +
    lineas.join('\n')
  )
}
