/** Herramientas para que el cerebro use y cree rutinas por voz, y el atajo de intercepción. */
import type { Routine, RoutineStep } from '@shared/types'
import { fallo, ok, type Herramienta } from '../herramientas/tipos'
import type { RoutineEngine } from './index'
import { componerMensaje } from './informe'
import { crearHerramientaNoticias } from './noticias'
import { normalizar } from './texto'
import { ErrorRutina } from './validacion'

/** puntuación mínima para interceptar sin pasar por el modelo: la frase debe ser casi todo lo dicho */
export const UMBRAL_INTERCEPTAR = 0.9
const MAX_PALABRAS_INTERCEPTAR = 10

/**
 * Si lo que dijo el usuario es claramente la frase de una rutina activa («buenos días, Zenpas»),
 * devuelve la rutina para ejecutarla directamente; si no (frases largas, dudosas), null.
 */
export function interceptarRutina(engine: Pick<RoutineEngine, 'matchScored'>, texto: string): Routine | null {
  const n = normalizar(texto)
  if (!n || n.split(' ').length > MAX_PALABRAS_INTERCEPTAR) return null
  const m = engine.matchScored(texto)
  return m && m.score >= UMBRAL_INTERCEPTAR ? m.routine : null
}

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']

export function describirHorario(r: Routine): string {
  if (!r.schedule) return 'sin horario'
  const d = r.schedule.days
  const dias =
    !d.length || d.length === 7
      ? 'todos los días'
      : d.join(',') === '1,2,3,4,5'
        ? 'de lunes a viernes'
        : d.join(',') === '0,6'
          ? 'los fines de semana'
          : d.map((x) => DIAS[x]).join(', ')
  return `${r.schedule.time} ${dias}`
}

function describirPaso(p: RoutineStep): string {
  switch (p.kind) {
    case 'herramienta':
      return `acción ${p.tool}${Object.keys(p.args).length ? ` ${JSON.stringify(p.args)}` : ''}`
    case 'decir':
      return `decir «${p.text}»`
    case 'pedir':
      return `pedir «${p.prompt}»`
    case 'esperar':
      return `esperar ${p.seconds} s`
  }
}

/** Convierte los pasos que manda el modelo (en español) al formato interno. */
function pasosDesdeModelo(crudos: unknown): unknown[] {
  if (!Array.isArray(crudos)) return []
  return crudos.map((x) => {
    const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
    const tipo = normalizar(String(o['tipo'] ?? o['kind'] ?? ''))
    if (['herramienta', 'accion', 'tool'].includes(tipo))
      return { kind: 'herramienta', tool: o['herramienta'] ?? o['tool'], args: o['argumentos'] ?? o['args'] ?? {} }
    if (tipo === 'decir') return { kind: 'decir', text: o['texto'] ?? o['text'] }
    if (tipo === 'pedir') return { kind: 'pedir', prompt: o['texto'] ?? o['prompt'] ?? o['instruccion'] }
    if (tipo === 'esperar') return { kind: 'esperar', seconds: o['segundos'] ?? o['seconds'] }
    return { kind: tipo }
  })
}

type FuenteMotor = RoutineEngine | (() => RoutineEngine | null | undefined)

/**
 * Herramientas de rutinas para el cerebro. `engine` puede ser una función: así se pueden registrar
 * las herramientas antes de crear el motor (que a su vez necesita el sistema de herramientas).
 * Incluye también titulares_noticias, que usa la rutina «Buenos días».
 */
export function crearHerramientasRutinas(engine: FuenteMotor, opciones: { fetch?: typeof fetch } = {}): Herramienta[] {
  const motor = (): RoutineEngine => {
    const m = typeof engine === 'function' ? engine() : engine
    if (!m) throw new Error('Las rutinas aún no están listas; inténtalo en unos segundos.')
    return m
  }
  return [
    {
      name: 'ejecutar_rutina',
      description:
        'Ejecuta una rutina del usuario por su nombre o frase (p. ej. "Buenos días", "Modo trabajo", "Modo cine"). Devuelve los resultados de cada acción y las instrucciones para responder.',
      parameters: { type: 'object', properties: { nombre: { type: 'string', minLength: 1, maxLength: 100, description: 'Nombre o frase de la rutina' } }, required: ['nombre'] },
      risk: 'seguro',
      source: 'integrada',
      // las acciones de la rutina pueden pedir confirmación (hasta 2 min cada una) o esperar
      timeoutMs: 600_000,
      async run(args, { signal }) {
        const m = motor()
        const r = m.findByName(String(args['nombre'] ?? ''))
        if (!r) {
          const nombres = m.list().map((x) => x.name)
          return fallo(`No hay ninguna rutina llamada «${String(args['nombre'])}». Rutinas disponibles: ${nombres.join(', ') || 'ninguna'}.`)
        }
        if (!r.enabled) return fallo(`La rutina «${r.name}» está desactivada. El usuario puede activarla en la sección Rutinas.`)
        const informe = await m.ejecutarPasos(r.id, signal)
        return ok(componerMensaje(informe, 'Ahora responde al usuario con un resumen breve y natural, como JARVIS, siguiendo las instrucciones de la rutina.'), {
          rutina: r.id,
          resultados: informe.resultados
        })
      }
    },
    {
      name: 'listar_rutinas',
      description: 'Lista las rutinas del usuario con sus frases de activación, horario y si están activas.',
      parameters: { type: 'object', properties: {} },
      risk: 'seguro',
      source: 'integrada',
      async run() {
        const lista = motor().list()
        if (!lista.length) return ok('No hay rutinas.')
        return ok(
          lista
            .map(
              (r) =>
                `• ${r.name}${r.enabled ? '' : ' (desactivada)'} — frases: ${r.phrases.map((f) => `«${f}»`).join(', ') || 'ninguna'}; horario: ${describirHorario(r)}; ${r.steps.length} paso${r.steps.length === 1 ? '' : 's'}`
            )
            .join('\n'),
          lista.map((r) => ({ id: r.id, name: r.name, enabled: r.enabled }))
        )
      }
    },
    {
      name: 'crear_rutina',
      description:
        'Crea una rutina nueva: una frase dispara varias acciones. Cada paso tiene "tipo": "herramienta" (con "herramienta" = nombre exacto de una herramienta disponible y "argumentos"), ' +
        '"decir" (con "texto" que se dirá literalmente), "pedir" (con "texto": instrucción libre para ti al final) o "esperar" (con "segundos"). ' +
        'Opcionalmente "hora" (HH:MM) y "dias" (0=domingo … 6=sábado) para programarla.',
      parameters: {
        type: 'object',
        properties: {
          nombre: { type: 'string', minLength: 1, maxLength: 80 },
          frases: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 80 }, maxItems: 20, description: 'Frases que la activan, p. ej. ["modo gaming", "hora de jugar"]' },
          pasos: {
            type: 'array',
            minItems: 1,
            maxItems: 30,
            items: {
              type: 'object',
              properties: {
                tipo: { type: 'string', enum: ['herramienta', 'decir', 'pedir', 'esperar'] },
                herramienta: { type: 'string' },
                argumentos: { type: 'object' },
                texto: { type: 'string' },
                segundos: { type: 'number', minimum: 1, maximum: 600 }
              },
              required: ['tipo']
            }
          },
          descripcion: { type: 'string', maxLength: 300 },
          hora: { type: 'string', pattern: '^\\d{1,2}:\\d{2}$', description: 'Hora local HH:MM (opcional)' },
          dias: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 }, description: '0=domingo … 6=sábado; vacío = todos los días' }
        },
        required: ['nombre', 'frases', 'pasos']
      },
      risk: 'moderado',
      source: 'integrada',
      resumen: (a) => {
        const pasos = Array.isArray(a['pasos']) ? a['pasos'].length : 0
        return `Crear la rutina «${String(a['nombre'])}» (${pasos} paso${pasos === 1 ? '' : 's'})${a['hora'] ? ` programada a las ${String(a['hora'])}` : ''}`
      },
      async run(args) {
        const m = motor()
        const nombre = String(args['nombre'] ?? '').trim()
        if (m.list().some((r) => normalizar(r.name) === normalizar(nombre))) return fallo(`Ya existe una rutina llamada «${nombre}». Elige otro nombre o pide al usuario que la edite en Rutinas.`)
        try {
          const r = m.save({
            name: nombre,
            description: String(args['descripcion'] ?? ''),
            phrases: Array.isArray(args['frases']) ? (args['frases'] as unknown[]).map(String) : [nombre],
            steps: pasosDesdeModelo(args['pasos']) as RoutineStep[],
            ...(args['hora'] ? { schedule: { time: String(args['hora']), days: Array.isArray(args['dias']) ? (args['dias'] as number[]) : [] } } : {}),
            enabled: true
          })
          return ok(
            `Rutina «${r.name}» creada. Se activa con: ${r.phrases.map((f) => `«${f}»`).join(', ') || `«${r.name}»`}. Horario: ${describirHorario(r)}. Pasos: ${r.steps.map(describirPaso).join('; ')}.`,
            { id: r.id }
          )
        } catch (e) {
          if (e instanceof ErrorRutina) return fallo(e.message)
          throw e
        }
      }
    },
    crearHerramientaNoticias(opciones.fetch)
  ]
}
