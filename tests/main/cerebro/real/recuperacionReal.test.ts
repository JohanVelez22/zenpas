/**
 * Recuperación del motor local con un modelo REAL (solo si existe ZENPAS_GGUF):
 * tras un error a mitad de generación la siguiente orden debe funcionar, y el paso a CPU
 * (lo que ocurre cuando la GPU se queda sin VRAM) debe cargar y responder.
 */
import { mkdirSync, mkdtempSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LocalEngine } from '../../../../src/main/cerebro/local/motor'

const GGUF = process.env['ZENPAS_GGUF']

describe.skipIf(!GGUF)('motor local real: recuperación', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'zenpas-real-rec-'))
  mkdirSync(join(dataDir, 'modelos'), { recursive: true })
  if (GGUF) symlinkSync(GGUF, join(dataDir, 'modelos', basename(GGUF)))
  const engine = new LocalEngine({ dataDir, emitProgress: () => {} })
  const config = { id: 'local', kind: 'local', name: 'Local', model: GGUF ? basename(GGUF) : '', maxTokens: 40, temperature: 0 } as never
  const pedir = (onToken: (t: string) => void = () => {}, signal = new AbortController().signal) =>
    engine.generate(config, { system: 'Responde en español, muy breve.', messages: [{ role: 'user', content: 'Di hola /no_think' }], tools: [], signal, onToken } as never)

  it('una generación cortada a la mitad no deja el contexto inservible', async () => {
    const ctrl = new AbortController()
    const cortada = await pedir(() => ctrl.abort(), ctrl.signal)
    expect(cortada.stopReason).toBe('abort')
    const r = await pedir()
    expect(r.text.length).toBeGreaterThan(0)
  }, 120_000)

  it('en modo solo CPU carga y responde', async () => {
    await (engine as unknown as { pasarACpu(): Promise<void> }).pasarACpu()
    expect(engine.usandoSoloCpu).toBe(true)
    expect(await engine.gpuType()).toBe('CPU')
    const r = await pedir()
    expect(r.text.length).toBeGreaterThan(0)
    await engine.dispose()
  }, 120_000)
})
