/**
 * Rutinas de Zenpas: una frase («buenos días», «modo trabajo») o una hora programada dispara varias
 * acciones seguidas, como en Alexa o Google Home.
 *
 * Ejecución de una rutina:
 *   1. Los pasos «herramienta» se ejecutan en orden con tools.execute (validación, riesgo y
 *      confirmaciones del sistema de herramientas). Un fallo se apunta y se sigue con el siguiente.
 *   2. Los pasos «esperar» pausan; «decir» y «pedir» no hacen nada todavía.
 *   3. Se arma UN mensaje para el cerebro con los resultados, las frases a decir literalmente y las
 *      instrucciones de los pasos «pedir», y se envía con brain.send: la respuesta fluye por la interfaz
 *      y se lee en voz alta como cualquier otra.
 *
 * Persistencia en dataDir/rutinas.json. Las rutinas integradas se pueden editar y desactivar, no borrar.
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { Routine, RoutineStep, ToolCall, ToolDefinition, ToolResult } from '@shared/types'
import type { SettingsStore, ToolContext } from '../contratos'
import { escribirJsonAtomico, leerJson } from '../memoria/persistencia'
import { IDS_INTEGRADAS, migrarRutinaIntegrada, rutinasIntegradas } from './integradas'
import { normalizar, puntuarFrase } from './texto'
import { ErrorRutina, sanearRutina } from './validacion'
import { componerMensaje, type InformeRutina, type ResultadoPaso } from './informe'

export { crearHerramientasRutinas, interceptarRutina } from './herramientas'
export { crearHerramientaNoticias } from './noticias'
export { ErrorRutina } from './validacion'
export { componerMensaje, type InformeRutina, type ResultadoPaso } from './informe'
export { normalizar, puntuarFrase } from './texto'

export interface RoutineEngineDeps {
  dataDir: string
  brain: { send(conversationId: string | null, text: string): Promise<{ conversationId: string }> }
  tools: { list(): ToolDefinition[]; execute(call: ToolCall, ctx: ToolContext): Promise<ToolResult> }
  settings: SettingsStore
  notify?(titulo: string, cuerpo: string): void
  ahora?: () => Date
  /** pausa de los pasos «esperar» (inyectable en pruebas) */
  dormir?: (ms: number, signal?: AbortSignal) => Promise<void>
  /** intervalo de revisión del programador en ms (30 s) */
  intervaloMs?: number
}

export interface RoutineEngine {
  list(): Routine[]
  get(id: string): Routine | null
  save(r: Omit<Routine, 'id'> & { id?: string }): Routine
  /** borra una rutina propia; las integradas lanzan ErrorRutina */
  remove(id: string): void
  /**
   * Ejecuta los pasos y envía el resumen al cerebro. Con `conversationId` el resumen va a esa
   * conversación (útil al interceptar lo que dice el usuario); si no, se abre una nueva.
   */
  run(id: string, opciones?: { conversationId?: string | null }): Promise<{ conversationId: string }>
  /** ejecuta los pasos sin pasar por el cerebro (lo usa la herramienta ejecutar_rutina) */
  ejecutarPasos(id: string, signal?: AbortSignal): Promise<InformeRutina>
  /** rutina activa cuya frase coincide con lo dicho, o null */
  matchPhrase(texto: string): Routine | null
  /** igual que matchPhrase pero con la puntuación (0..1) */
  matchScored(texto: string): { routine: Routine; score: number } | null
  /** busca por nombre o frase, incluidas las desactivadas */
  findByName(nombre: string): Routine | null
  /** arranca el programador (revisa cada 30 s) */
  start(): void
  stop(): void
  /** una pasada del programador (se expone para pruebas) */
  revisarProgramacion(): Promise<void>
}

/** puntuación mínima para considerar que una frase coincide */
export const UMBRAL_COINCIDENCIA = 0.8
const MAX_RESULTADO = 1500

const clon = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T
const p2 = (n: number): string => String(n).padStart(2, '0')
const claveMinuto = (d: Date): string => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`
const normNombreHerramienta = (s: string): string => s.toLowerCase().replace(/[-\s.]/g, '_')

const dormirReal = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal?.aborted) return resolve()
    const t = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t)
        resolve()
      },
      { once: true }
    )
  })

export function createRoutineEngine(deps: RoutineEngineDeps): RoutineEngine {
  const archivo = join(deps.dataDir, 'rutinas.json')
  const ahora = deps.ahora ?? ((): Date => new Date())
  const dormir = deps.dormir ?? dormirReal
  const intervalo = deps.intervaloMs ?? 30_000

  let rutinas: Routine[] = cargar()
  let temporizador: ReturnType<typeof setInterval> | null = null
  const enCurso = new Map<string, Promise<InformeRutina>>()
  /** id → minuto en que el programador ya la lanzó (evita duplicados aunque falle el guardado) */
  const disparadas = new Map<string, string>()

  function cargar(): Routine[] {
    const crudo = leerJson<unknown>(archivo, null)
    const lista: unknown[] = Array.isArray(crudo) ? crudo : Array.isArray((crudo as { rutinas?: unknown[] } | null)?.rutinas) ? (crudo as { rutinas: unknown[] }).rutinas : []
    const salida: Routine[] = []
    const ids = new Set<string>()
    let migradas = false
    for (const x of lista) {
      try {
        const o = x as Record<string, unknown>
        const id = typeof o['id'] === 'string' && o['id'] ? o['id'] : randomUUID()
        if (ids.has(id)) continue
        const base = sanearRutina(o)
        const lastRunAt = typeof o['lastRunAt'] === 'number' && Number.isFinite(o['lastRunAt']) ? o['lastRunAt'] : undefined
        const r: Routine = { id, ...base, ...(IDS_INTEGRADAS.has(id) ? { builtin: true } : {}), ...(lastRunAt ? { lastRunAt } : {}) }
        const migrada = migrarRutinaIntegrada(r)
        if (migrada !== r) migradas = true
        salida.push(migrada)
        ids.add(id)
      } catch (e) {
        console.warn('[zenpas] rutina inválida descartada', (e as Error).message)
      }
    }
    let faltaban = crudo === null || migradas
    for (const r of rutinasIntegradas())
      if (!ids.has(r.id)) {
        salida.push(r)
        faltaban = true
      }
    if (faltaban) guardarLista(salida)
    return salida
  }

  function guardarLista(lista: Routine[]): void {
    try {
      escribirJsonAtomico(archivo, { version: 1, rutinas: lista })
    } catch (e) {
      console.error('[zenpas] no se pudieron guardar las rutinas', e)
    }
  }
  const guardar = (): void => guardarLista(rutinas)

  const buscar = (id: string): Routine | undefined => rutinas.find((r) => r.id === id)

  const palabrasAsistente = (): string[] => {
    try {
      const s = deps.settings.get()
      return [s.assistantName ?? '', ...(s.voice?.wakeWords ?? [])].filter(Boolean)
    } catch {
      return []
    }
  }

  const puntuar = (texto: string, lista: Routine[]): { routine: Routine; score: number; largo: number } | null => {
    const extra = palabrasAsistente()
    let mejor: { routine: Routine; score: number; largo: number } | null = null
    for (const r of lista) {
      for (const frase of [...r.phrases, r.name]) {
        const score = puntuarFrase(texto, frase, extra)
        const largo = normalizar(frase).length
        if (!mejor || score > mejor.score || (score === mejor.score && largo > mejor.largo)) mejor = { routine: r, score, largo }
      }
    }
    return mejor
  }

  const matchScored = (texto: string): { routine: Routine; score: number } | null => {
    if (!normalizar(texto)) return null
    const m = puntuar(
      texto,
      rutinas.filter((r) => r.enabled)
    )
    return m && m.score >= UMBRAL_COINCIDENCIA ? { routine: clon(m.routine), score: m.score } : null
  }

  const ejecutarPaso = async (rutina: Routine, paso: Extract<RoutineStep, { kind: 'herramienta' }>, indice: number, signal?: AbortSignal): Promise<ResultadoPaso> => {
    let disponibles: ToolDefinition[] = []
    try {
      disponibles = deps.tools.list()
    } catch {
      /* si falla el listado se intenta igualmente */
    }
    const nombre = normNombreHerramienta(paso.tool)
    if (disponibles.length && !disponibles.some((t) => normNombreHerramienta(t.name) === nombre))
      return { indice, herramienta: paso.tool, estado: 'omitido', texto: 'esta acción no está disponible o está desactivada en este equipo.' }
    try {
      const r = await deps.tools.execute(
        { id: randomUUID(), name: paso.tool, arguments: clon(paso.args ?? {}) },
        { conversationId: `rutina:${rutina.id}`, confirm: async () => false, signal }
      )
      const texto = String(r?.content ?? '').trim() || (r?.ok ? 'hecho.' : 'error sin detalles.')
      return { indice, herramienta: paso.tool, estado: r?.ok ? 'ok' : 'error', texto: texto.length > MAX_RESULTADO ? texto.slice(0, MAX_RESULTADO) + '…' : texto }
    } catch (e) {
      return { indice, herramienta: paso.tool, estado: 'error', texto: (e as Error)?.message || String(e) }
    }
  }

  const marcarEjecucion = (id: string): void => {
    const r = buscar(id)
    if (!r) return
    r.lastRunAt = ahora().getTime()
    guardar()
  }

  const ejecutarPasos = (id: string, signal?: AbortSignal): Promise<InformeRutina> => {
    const previa = enCurso.get(id)
    if (previa) return previa
    const r = buscar(id)
    if (!r) return Promise.reject(new ErrorRutina('Esa rutina ya no existe.'))
    const rutina = clon(r)
    const promesa = (async (): Promise<InformeRutina> => {
      marcarEjecucion(id)
      const informe: InformeRutina = { rutina, resultados: [], decir: [], pedir: [] }
      let n = 0
      for (const paso of rutina.steps) {
        if (signal?.aborted) break
        switch (paso.kind) {
          case 'herramienta':
            informe.resultados.push(await ejecutarPaso(rutina, paso, ++n, signal))
            break
          case 'esperar':
            await dormir(Math.max(0, Math.min(600, paso.seconds)) * 1000, signal)
            break
          case 'decir':
            informe.decir.push(paso.text)
            break
          case 'pedir':
            informe.pedir.push(paso.prompt)
            break
        }
      }
      return informe
    })().finally(() => enCurso.delete(id))
    enCurso.set(id, promesa)
    return promesa
  }

  /** ejecuciones completas en curso: pulsar ▶ dos veces no lanza dos veces la rutina */
  const ejecuciones = new Map<string, Promise<{ conversationId: string }>>()
  const run = (id: string, opciones: { conversationId?: string | null } = {}): Promise<{ conversationId: string }> => {
    const previa = ejecuciones.get(id)
    if (previa) return previa
    const promesa = (async () => {
      const informe = await ejecutarPasos(id)
      return deps.brain.send(opciones.conversationId ?? null, componerMensaje(informe))
    })().finally(() => ejecuciones.delete(id))
    ejecuciones.set(id, promesa)
    return promesa
  }

  const tocaAhora = (r: Routine, d: Date): boolean => {
    if (!r.enabled || !r.schedule) return false
    const [h, m] = r.schedule.time.split(':').map(Number)
    if (h !== d.getHours() || m !== d.getMinutes()) return false
    if (r.schedule.days.length && !r.schedule.days.includes(d.getDay())) return false
    const clave = claveMinuto(d)
    if (disparadas.get(r.id) === clave) return false
    if (r.lastRunAt && claveMinuto(new Date(r.lastRunAt)) === clave) return false
    return true
  }

  const revisarProgramacion = async (): Promise<void> => {
    const d = ahora()
    const pendientes = rutinas.filter((r) => tocaAhora(r, d))
    await Promise.all(
      pendientes.map(async (r) => {
        disparadas.set(r.id, claveMinuto(d))
        deps.notify?.(`Rutina «${r.name}»`, 'Empezando la rutina programada…')
        try {
          await run(r.id)
        } catch (e) {
          deps.notify?.(`No se pudo completar «${r.name}»`, (e as Error)?.message || String(e))
        }
      })
    )
  }

  return {
    list: () => clon(rutinas),
    get: (id) => {
      const r = buscar(id)
      return r ? clon(r) : null
    },
    save(entrada) {
      const base = sanearRutina(entrada)
      const id = typeof entrada.id === 'string' && entrada.id ? entrada.id : undefined
      const existente = id ? buscar(id) : undefined
      const nueva: Routine = {
        id: existente?.id ?? id ?? randomUUID(),
        ...base,
        ...(existente?.builtin || (id && IDS_INTEGRADAS.has(id)) ? { builtin: true } : {}),
        ...(existente?.lastRunAt ? { lastRunAt: existente.lastRunAt } : {})
      }
      // si cambia el horario se permite que vuelva a dispararse
      if (existente && JSON.stringify(existente.schedule) !== JSON.stringify(nueva.schedule)) disparadas.delete(nueva.id)
      rutinas = existente ? rutinas.map((r) => (r.id === nueva.id ? nueva : r)) : [...rutinas, nueva]
      guardar()
      return clon(nueva)
    },
    remove(id) {
      const r = buscar(id)
      if (!r) return
      if (r.builtin || IDS_INTEGRADAS.has(id)) throw new ErrorRutina(`«${r.name}» es una rutina integrada: no se puede borrar, pero puedes desactivarla.`)
      rutinas = rutinas.filter((x) => x.id !== id)
      disparadas.delete(id)
      guardar()
    },
    run,
    ejecutarPasos,
    matchScored,
    matchPhrase: (texto) => matchScored(texto)?.routine ?? null,
    findByName(nombre) {
      const n = normalizar(nombre)
      if (!n) return null
      const exacta = rutinas.find((r) => normalizar(r.name) === n || r.phrases.some((f) => normalizar(f) === n))
      if (exacta) return clon(exacta)
      const m = puntuar(nombre, rutinas)
      return m && m.score >= UMBRAL_COINCIDENCIA ? clon(m.routine) : null
    },
    start() {
      if (temporizador) return
      temporizador = setInterval(() => {
        void revisarProgramacion().catch((e) => console.error('[zenpas] programador de rutinas', e))
      }, intervalo)
      temporizador.unref?.()
      void revisarProgramacion().catch((e) => console.error('[zenpas] programador de rutinas', e))
    },
    stop() {
      if (temporizador) clearInterval(temporizador)
      temporizador = null
    },
    revisarProgramacion
  }
}
