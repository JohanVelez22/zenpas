/**
 * Reutilización de la caché KV entre órdenes con un modelo REAL (solo si existe ZENPAS_GGUF).
 * En CPU cada token del prompt cuesta: si una orden obliga a reevaluar todo el prompt
 * (sistema + definiciones de herramientas + historial), la respuesta tarda decenas de segundos
 * con un modelo de 8B. Aquí se mide cuántos tokens se reevalúan en cada caso.
 */
import { mkdirSync, mkdtempSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { createLocalProvider, LocalEngine } from '../../../../src/main/cerebro/local/motor'
import { runTurn, type AgentDeps } from '../../../../src/main/cerebro/orquestador'
import { fakeTools, memConversations, memMemory, memSettings, provider } from '../utilidades'

const GGUF = process.env['ZENPAS_GGUF']

describe.skipIf(!GGUF)('motor local real: caché entre órdenes', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'zenpas-real-cache-'))
  mkdirSync(join(dataDir, 'modelos'), { recursive: true })
  if (GGUF) symlinkSync(GGUF, join(dataDir, 'modelos', 'm.gguf'))
  const engine = new LocalEngine({ dataDir, emitProgress: () => {} })
  const tools = fakeTools(
    [
      { name: 'abrir_app', description: 'Abre una aplicación de Windows por su nombre.', parameters: { type: 'object', properties: { nombre: { type: 'string' } }, required: ['nombre'] } },
      { name: 'hora_actual', description: 'Devuelve la hora actual del equipo.' }
    ],
    (c) => ({ ok: true, content: `Hecho: ${c.name}` })
  )
  const conversations = memConversations()
  const settings = memSettings({ memoryEnabled: false, userName: 'Johan' })
  const p = createLocalProvider(provider('local', { model: 'm', maxTokens: 30, temperature: 0 }), engine)
  const deps: AgentDeps = {
    tools,
    memory: memMemory(),
    conversations,
    getSettings: () => settings.get(),
    setOrb: () => {},
    emit: () => {},
    activeProvider: () => p,
    nextFallback: async () => null,
    noToolsModels: new Set()
  }
  const sesion = () => (engine as unknown as { chatSession: { sequence: { tokenMeter: { usedInputTokens: number } } } }).chatSession
  const id = conversations.create('t')
  async function orden(texto: string): Promise<number> {
    conversations.append(id, { id: `u${Math.random()}`, role: 'user', content: texto, createdAt: Date.now() })
    const antes = sesion()?.sequence.tokenMeter.usedInputTokens ?? 0
    await runTurn(deps, { conversationId: id, userText: texto, signal: new AbortController().signal })
    return sesion().sequence.tokenMeter.usedInputTokens - antes
  }
  afterAll(async () => {
    vi.useRealTimers()
    await engine.dispose()
  })

  it('mide la reevaluación: misma hora vs. un minuto después', async () => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true })
    vi.setSystemTime(new Date('2026-12-09T10:30:05'))
    const primera = await orden('Hola.')
    const mismoMinuto = await orden('Hola otra vez.')
    vi.setSystemTime(new Date('2026-12-09T10:31:10'))
    const minutoSiguiente = await orden('Hola de nuevo.')
    console.info(`[real] tokens reevaluados: 1.ª ${primera}, mismo minuto ${mismoMinuto}, minuto siguiente ${minutoSiguiente}`)
    // dentro del mismo minuto solo se evalúa lo nuevo (la caché sí se reutiliza)
    expect(mismoMinuto).toBeLessThan(primera / 2)
    // el prompt de sistema solo lleva la fecha: un minuto después la caché sigue sirviendo
    // (antes, con la hora en el prompt: 1.ª 507, mismo minuto 28, minuto siguiente 425 tokens)
    expect(minutoSiguiente).toBeLessThan(primera / 2)
  }, 600_000)
})
