/** Lógica de la vista Rutinas sin React: borradores, validación, horarios y campos desde JSON Schema. */
import type { JsonSchema, Routine, RoutineSchedule, RoutineStep, ToolDefinition } from '@shared/types'

/* ───── días y horario ───── */

/** orden de la semana empezando en lunes; v es el número de getDay() (0 = domingo) */
export const DIAS_SEMANA: { v: number; corto: string; largo: string }[] = [
  { v: 1, corto: 'L', largo: 'lunes' },
  { v: 2, corto: 'M', largo: 'martes' },
  { v: 3, corto: 'X', largo: 'miércoles' },
  { v: 4, corto: 'J', largo: 'jueves' },
  { v: 5, corto: 'V', largo: 'viernes' },
  { v: 6, corto: 'S', largo: 'sábado' },
  { v: 0, corto: 'D', largo: 'domingo' }
]

export function describirDias(dias: number[]): string {
  const d = [...new Set(dias)].sort((a, b) => a - b)
  if (!d.length || d.length === 7) return 'todos los días'
  if (d.join() === '1,2,3,4,5') return 'de lunes a viernes'
  if (d.join() === '0,6') return 'fines de semana'
  return DIAS_SEMANA.filter((x) => d.includes(x.v))
    .map((x) => x.largo.slice(0, 3))
    .join(', ')
}

export function describirHorario(s: RoutineSchedule | undefined): string {
  return s ? `${s.time} · ${describirDias(s.days)}` : 'Sin horario'
}

export function haceCuanto(ts: number | undefined, ahora = Date.now()): string {
  if (!ts) return 'Nunca'
  const s = Math.max(0, Math.round((ahora - ts) / 1000))
  if (s < 60) return 'Hace un momento'
  const m = Math.round(s / 60)
  if (m < 60) return `Hace ${m} min`
  const h = Math.round(m / 60)
  if (h < 24) return `Hace ${h} h`
  const d = Math.round(h / 24)
  return d === 1 ? 'Ayer' : `Hace ${d} días`
}

/* ───── pasos ───── */

export type TipoPaso = RoutineStep['kind']

export const TIPOS_PASO: { valor: TipoPaso; texto: string; ayuda: string }[] = [
  { valor: 'herramienta', texto: 'Acción', ayuda: 'Ejecuta una herramienta de Zenpas.' },
  { valor: 'decir', texto: 'Decir', ayuda: 'Zenpas lo dirá tal cual.' },
  { valor: 'pedir', texto: 'Pedir a Zenpas', ayuda: 'Instrucción libre para el cerebro al terminar.' },
  { valor: 'esperar', texto: 'Esperar', ayuda: 'Pausa antes del siguiente paso.' }
]

export interface PasoBorrador {
  clave: string
  kind: TipoPaso
  tool: string
  args: Record<string, unknown>
  /** argumentos como JSON (modo avanzado o herramientas sin esquema) */
  modoJson: boolean
  json: string
  text: string
  prompt: string
  seconds: number
}

export interface BorradorRutina {
  id?: string
  name: string
  description: string
  phrases: string[]
  enabled: boolean
  builtin: boolean
  programar: boolean
  time: string
  days: number[]
  steps: PasoBorrador[]
}

let contador = 0
const clave = (): string => `p${Date.now().toString(36)}${(++contador).toString(36)}`

export function pasoVacio(kind: TipoPaso, tool = ''): PasoBorrador {
  return { clave: clave(), kind, tool, args: {}, modoJson: false, json: '{}', text: '', prompt: '', seconds: 5 }
}

export function aPasoBorrador(p: RoutineStep): PasoBorrador {
  const base = pasoVacio(p.kind)
  switch (p.kind) {
    case 'herramienta':
      return { ...base, tool: p.tool, args: { ...p.args }, json: JSON.stringify(p.args ?? {}, null, 2) }
    case 'decir':
      return { ...base, text: p.text }
    case 'pedir':
      return { ...base, prompt: p.prompt }
    case 'esperar':
      return { ...base, seconds: p.seconds }
  }
}

export function aBorrador(r?: Routine): BorradorRutina {
  return {
    id: r?.id,
    name: r?.name ?? '',
    description: r?.description ?? '',
    phrases: r?.phrases ? [...r.phrases] : [],
    enabled: r?.enabled ?? true,
    builtin: !!r?.builtin,
    programar: !!r?.schedule,
    time: r?.schedule?.time ?? '07:00',
    days: r?.schedule ? [...r.schedule.days] : [1, 2, 3, 4, 5],
    steps: (r?.steps ?? []).map(aPasoBorrador)
  }
}

/** Valida el borrador y lo convierte en rutina. Devuelve los errores para mostrarlos en el formulario. */
export function deBorrador(b: BorradorRutina): { rutina: (Omit<Routine, 'id'> & { id?: string }) | null; errores: string[] } {
  const errores: string[] = []
  if (!b.name.trim()) errores.push('Ponle un nombre a la rutina.')
  if (!b.steps.length) errores.push('Añade al menos un paso.')
  if (b.programar && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(b.time)) errores.push('La hora no es válida.')
  const steps: RoutineStep[] = []
  b.steps.forEach((p, i) => {
    const n = i + 1
    switch (p.kind) {
      case 'herramienta': {
        if (!p.tool) {
          errores.push(`Paso ${n}: elige una acción.`)
          return
        }
        let args = p.args
        if (p.modoJson) {
          try {
            const v: unknown = JSON.parse(p.json.trim() || '{}')
            if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('no es un objeto')
            args = v as Record<string, unknown>
          } catch {
            errores.push(`Paso ${n}: los argumentos no son un JSON válido.`)
            return
          }
        }
        steps.push({ kind: 'herramienta', tool: p.tool, args: limpiarArgs(args) })
        return
      }
      case 'decir':
        if (!p.text.trim()) errores.push(`Paso ${n}: escribe qué debe decir.`)
        else steps.push({ kind: 'decir', text: p.text.trim() })
        return
      case 'pedir':
        if (!p.prompt.trim()) errores.push(`Paso ${n}: escribe qué le pides a Zenpas.`)
        else steps.push({ kind: 'pedir', prompt: p.prompt.trim() })
        return
      case 'esperar':
        if (!(p.seconds > 0) || p.seconds > 600) errores.push(`Paso ${n}: la espera debe ser de 1 a 600 segundos.`)
        else steps.push({ kind: 'esperar', seconds: p.seconds })
        return
    }
  })
  if (errores.length) return { rutina: null, errores }
  return {
    errores,
    rutina: {
      ...(b.id ? { id: b.id } : {}),
      name: b.name.trim(),
      description: b.description.trim(),
      phrases: b.phrases,
      steps,
      ...(b.programar ? { schedule: { time: b.time.padStart(5, '0'), days: [...b.days].sort((x, y) => x - y) } } : {}),
      enabled: b.enabled
    }
  }
}

/** quita los argumentos vacíos (campos opcionales que el usuario dejó en blanco) */
function limpiarArgs(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(args)) if (v !== undefined && v !== '' && v !== null) out[k] = v
  return out
}

export function moverPaso<T>(lista: T[], i: number, delta: -1 | 1): T[] {
  const j = i + delta
  if (j < 0 || j >= lista.length) return lista
  const copia = [...lista]
  ;[copia[i], copia[j]] = [copia[j]!, copia[i]!]
  return copia
}

export function resumenPaso(p: RoutineStep): string {
  switch (p.kind) {
    case 'herramienta':
      return p.tool.replace(/_/g, ' ')
    case 'decir':
      return 'decir'
    case 'pedir':
      return 'pedir a Zenpas'
    case 'esperar':
      return `esperar ${p.seconds} s`
  }
}

/* ───── campos generados desde el JSON Schema de una herramienta ───── */

export interface CampoEsquema {
  nombre: string
  tipo: 'texto' | 'numero' | 'entero' | 'booleano' | 'opciones' | 'json'
  requerido: boolean
  descripcion?: string
  opciones?: string[]
  min?: number
  max?: number
  defecto?: unknown
}

/** null si el esquema no describe propiedades (entonces se edita como JSON) */
export function camposDesdeEsquema(esquema: JsonSchema | undefined): CampoEsquema[] | null {
  const props = esquema?.properties
  if (!props || typeof props !== 'object' || !Object.keys(props).length) return null
  const requeridos = new Set(esquema?.required ?? [])
  return Object.entries(props).map(([nombre, crudo]) => {
    const p = (crudo && typeof crudo === 'object' ? crudo : {}) as Record<string, unknown>
    const tipoCrudo = Array.isArray(p['type']) ? (p['type'] as unknown[]).find((t) => t !== 'null') : p['type']
    const base = {
      nombre,
      requerido: requeridos.has(nombre),
      descripcion: typeof p['description'] === 'string' ? p['description'] : undefined,
      defecto: p['default'],
      min: typeof p['minimum'] === 'number' ? p['minimum'] : undefined,
      max: typeof p['maximum'] === 'number' ? p['maximum'] : undefined
    }
    if (Array.isArray(p['enum']) && p['enum'].every((x) => typeof x === 'string')) return { ...base, tipo: 'opciones', opciones: p['enum'] as string[] }
    switch (tipoCrudo) {
      case 'string':
        return { ...base, tipo: 'texto' }
      case 'number':
        return { ...base, tipo: 'numero' }
      case 'integer':
        return { ...base, tipo: 'entero' }
      case 'boolean':
        return { ...base, tipo: 'booleano' }
      default:
        return { ...base, tipo: 'json' }
    }
  })
}

/** los nombres de parámetros no llevan tildes; se las devolvemos a las palabras más comunes */
const TILDES: Record<string, string> = {
  accion: 'acción',
  pais: 'país',
  musica: 'música',
  aplicacion: 'aplicación',
  direccion: 'dirección',
  telefono: 'teléfono',
  numero: 'número',
  seccion: 'sección',
  expresion: 'expresión',
  pagina: 'página',
  ubicacion: 'ubicación',
  descripcion: 'descripción',
  duracion: 'duración'
}

/** «retardo_segundos» → «Retardo segundos», «accion» → «Acción» */
export function etiquetaCampo(nombre: string): string {
  const t = nombre
    .replace(/[_-]+/g, ' ')
    .trim()
    .split(' ')
    .map((p) => TILDES[p.toLowerCase()] ?? p)
    .join(' ')
  return t.charAt(0).toLocaleUpperCase('es') + t.slice(1)
}

/* ───── solo para el modo demostración (navegador sin Electron) ───── */

const S = (properties: Record<string, unknown>, required?: string[]): JsonSchema => ({ type: 'object', properties, ...(required ? { required } : {}) })

/**
 * Esquemas reales de las herramientas que usan las rutinas integradas. El mock de la interfaz
 * devuelve herramientas sin esquema; esto permite ver el editor tal como se ve en la app.
 */
const ESQUEMAS_DEMO: Record<string, { description: string; parameters: JsonSchema }> = {
  hora_fecha: { description: 'Devuelve la fecha y la hora actuales.', parameters: S({ zona: { type: 'string', description: 'Zona horaria IANA opcional' } }) },
  clima: { description: 'Consulta el tiempo actual y la previsión de 3 días.', parameters: S({ ciudad: { type: 'string', description: 'Ciudad, opcionalmente con país' } }, ['ciudad']) },
  listar_recordatorios: { description: 'Lista los recordatorios y temporizadores pendientes.', parameters: S({}) },
  titulares_noticias: {
    description: 'Titulares recientes de Google News en español.',
    parameters: S({ tema: { type: 'string', description: 'Tema opcional' }, pais: { type: 'string', default: 'CO' }, cantidad: { type: 'integer', minimum: 1, maximum: 10, default: 5 } })
  },
  abrir_aplicacion: { description: 'Abre una aplicación instalada.', parameters: S({ nombre: { type: 'string', description: 'Nombre de la aplicación' } }, ['nombre']) },
  reproducir_musica: {
    description: 'Busca y reproduce una canción, artista o lista.',
    parameters: S({ consulta: { type: 'string' }, servicio: { type: 'string', enum: ['youtube', 'youtube_music', 'spotify'] } }, ['consulta'])
  },
  modo_no_molestar: { description: 'Activa o desactiva el modo no molestar.', parameters: S({ activar: { type: 'boolean' } }, ['activar']) },
  control_volumen: {
    description: 'Controla el volumen general.',
    parameters: S({ accion: { type: 'string', enum: ['subir', 'bajar', 'establecer', 'silenciar', 'activar_sonido', 'consultar'] }, cantidad: { type: 'number', minimum: 0, maximum: 100 } }, ['accion'])
  },
  brillo_pantalla: {
    description: 'Consulta o cambia el brillo de la pantalla.',
    parameters: S({ accion: { type: 'string', enum: ['establecer', 'subir', 'bajar', 'consultar'] }, cantidad: { type: 'number', minimum: 0, maximum: 100 } }, ['accion'])
  }
}

export function conEsquemasDemo(lista: ToolDefinition[]): ToolDefinition[] {
  const nombres = new Set(lista.map((t) => t.name))
  const completadas = lista.map((t) => {
    const d = ESQUEMAS_DEMO[t.name]
    return d && !Object.keys(t.parameters?.properties ?? {}).length ? { ...t, ...d } : t
  })
  for (const [name, d] of Object.entries(ESQUEMAS_DEMO))
    if (!nombres.has(name)) completadas.push({ name, ...d, risk: 'seguro', source: 'integrada', enabled: true })
  return completadas
}
