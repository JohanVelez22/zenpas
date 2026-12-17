/**
 * Cancelaciones en cualquier momento con un modelo REAL (solo si existe ZENPAS_GGUF): durante la
 * evaluación del prompt, durante la respuesta y en peticiones con herramientas; justo después,
 * otra orden con un historial distinto debe responder sin «Eval has failed».
 */
import { mkdirSync, mkdtempSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ChatMessage, ToolDefinition } from '@shared/types'
import { LocalEngine } from '../../../../src/main/cerebro/local/motor'

const GGUF = process.env['ZENPAS_GGUF']

describe.skipIf(!GGUF)('motor local real: cancelar en cualquier momento', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'zenpas-real-abort-'))
  mkdirSync(join(dataDir, 'modelos'), { recursive: true })
  if (GGUF) symlinkSync(GGUF, join(dataDir, 'modelos', 'm.gguf'))
  const engine = new LocalEngine({ dataDir, emitProgress: () => {} })
  const config = { id: 'local', kind: 'local', name: 'Local', model: 'm', maxTokens: 30, temperature: 0 } as never
  const herramientas: ToolDefinition[] = [
    {
      name: 'abrir_app',
      description: 'Abre una aplicación de Windows por su nombre.',
      parameters: { type: 'object', properties: { nombre: { type: 'string' } }, required: ['nombre'] },
      risk: 'seguro',
      source: 'integrada',
      enabled: true
    }
  ]
  // historial largo para que la evaluación del prompt dure lo bastante como para cortarla a mitad
  const largo: ChatMessage[] = []
  for (let i = 0; i < 12; i++) {
    largo.push({ id: `u${i}`, role: 'user', content: `Pregunta ${i}: háblame un poco del número ${i} y de su historia.`, createdAt: i })
    largo.push({ id: `a${i}`, role: 'assistant', content: `El número ${i} es interesante por muchas razones matemáticas e históricas.`, createdAt: i })
  }
  const pedir = (messages: ChatMessage[], tools: ToolDefinition[], signal: AbortSignal) =>
    engine.generate(config, { system: 'Responde en español, muy breve.', messages, tools, signal, onToken: () => {} } as never)

  it('12 cancelaciones a destiempo seguidas de una orden normal: ninguna falla', async () => {
    const fallos: string[] = []
    for (let i = 0; i < 12; i++) {
      const ctrl = new AbortController()
      const historial = [...largo.slice(0, (i % 12) * 2), { id: `q${i}`, role: 'user', content: `Dime algo sobre el ${i}.`, createdAt: 100 + i } as ChatMessage]
      const espera = [0, 5, 20, 60, 150, 400][i % 6]!
      setTimeout(() => ctrl.abort(), espera)
      try {
        await pedir(historial, i % 2 ? herramientas : [], ctrl.signal)
      } catch (e) {
        fallos.push(`cancelada ${i} (${espera} ms): ${(e as Error).message}`)
      }
      try {
        const r = await pedir([{ id: `n${i}`, role: 'user', content: 'Di hola.', createdAt: 0 }], i % 3 ? [] : herramientas, new AbortController().signal)
        if (!r.text.trim() && !r.toolCalls.length) fallos.push(`vacía tras ${i}`)
      } catch (e) {
        fallos.push(`normal tras ${i}: ${(e as Error).message}`)
      }
    }
    await engine.dispose()
    expect(fallos).toEqual([])
  }, 600_000)
})
