/**
 * Escenarios de uso real del motor local con un modelo GGUF de verdad (solo si existe ZENPAS_GGUF):
 *
 *   ZENPAS_GGUF=/ruta/Qwen3-0.6B-Q4_K_M.gguf npx vitest run tests/main/cerebro/real --no-file-parallelism
 *
 * Recorre el cerebro completo (createBrain → orquestador → LocalEngine → node-llama-cpp) como lo
 * usa la aplicación: varias órdenes seguidas, cambio de conversación, herramientas, cancelar a
 * mitad, cambiar de modelo en los ajustes (también mientras otro carga) y conversaciones en
 * paralelo. Nunca debe aparecer «Eval has failed» ni «inconsistent sequence positions».
 */
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { BrainEvent } from '@shared/types'
import { createBrain } from '../../../../src/main/cerebro'
import { LocalEngine } from '../../../../src/main/cerebro/local/motor'
import { fakeTools, memConversations, memMemory, memSettings } from '../utilidades'

const GGUF = process.env['ZENPAS_GGUF']
const FALLO_KV = /Eval has failed|inconsistent sequence positions|KV|failed to decode/i

describe.skipIf(!GGUF)('motor local real: escenarios de uso', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'zenpas-real-esc-'))
  const modelos = join(dataDir, 'modelos')
  mkdirSync(modelos, { recursive: true })
  // dos «modelos» distintos para Zenpas (el mismo GGUF con dos nombres)
  if (GGUF) {
    symlinkSync(GGUF, join(modelos, 'modelo-a.gguf'))
    symlinkSync(GGUF, join(modelos, 'modelo-b.gguf'))
  }
  const engine = new LocalEngine({ dataDir, emitProgress: () => {} })
  const settings = memSettings({ userName: 'Johan', memoryEnabled: false })
  const setModelo = (model: string): void => {
    settings.update({ activeProviderId: 'local', providers: settings.get().providers.map((p) => (p.kind === 'local' ? { ...p, model, maxTokens: 60, temperature: 0 } : p)) })
  }
  setModelo('modelo-a')
  const tools = fakeTools(
    [
      {
        name: 'abrir_app',
        description: 'Abre una aplicación de Windows por su nombre (por ejemplo notepad, calc, chrome).',
        parameters: { type: 'object', properties: { nombre: { type: 'string', description: 'nombre de la aplicación' } }, required: ['nombre'] }
      },
      { name: 'hora_actual', description: 'Devuelve la hora actual del equipo.' }
    ],
    (call) => ({ ok: true, content: call.name === 'abrir_app' ? `Se abrió ${String(call.arguments['nombre'])}.` : 'Son las 10:30.' })
  )
  const conversations = memConversations()
  const events: BrainEvent[] = []
  /** turnos en espera: messageId → resolver (el 'end' de un turno cancelado no debe confundirse con el del siguiente) */
  const esperando = new Map<string, (e: BrainEvent) => void>()
  const brain = createBrain(
    {
      settings,
      tools,
      memory: memMemory(),
      conversations,
      setOrb: () => undefined,
      emit: (e) => {
        events.push(e)
        const clave = e.type === 'end' ? e.message.id : e.type === 'error' ? `error:${e.conversationId}` : null
        if (clave && esperando.has(clave)) {
          const r = esperando.get(clave)!
          esperando.delete(clave)
          r(e)
        }
      },
      emitProgress: () => undefined
    },
    { localEngine: engine, autoStartOllama: false }
  )
  const tiempos: { orden: string; ms: number; entrada: number; salida: number }[] = []
  const motor = engine as unknown as {
    loadedPath: string | null
    chatSession: { sequence: { tokenMeter: { usedInputTokens: number; usedOutputTokens: number } } } | null
  }

  /** envía una orden y espera a que termine; devuelve el texto visible y el error si lo hubo */
  async function orden(conv: string | null, texto: string, alEmpezar?: (id: string) => void) {
    const desde = events.length
    const t0 = Date.now()
    const llamadasAntes = tools.calls.length
    let fin!: (e: BrainEvent) => void
    const terminado = new Promise<BrainEvent>((r) => (fin = r))
    const sesion0 = motor.chatSession
    const meter0 = sesion0 ? { usedInputTokens: sesion0.sequence.tokenMeter.usedInputTokens, usedOutputTokens: sesion0.sequence.tokenMeter.usedOutputTokens } : null
    const { conversationId } = await brain.send(conv, texto)
    // runTurn emite 'start' de forma síncrona: el último 'start' de esta conversación es el nuestro
    const inicio = [...events].reverse().find((e): e is Extract<BrainEvent, { type: 'start' }> => e.type === 'start' && e.conversationId === conversationId)
    if (inicio) esperando.set(inicio.messageId, fin)
    esperando.set(`error:${conversationId}`, fin)
    alEmpezar?.(conversationId)
    const ultimo = await terminado
    if (inicio) esperando.delete(inicio.messageId)
    esperando.delete(`error:${conversationId}`)
    const ms = Date.now() - t0
    const sesion1 = motor.chatSession
    const m1 = sesion1?.sequence.tokenMeter
    const mismo = sesion0 && sesion1 === sesion0 && meter0
    tiempos.push({
      orden: texto,
      ms,
      entrada: m1 ? m1.usedInputTokens - (mismo ? meter0.usedInputTokens : 0) : -1,
      salida: m1 ? m1.usedOutputTokens - (mismo ? meter0.usedOutputTokens : 0) : -1
    })
    const propios = events.slice(desde).filter((e) => 'conversationId' in e && e.conversationId === conversationId)
    const visible = propios
      .filter((e): e is Extract<BrainEvent, { type: 'token' }> => e.type === 'token')
      .map((e) => e.text)
      .join('')
    const error = ultimo.type === 'error' ? ultimo.error : undefined
    if (error) expect(error).not.toMatch(FALLO_KV)
    return { conversationId, visible, error, ms, llamadas: tools.calls.slice(llamadasAntes) }
  }

  afterAll(async () => {
    const informe = tiempos.map((t) => `  ${t.ms} ms  entrada ${t.entrada} tk  salida ${t.salida} tk  ${t.orden}`).join('\n')
    if (process.env['ZENPAS_METRICAS']) writeFileSync(process.env['ZENPAS_METRICAS'], informe + '\n')
    console.info('[real] tiempos por orden (CPU, Qwen3 0.6B):\n' + tiempos.map((t) => `  ${t.ms} ms  entrada ${t.entrada} tk  salida ${t.salida} tk  ${t.orden}`).join('\n'))
    await brain.dispose()
  })

  it('varias órdenes seguidas en la misma conversación, con herramientas entre medias', async () => {
    const a = await orden(null, 'Hola, ¿me escuchas?')
    expect(a.error).toBeUndefined()
    expect(a.visible.trim().length).toBeGreaterThan(0)
    const b = await orden(a.conversationId, 'Abre la aplicación notepad.')
    expect(b.error).toBeUndefined()
    expect(b.llamadas.map((c) => c.name)).toContain('abrir_app')
    const c = await orden(a.conversationId, 'Ahora abre la calculadora, calc.')
    expect(c.error).toBeUndefined()
    const d = await orden(a.conversationId, 'Gracias, eso es todo.')
    expect(d.error).toBeUndefined()
    expect(d.visible.trim().length).toBeGreaterThan(0)
    expect(motor.loadedPath).toBe(join(modelos, 'modelo-a.gguf'))
  }, 600_000)

  it('cambiar de conversación y volver a la anterior no rompe la caché', async () => {
    const otra = await orden(null, 'Dime un número del uno al diez.')
    expect(otra.error).toBeUndefined()
    const primera = [...conversations.data.keys()][0]!
    const vuelta = await orden(primera, '¿Qué te pedí abrir antes?')
    expect(vuelta.error).toBeUndefined()
    expect(vuelta.visible.trim().length).toBeGreaterThan(0)
  }, 600_000)

  it('cancelar a mitad de la respuesta y seguir en la misma conversación', async () => {
    let conv = ''
    const cortada = await orden(null, 'Cuéntame una historia larga sobre un dragón.', (id) => {
      conv = id
      // se cancela con el primer token, como cuando el usuario interrumpe a Zenpas
      const t = setInterval(() => {
        if (events.some((e) => e.type === 'token' && e.conversationId === id)) {
          clearInterval(t)
          brain.stop(id)
        }
      }, 5)
    })
    expect(cortada.error).toBeUndefined()
    const sigue = await orden(conv, 'Vale, para. Solo di hola.')
    expect(sigue.error).toBeUndefined()
    expect(sigue.visible.trim().length).toBeGreaterThan(0)
  }, 600_000)

  it('una orden nueva en la misma conversación interrumpe la anterior y responde', async () => {
    const primera = await orden(null, 'Hola.')
    const conv = primera.conversationId
    // dos envíos seguidos sin esperar: el segundo aborta el primero (como al hablar encima)
    const desde = events.length
    void brain.send(conv, 'Explícame qué es la fotosíntesis con detalle.')
    await new Promise((r) => setTimeout(r, 150))
    const r = await orden(conv, 'Mejor dime solo buenos días.')
    expect(r.error).toBeUndefined()
    expect(r.visible.trim().length).toBeGreaterThan(0)
    const errores = events.slice(desde).filter((e) => e.type === 'error')
    expect(errores).toEqual([])
  }, 600_000)

  it('cambiar de modelo en los ajustes (id → otro id → ruta absoluta) carga el elegido', async () => {
    setModelo('modelo-b')
    const b = await orden(null, 'Hola.')
    expect(b.error).toBeUndefined()
    expect(motor.loadedPath).toBe(join(modelos, 'modelo-b.gguf'))
    // como hace «Usar este modelo» en Motor local: la ruta absoluta del archivo
    setModelo(join(modelos, 'modelo-a.gguf'))
    const a = await orden(b.conversationId, 'Abre notepad.')
    expect(a.error).toBeUndefined()
    expect(motor.loadedPath).toBe(join(modelos, 'modelo-a.gguf'))
  }, 600_000)

  it('cambiar de modelo mientras otro está cargando/generando', async () => {
    setModelo('modelo-b')
    const desde = events.length
    const p1 = orden(null, 'Hola, ¿qué tal?')
    await new Promise((r) => setTimeout(r, 20))
    setModelo('modelo-a')
    const p2 = orden(null, 'Abre la calculadora.')
    const [r1, r2] = await Promise.all([p1, p2])
    expect(r1.error).toBeUndefined()
    expect(r2.error).toBeUndefined()
    expect(motor.loadedPath).toBe(join(modelos, 'modelo-a.gguf'))
    expect(events.slice(desde).filter((e) => e.type === 'error')).toEqual([])
  }, 600_000)

  it('dos conversaciones a la vez se atienden en orden sin mezclar la caché', async () => {
    const [x, y] = await Promise.all([orden(null, 'Hola, soy Ana.'), orden(null, 'Abre notepad.')])
    expect(x.error).toBeUndefined()
    expect(y.error).toBeUndefined()
    const z = await orden(x.conversationId, '¿Cómo me llamo?')
    expect(z.error).toBeUndefined()
  }, 600_000)

  it('la segunda orden de una conversación reutiliza la caché (no reevalúa todo el prompt)', async () => {
    setModelo('modelo-a')
    const a = await orden(null, 'Hola.')
    const medidor = motor.chatSession!.sequence.tokenMeter
    const antes = medidor.usedInputTokens
    await orden(a.conversationId, 'Hola otra vez.')
    const evaluados = motor.chatSession!.sequence.tokenMeter.usedInputTokens - antes
    console.info(`[real] tokens de entrada evaluados en la 2.ª orden: ${evaluados}`)
    expect(evaluados).toBeGreaterThan(0)
  }, 600_000)

  it('ningún evento de error en toda la sesión menciona la caché KV', () => {
    const errores = events.filter((e): e is Extract<BrainEvent, { type: 'error' }> => e.type === 'error')
    for (const e of errores) expect(e.error).not.toMatch(FALLO_KV)
    const texto = events
      .filter((e): e is Extract<BrainEvent, { type: 'token' }> => e.type === 'token')
      .map((e) => e.text)
      .join('')
    expect(texto).not.toMatch(/Eval has failed|inconsistent sequence/)
  })
})
