import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { ToolCall, ToolDefinition, ToolResult } from '@shared/types'
import type { ToolContext } from '../../../src/main/contratos'
import { componerMensaje, createRoutineEngine, crearHerramientasRutinas, interceptarRutina, type RoutineEngineDeps } from '../../../src/main/rutinas'
import { ID_BUENAS_NOCHES, ID_BUENOS_DIAS, ID_MODO_CINE, ID_MODO_TRABAJO } from '../../../src/main/rutinas/integradas'
import { parsearRss, urlNoticias } from '../../../src/main/rutinas/noticias'
import { normalizar, puntuarFrase } from '../../../src/main/rutinas/texto'
import { ajustesFalsos, carpetaTemporal } from '../herramientas/ayudas'

const def = (name: string, enabled = true): ToolDefinition => ({ name, description: name, parameters: { type: 'object', properties: {} }, risk: 'seguro', source: 'integrada', enabled })

/** Sistema de herramientas falso: respuestas por nombre; una función puede lanzar. */
function herramientasFalsas(respuestas: Record<string, ToolResult | ((c: ToolCall) => Promise<ToolResult> | ToolResult)>) {
  const llamadas: { call: ToolCall; ctx: ToolContext }[] = []
  return {
    llamadas,
    list: () => Object.keys(respuestas).map((n) => def(n)),
    async execute(call: ToolCall, ctx: ToolContext): Promise<ToolResult> {
      llamadas.push({ call, ctx })
      const r = respuestas[call.name]
      if (!r) return { ok: false, content: `No existe ${call.name}` }
      return typeof r === 'function' ? r(call) : r
    }
  }
}

function montar(opc: Partial<RoutineEngineDeps> & { dataDir?: string } = {}) {
  const dataDir = opc.dataDir ?? carpetaTemporal('zenpas-rutinas-')
  const enviados: { conversationId: string | null; text: string }[] = []
  const brain = {
    send: vi.fn(async (conversationId: string | null, text: string) => {
      enviados.push({ conversationId, text })
      return { conversationId: conversationId ?? 'conv-nueva' }
    })
  }
  const tools = opc.tools ?? herramientasFalsas({})
  const notificaciones: string[] = []
  const engine = createRoutineEngine({
    dataDir,
    brain,
    tools,
    settings: ajustesFalsos(dataDir),
    notify: (t, c) => void notificaciones.push(`${t}: ${c}`),
    dormir: async () => undefined,
    ...opc
  })
  return { engine, dataDir, brain, enviados, tools, notificaciones }
}

const rutinaSimple = {
  name: 'Modo gaming',
  description: '',
  phrases: ['modo gaming', 'hora de jugar'],
  steps: [
    { kind: 'herramienta' as const, tool: 'abrir_aplicacion', args: { nombre: 'steam' } },
    { kind: 'decir' as const, text: 'A jugar.' }
  ],
  enabled: true
}

describe('normalización y coincidencia de frases', () => {
  it('quita acentos, signos y mayúsculas', () => {
    expect(normalizar('¡Buenos DÍAS, Zenpas!')).toBe('buenos dias zenpas')
    expect(normalizar('  Modo   película ')).toBe('modo pelicula')
  })

  it('ignora palabras de relleno y el nombre del asistente', () => {
    expect(puntuarFrase('buenos dias zenpas', 'buenos días')).toBe(1)
    expect(puntuarFrase('Activa el modo trabajo', 'modo trabajo')).toBe(1)
    expect(puntuarFrase('oye jarvis, pon el modo cine por favor', 'modo cine')).toBe(1)
  })

  it('tolera errores leves de transcripción', () => {
    expect(puntuarFrase('modo trabajos', 'modo trabajo')).toBeGreaterThan(0.85)
    expect(puntuarFrase('buenas noche', 'buenas noches')).toBeGreaterThan(0.85)
  })

  it('no confunde frases distintas', () => {
    expect(puntuarFrase('modo cine', 'modo trabajo')).toBeLessThan(0.8)
    expect(puntuarFrase('qué tiempo hace mañana en Bogotá', 'buenos días')).toBeLessThan(0.5)
  })

  it('matchPhrase encuentra la rutina integrada correcta', () => {
    const { engine } = montar()
    expect(engine.matchPhrase('buenos dias zenpas')?.id).toBe(ID_BUENOS_DIAS)
    expect(engine.matchPhrase('activa modo trabajo')?.id).toBe(ID_MODO_TRABAJO)
    expect(engine.matchPhrase('BUENAS NOCHES!!')?.id).toBe(ID_BUENAS_NOCHES)
    expect(engine.matchPhrase('pon el modo película')?.id).toBe(ID_MODO_CINE)
    expect(engine.matchPhrase('cuéntame un chiste')).toBeNull()
    expect(engine.matchPhrase('')).toBeNull()
  })

  it('también reconoce el nombre de la rutina y las frases de rutinas propias', () => {
    const { engine } = montar()
    const r = engine.save(rutinaSimple)
    expect(engine.matchPhrase('hora de jugar')?.id).toBe(r.id)
    expect(engine.matchPhrase('Modo Gaming')?.id).toBe(r.id)
  })

  it('las rutinas desactivadas no se disparan por voz', () => {
    const { engine } = montar()
    const cine = engine.get(ID_MODO_CINE)!
    engine.save({ ...cine, enabled: false })
    expect(engine.matchPhrase('modo cine')).toBeNull()
    // pero se siguen encontrando por nombre (para avisar de que está desactivada)
    expect(engine.findByName('modo cine')?.id).toBe(ID_MODO_CINE)
  })

  it('interceptarRutina solo actúa cuando la frase es claramente una rutina', () => {
    const { engine } = montar()
    expect(interceptarRutina(engine, 'Buenos días, Zenpas')?.id).toBe(ID_BUENOS_DIAS)
    expect(interceptarRutina(engine, 'activa el modo trabajo')?.id).toBe(ID_MODO_TRABAJO)
    expect(interceptarRutina(engine, 'buenos días, ¿qué tiempo va a hacer hoy en Medellín?')).toBeNull()
    expect(interceptarRutina(engine, 'buenos días qué tal')).toBeNull()
  })
})

describe('ejecución', () => {
  it('ejecuta las acciones en orden y envía un único mensaje al cerebro', async () => {
    const tools = herramientasFalsas({
      hora_fecha: { ok: true, content: 'Es lunes, 7 de diciembre de 2026, 07:00.' },
      clima: { ok: true, content: 'Bogotá: nublado, 14 °C.' },
      listar_recordatorios: { ok: true, content: 'r1: Reunión — 7/12/2026 10:00' },
      titulares_noticias: { ok: true, content: '1. Titular A (El Tiempo)' }
    })
    const { engine, enviados } = montar({ tools })
    const r = await engine.run(ID_BUENOS_DIAS)
    expect(r).toEqual({ conversationId: 'conv-nueva' })
    expect(tools.llamadas.map((l) => l.call.name)).toEqual(['hora_fecha', 'clima', 'listar_recordatorios', 'titulares_noticias'])
    expect(tools.llamadas[1]!.call.arguments).toEqual({ ciudad: 'Bogotá, Colombia' })
    expect(tools.llamadas[0]!.ctx.conversationId).toBe(`rutina:${ID_BUENOS_DIAS}`)
    expect(enviados).toHaveLength(1)
    const texto = enviados[0]!.text
    expect(enviados[0]!.conversationId).toBeNull()
    expect(texto).toMatch(/^Ejecuté la rutina «Buenos días»\. Resultados:/)
    expect(texto).toContain('2. clima (correcto): Bogotá: nublado, 14 °C.')
    expect(texto).toContain('Instrucciones de la rutina:')
    expect(texto.trim().endsWith('Resume para el usuario en voz natural y breve, en español, como JARVIS.')).toBe(true)
  })

  it('un fallo o una excepción en un paso no detiene la rutina y se reporta', async () => {
    const tools = herramientasFalsas({
      abrir_aplicacion: (c) => {
        if (c.arguments['nombre'] === 'vscode') throw new Error('VS Code no está instalado')
        return { ok: true, content: 'Abrí el navegador.' }
      },
      reproducir_musica: { ok: false, content: 'No hay conexión.' },
      modo_no_molestar: { ok: true, content: 'No molestar activado.' }
    })
    const { engine, enviados } = montar({ tools })
    await engine.run(ID_MODO_TRABAJO)
    expect(tools.llamadas).toHaveLength(3)
    const texto = enviados[0]!.text
    expect(texto).toContain('1. abrir_aplicacion (falló): VS Code no está instalado')
    expect(texto).toContain('2. reproducir_musica (falló): No hay conexión.')
    expect(texto).toContain('3. modo_no_molestar (correcto)')
    expect(texto).toContain('«Modo trabajo activado. Yo me encargo de las distracciones.»')
    expect(texto).toContain('Menciona brevemente lo que no se pudo hacer')
    expect(texto).toContain('No lo sustituyas por otra cosa')
  })

  it('omite las acciones que no existen en este equipo sin llamarlas', async () => {
    const tools = herramientasFalsas({ control_volumen: { ok: true, content: 'Volumen al 60 %.' } })
    const { engine, enviados } = montar({ tools })
    await engine.run(ID_MODO_CINE)
    expect(tools.llamadas.map((l) => l.call.name)).toEqual(['control_volumen'])
    expect(enviados[0]!.text).toContain('1. brillo_pantalla (omitido)')
  })

  it('los pasos esperar llaman a dormir y run respeta la conversación indicada', async () => {
    const dormir = vi.fn(async () => undefined)
    const { engine, enviados } = montar({ dormir })
    const r = engine.save({ ...rutinaSimple, steps: [{ kind: 'esperar', seconds: 2 }, { kind: 'pedir', prompt: 'Cuenta un chiste.' }] })
    const res = await engine.run(r.id, { conversationId: 'conv-actual' })
    expect(res.conversationId).toBe('conv-actual')
    expect(dormir).toHaveBeenCalledWith(2000, undefined)
    expect(enviados[0]!.text).toContain('(esta rutina no tiene acciones)')
    expect(enviados[0]!.text).toContain('- Cuenta un chiste.')
  })

  it('no lanza dos veces la misma rutina si se pide mientras se ejecuta', async () => {
    let soltar: () => void = () => undefined
    const tools = herramientasFalsas({ abrir_aplicacion: () => new Promise<ToolResult>((r) => (soltar = () => r({ ok: true, content: 'ok' }))) })
    const { engine, brain } = montar({ tools })
    const r = engine.save(rutinaSimple)
    const a = engine.run(r.id)
    const b = engine.run(r.id)
    await new Promise((x) => setTimeout(x, 5))
    soltar()
    await Promise.all([a, b])
    expect(brain.send).toHaveBeenCalledTimes(1)
  })

  it('rechaza ejecutar una rutina inexistente', async () => {
    const { engine } = montar()
    await expect(engine.run('no-existe')).rejects.toThrow(/ya no existe/)
  })

  it('componerMensaje admite otro cierre', () => {
    const m = componerMensaje({ rutina: { id: 'x', name: 'X', description: '', phrases: [], steps: [], enabled: true }, resultados: [], decir: ['Hola'], pedir: [] }, 'FIN')
    expect(m).toContain('«Hola»')
    expect(m.endsWith('FIN')).toBe(true)
  })
})

describe('programación', () => {
  it('ejecuta a la hora y día programados una sola vez por minuto, y notifica', async () => {
    let reloj = new Date(2026, 11, 7, 6, 59, 30) // lunes
    const tools = herramientasFalsas({ abrir_aplicacion: { ok: true, content: 'ok' } })
    const { engine, brain, notificaciones } = montar({ tools, ahora: () => reloj })
    const r = engine.save({ ...rutinaSimple, schedule: { time: '07:00', days: [1, 2, 3, 4, 5] } })
    await engine.revisarProgramacion()
    expect(brain.send).not.toHaveBeenCalled()
    reloj = new Date(2026, 11, 7, 7, 0, 5)
    await engine.revisarProgramacion()
    reloj = new Date(2026, 11, 7, 7, 0, 35)
    await engine.revisarProgramacion()
    expect(brain.send).toHaveBeenCalledTimes(1)
    expect(notificaciones[0]).toContain('Modo gaming')
    expect(engine.get(r.id)!.lastRunAt).toBe(new Date(2026, 11, 7, 7, 0, 5).getTime())
    // el sábado no toca
    reloj = new Date(2026, 11, 12, 7, 0, 10)
    await engine.revisarProgramacion()
    expect(brain.send).toHaveBeenCalledTimes(1)
    // el martes sí
    reloj = new Date(2026, 11, 8, 7, 0, 10)
    await engine.revisarProgramacion()
    expect(brain.send).toHaveBeenCalledTimes(2)
  })

  it('no repite tras reiniciar la app en el mismo minuto (lastRunAt persistido)', async () => {
    const reloj = new Date(2026, 11, 7, 22, 30, 1)
    const a = montar({ ahora: () => reloj })
    a.engine.save({ ...rutinaSimple, steps: [{ kind: 'decir', text: 'hola' }], schedule: { time: '22:30', days: [] } })
    await a.engine.revisarProgramacion()
    expect(a.brain.send).toHaveBeenCalledTimes(1)
    const b = montar({ dataDir: a.dataDir, ahora: () => new Date(2026, 11, 7, 22, 30, 40) })
    await b.engine.revisarProgramacion()
    expect(b.brain.send).not.toHaveBeenCalled()
  })

  it('ignora rutinas desactivadas o sin horario y las integradas no traen horario', async () => {
    const reloj = new Date(2026, 11, 7, 7, 0, 0)
    const { engine, brain } = montar({ ahora: () => reloj })
    const r = engine.save({ ...rutinaSimple, enabled: false, schedule: { time: '07:00', days: [] } })
    expect(engine.list().filter((x) => x.builtin).every((x) => !x.schedule)).toBe(true)
    await engine.revisarProgramacion()
    expect(brain.send).not.toHaveBeenCalled()
    expect(engine.get(r.id)!.enabled).toBe(false)
  })

  it('un error del cerebro se notifica y no rompe el programador', async () => {
    const reloj = new Date(2026, 11, 7, 8, 15, 0)
    const { engine, notificaciones } = montar({
      ahora: () => reloj,
      brain: {
        send: async () => {
          throw new Error('Sin proveedor configurado')
        }
      }
    })
    engine.save({ ...rutinaSimple, steps: [{ kind: 'decir', text: 'hola' }], schedule: { time: '8:15', days: [] } })
    await expect(engine.revisarProgramacion()).resolves.toBeUndefined()
    expect(notificaciones.some((n) => n.includes('Sin proveedor configurado'))).toBe(true)
  })

  it('start/stop usan un intervalo de 30 s', async () => {
    vi.useFakeTimers()
    try {
      const reloj = { d: new Date(2026, 11, 7, 6, 59, 50) }
      const { engine, brain } = montar({ ahora: () => reloj.d })
      engine.save({ ...rutinaSimple, steps: [{ kind: 'decir', text: 'hola' }], schedule: { time: '07:00', days: [] } })
      engine.start()
      engine.start() // idempotente
      reloj.d = new Date(2026, 11, 7, 7, 0, 20)
      await vi.advanceTimersByTimeAsync(30_000)
      expect(brain.send).toHaveBeenCalledTimes(1)
      engine.stop()
      reloj.d = new Date(2026, 11, 8, 7, 0, 20)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(brain.send).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('persistencia y rutinas integradas', () => {
  it('crea rutinas.json con las cuatro integradas la primera vez', () => {
    const { engine, dataDir } = montar()
    expect(engine.list().map((r) => r.id)).toEqual([ID_BUENOS_DIAS, ID_MODO_TRABAJO, ID_BUENAS_NOCHES, ID_MODO_CINE])
    expect(engine.list().every((r) => r.builtin)).toBe(true)
    const archivo = join(dataDir, 'rutinas.json')
    expect(existsSync(archivo)).toBe(true)
    expect(JSON.parse(readFileSync(archivo, 'utf8')).rutinas).toHaveLength(4)
  })

  it('guarda, edita y recarga rutinas propias', () => {
    const a = montar()
    const r = a.engine.save(rutinaSimple)
    expect(r.id).toBeTruthy()
    expect(r.builtin).toBeUndefined()
    a.engine.save({ ...r, name: 'Modo gaming 2', phrases: ['modo gaming', 'Modo Gaming', ' '] })
    const b = montar({ dataDir: a.dataDir })
    const cargada = b.engine.get(r.id)!
    expect(cargada.name).toBe('Modo gaming 2')
    expect(cargada.phrases).toEqual(['modo gaming']) // sin duplicados ni vacías
    b.engine.remove(r.id)
    expect(montar({ dataDir: a.dataDir }).engine.get(r.id)).toBeNull()
  })

  it('las integradas se pueden editar y desactivar pero no borrar', () => {
    const a = montar()
    expect(() => a.engine.remove(ID_BUENOS_DIAS)).toThrow(/no se puede borrar/)
    const bd = a.engine.get(ID_BUENOS_DIAS)!
    // aunque la interfaz mande builtin: false, sigue siendo integrada
    a.engine.save({ ...bd, builtin: false, enabled: false, steps: [{ kind: 'decir', text: 'Arriba.' }], schedule: { time: '07:00', days: [1, 2, 3, 4, 5] } })
    const b = montar({ dataDir: a.dataDir })
    const recargada = b.engine.get(ID_BUENOS_DIAS)!
    expect(recargada.builtin).toBe(true)
    expect(recargada.enabled).toBe(false)
    expect(recargada.steps).toEqual([{ kind: 'decir', text: 'Arriba.' }])
    expect(recargada.schedule).toEqual({ time: '07:00', days: [1, 2, 3, 4, 5] })
    expect(b.engine.list()).toHaveLength(4)
  })

  it('restaura integradas que falten y descarta entradas inválidas del archivo', () => {
    const dataDir = carpetaTemporal('zenpas-rutinas-')
    writeFileSync(
      join(dataDir, 'rutinas.json'),
      JSON.stringify({ version: 1, rutinas: [{ id: 'propia', name: 'Propia', phrases: ['propia'], steps: [{ kind: 'decir', text: 'hola' }], enabled: true }, { id: 'rota', name: '', steps: [] }, 42] })
    )
    const { engine } = montar({ dataDir })
    const ids = engine.list().map((r) => r.id)
    expect(ids[0]).toBe('propia')
    expect(ids).not.toContain('rota')
    expect(ids).toContain(ID_MODO_CINE)
  })

  it('un archivo corrupto no rompe el arranque', () => {
    const dataDir = carpetaTemporal('zenpas-rutinas-')
    writeFileSync(join(dataDir, 'rutinas.json'), '{ esto no es json')
    const { engine } = montar({ dataDir })
    expect(engine.list()).toHaveLength(4)
  })

  it('valida las rutinas', () => {
    const { engine } = montar()
    expect(() => engine.save({ ...rutinaSimple, name: '  ' })).toThrow(/nombre/)
    expect(() => engine.save({ ...rutinaSimple, steps: [] })).toThrow(/al menos un paso/)
    expect(() => engine.save({ ...rutinaSimple, schedule: { time: '25:00', days: [] } })).toThrow(/HH:MM/)
    expect(() => engine.save({ ...rutinaSimple, steps: [{ kind: 'herramienta', tool: 'ejecutar_rutina', args: {} }] })).toThrow(/no puede/)
    expect(() => engine.save({ ...rutinaSimple, steps: [{ kind: 'esperar', seconds: 0 }] })).toThrow(/segundos/)
    const r = engine.save({ ...rutinaSimple, schedule: { time: '7:05', days: [5, 1, 1, 9] } })
    expect(r.schedule).toEqual({ time: '07:05', days: [1, 5] })
  })
})

describe('herramientas para el cerebro', () => {
  const ctx = { signal: new AbortController().signal, conversationId: 'c1' }

  it('ejecutar_rutina ejecuta por nombre y devuelve el informe', async () => {
    const tools = herramientasFalsas({ abrir_aplicacion: { ok: true, content: 'Abrí Steam.' } })
    const { engine, brain } = montar({ tools })
    engine.save(rutinaSimple)
    const [ejecutar] = crearHerramientasRutinas(() => engine)
    const r = await ejecutar!.run({ nombre: 'hora de jugar' }, ctx)
    expect(r.ok).toBe(true)
    expect(r.content).toContain('1. abrir_aplicacion (correcto): Abrí Steam.')
    expect(r.content).toContain('«A jugar.»')
    // dentro de una conversación no se abre otra: el cerebro ya está respondiendo
    expect(brain.send).not.toHaveBeenCalled()
  })

  it('ejecutar_rutina informa de rutinas inexistentes o desactivadas', async () => {
    const { engine } = montar()
    const cine = engine.get(ID_MODO_CINE)!
    engine.save({ ...cine, enabled: false })
    const [ejecutar] = crearHerramientasRutinas(engine)
    expect((await ejecutar!.run({ nombre: 'modo fiesta' }, ctx)).content).toMatch(/No hay ninguna rutina.*Buenos días/)
    expect((await ejecutar!.run({ nombre: 'modo cine' }, ctx)).content).toMatch(/desactivada/)
  })

  it('listar_rutinas y crear_rutina', async () => {
    const { engine } = montar()
    const herramientas = crearHerramientasRutinas(engine)
    const listar = herramientas.find((h) => h.name === 'listar_rutinas')!
    const crear = herramientas.find((h) => h.name === 'crear_rutina')!
    expect(listar.risk).toBe('seguro')
    expect(crear.risk).toBe('moderado')
    expect((await listar.run({}, ctx)).content).toContain('Buenos días')
    const r = await crear.run(
      {
        nombre: 'Modo lectura',
        frases: ['modo lectura'],
        pasos: [
          { tipo: 'herramienta', herramienta: 'brillo_pantalla', argumentos: { accion: 'establecer', cantidad: 50 } },
          { tipo: 'decir', texto: 'Buena lectura.' },
          { tipo: 'esperar', segundos: 3 }
        ],
        hora: '21:00',
        dias: [0, 6]
      },
      ctx
    )
    expect(r.ok).toBe(true)
    expect(r.content).toContain('21:00 los fines de semana')
    const creada = engine.matchPhrase('modo lectura')!
    expect(creada.steps).toEqual([
      { kind: 'herramienta', tool: 'brillo_pantalla', args: { accion: 'establecer', cantidad: 50 } },
      { kind: 'decir', text: 'Buena lectura.' },
      { kind: 'esperar', seconds: 3 }
    ])
    expect((await crear.run({ nombre: 'modo lectura', frases: [], pasos: [{ tipo: 'decir', texto: 'x' }] }, ctx)).ok).toBe(false)
    expect((await crear.run({ nombre: 'Vacía', frases: [], pasos: [{ tipo: 'volar' }] }, ctx)).content).toMatch(/tipo desconocido/)
  })

  it('el motor diferido avisa si aún no está listo', async () => {
    const [ejecutar] = crearHerramientasRutinas(() => null)
    await expect(ejecutar!.run({ nombre: 'x' }, ctx)).rejects.toThrow(/no están listas/)
  })
})

describe('titulares de noticias', () => {
  const RSS = `<?xml version="1.0"?><rss><channel><title>Google News</title>
    <item><title>El dólar cierra a la baja en Colombia - El Tiempo</title><link>https://n/1</link><pubDate>Mon, 07 Dec 2026 11:00:00 GMT</pubDate><source url="https://eltiempo.com">El Tiempo</source></item>
    <item><title><![CDATA[Lluvias &amp; deslizamientos en Antioquia - Semana]]></title><link>https://n/2</link><source url="https://semana.com">Semana</source></item>
    <item><title>El dólar cierra a la baja en Colombia - El Tiempo</title><source>El Tiempo</source></item>
    <item><title>Tercer titular sin fuente explícita del todo - Caracol Radio</title></item>
  </channel></rss>`

  it('extrae titular y medio, sin duplicados', () => {
    const t = parsearRss(RSS, 5)
    expect(t.map((x) => x.titulo)).toEqual(['El dólar cierra a la baja en Colombia', 'Lluvias & deslizamientos en Antioquia', 'Tercer titular sin fuente explícita del todo'])
    expect(t.map((x) => x.fuente)).toEqual(['El Tiempo', 'Semana', 'Caracol Radio'])
    expect(parsearRss(RSS, 1)).toHaveLength(1)
  })

  it('construye la URL de Google News es-419', () => {
    expect(urlNoticias(undefined, 'CO')).toBe('https://news.google.com/rss?hl=es-419&gl=CO&ceid=CO:es-419')
    expect(urlNoticias('Selección Colombia', 'xx')).toContain('search?q=Selecci%C3%B3n%20Colombia&hl=es-419&gl=CO')
  })

  it('la herramienta usa fetch y maneja errores', async () => {
    const ctx = { signal: new AbortController().signal, conversationId: 'c1' }
    const bien = vi.fn(async () => new Response(RSS, { status: 200 }))
    const noticias = crearHerramientasRutinas(() => null, { fetch: bien as unknown as typeof fetch }).find((h) => h.name === 'titulares_noticias')!
    const r = await noticias.run({ cantidad: 2 }, ctx)
    expect(r.ok).toBe(true)
    expect(r.content).toBe('1. El dólar cierra a la baja en Colombia (El Tiempo)\n2. Lluvias & deslizamientos en Antioquia (Semana)')
    const mal = crearHerramientasRutinas(() => null, { fetch: (async () => new Response('', { status: 503 })) as unknown as typeof fetch }).find((h) => h.name === 'titulares_noticias')!
    expect((await mal.run({}, ctx)).content).toMatch(/503/)
    const sinRed = crearHerramientasRutinas(() => null, {
      fetch: (async () => {
        throw new Error('ENOTFOUND')
      }) as unknown as typeof fetch
    }).find((h) => h.name === 'titulares_noticias')!
    expect((await sinRed.run({}, ctx)).content).toMatch(/ENOTFOUND/)
  })
})

describe('migración de «Modo trabajo»', () => {
  it('quita «abrir navegador» de la copia guardada (abría Google y luego YouTube aparte)', async () => {
    const { migrarRutinaIntegrada, rutinasIntegradas, ID_MODO_TRABAJO: ID } = await import('../../../src/main/rutinas/integradas')
    const actual = rutinasIntegradas().find((r) => r.id === ID)!
    const vieja = { ...actual, steps: [{ kind: 'herramienta' as const, tool: 'abrir_aplicacion', args: { nombre: 'navegador' } }, ...actual.steps] }
    const m = migrarRutinaIntegrada(vieja)
    expect(m.steps.some((p) => p.kind === 'herramienta' && p.tool === 'abrir_aplicacion' && (p.args as any).nombre === 'navegador')).toBe(false)
    expect(m.steps.map((p) => (p.kind === 'herramienta' ? p.tool : p.kind))).toEqual(['abrir_aplicacion', 'reproducir_musica', 'modo_no_molestar', 'decir'])
    expect(migrarRutinaIntegrada(actual)).toBe(actual)
  })
})
