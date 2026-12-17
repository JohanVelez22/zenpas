/** Saneado de rutinas que llegan de la interfaz, del LLM o del archivo en disco. */
import type { Routine, RoutineSchedule, RoutineStep } from '@shared/types'
import { normalizar } from './texto'

export const LIMITES = {
  nombre: 80,
  descripcion: 300,
  frases: 20,
  frase: 80,
  pasos: 30,
  texto: 1000,
  esperaMaxSeg: 600
} as const

/** Herramientas que no puede llamar una rutina (evita bucles: una rutina que se ejecuta a sí misma). */
export const HERRAMIENTAS_PROHIBIDAS = new Set(['ejecutar_rutina', 'crear_rutina', 'listar_rutinas'])

export class ErrorRutina extends Error {}

const esObjeto = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export function sanearPaso(p: unknown, i: number): RoutineStep {
  const n = i + 1
  if (!esObjeto(p)) throw new ErrorRutina(`El paso ${n} no es válido.`)
  switch (p['kind']) {
    case 'herramienta': {
      const tool = typeof p['tool'] === 'string' ? p['tool'].trim() : ''
      if (!tool) throw new ErrorRutina(`El paso ${n} no indica qué acción ejecutar.`)
      if (HERRAMIENTAS_PROHIBIDAS.has(tool)) throw new ErrorRutina(`El paso ${n} no puede usar «${tool}» (una rutina no puede lanzar ni crear rutinas).`)
      let args: unknown = p['args'] ?? {}
      if (typeof args === 'string') {
        try {
          args = JSON.parse(args || '{}')
        } catch {
          throw new ErrorRutina(`Los argumentos del paso ${n} no son JSON válido.`)
        }
      }
      if (!esObjeto(args)) throw new ErrorRutina(`Los argumentos del paso ${n} deben ser un objeto.`)
      // copia profunda: nunca guardamos referencias compartidas con quien llama
      return { kind: 'herramienta', tool: tool.slice(0, 100), args: JSON.parse(JSON.stringify(args)) as Record<string, unknown> }
    }
    case 'decir': {
      const text = typeof p['text'] === 'string' ? p['text'].trim() : ''
      if (!text) throw new ErrorRutina(`El paso ${n} («Decir») está vacío.`)
      return { kind: 'decir', text: text.slice(0, LIMITES.texto) }
    }
    case 'pedir': {
      const prompt = typeof p['prompt'] === 'string' ? p['prompt'].trim() : ''
      if (!prompt) throw new ErrorRutina(`El paso ${n} («Pedir a Zenpas») está vacío.`)
      return { kind: 'pedir', prompt: prompt.slice(0, LIMITES.texto) }
    }
    case 'esperar': {
      const s = Number(p['seconds'])
      if (!Number.isFinite(s) || s <= 0) throw new ErrorRutina(`El paso ${n} («Esperar») necesita un número de segundos mayor que 0.`)
      return { kind: 'esperar', seconds: Math.min(LIMITES.esperaMaxSeg, Math.round(s * 10) / 10) }
    }
    default:
      throw new ErrorRutina(`El paso ${n} tiene un tipo desconocido.`)
  }
}

export function sanearHorario(s: unknown): RoutineSchedule | undefined {
  if (s === undefined || s === null) return undefined
  if (!esObjeto(s)) throw new ErrorRutina('El horario no es válido.')
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s['time'] ?? '').trim())
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new ErrorRutina('La hora del horario debe tener el formato HH:MM (00:00 a 23:59).')
  const time = `${m[1]!.padStart(2, '0')}:${m[2]}`
  const diasCrudos = Array.isArray(s['days']) ? s['days'] : []
  const days = [...new Set(diasCrudos.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b)
  return { time, days }
}

export function sanearFrases(f: unknown): string[] {
  const lista = Array.isArray(f) ? f : typeof f === 'string' ? f.split(',') : []
  const vistas = new Set<string>()
  const salida: string[] = []
  for (const x of lista) {
    const frase = String(x ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, LIMITES.frase)
    const clave = normalizar(frase)
    if (!clave || vistas.has(clave)) continue
    vistas.add(clave)
    salida.push(frase)
    if (salida.length >= LIMITES.frases) break
  }
  return salida
}

/** Valida y normaliza una rutina completa (sin id ni metadatos de ejecución). */
export function sanearRutina(r: unknown): Omit<Routine, 'id' | 'builtin' | 'lastRunAt'> {
  if (!esObjeto(r)) throw new ErrorRutina('La rutina no es válida.')
  const name = String(r['name'] ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, LIMITES.nombre)
  if (!name) throw new ErrorRutina('La rutina necesita un nombre.')
  const pasosCrudos = Array.isArray(r['steps']) ? r['steps'] : []
  if (pasosCrudos.length > LIMITES.pasos) throw new ErrorRutina(`Una rutina admite como mucho ${LIMITES.pasos} pasos.`)
  const steps = pasosCrudos.map((p, i) => sanearPaso(p, i))
  if (!steps.length) throw new ErrorRutina('La rutina necesita al menos un paso.')
  const schedule = sanearHorario(r['schedule'])
  return {
    name,
    description: String(r['description'] ?? '')
      .trim()
      .slice(0, LIMITES.descripcion),
    phrases: sanearFrases(r['phrases']),
    steps,
    ...(schedule ? { schedule } : {}),
    enabled: r['enabled'] === undefined ? true : Boolean(r['enabled'])
  }
}
