import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { esErrorDeMemoria, LocalEngine } from '../../../src/main/cerebro/local/motor'
import type { ChatRequest } from '../../../src/main/cerebro/tipos'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** Simula node-llama-cpp: `fallos` es la cola de errores que lanzarán las generaciones. */
function moduloFalso(fallos: Array<Error | null | 'colgar'>, opts: { falloAlCargarEnGpu?: Error; capasAuto?: number; cabeCon?: number; colgarCargaEnGpu?: boolean } = {}) {
  const registro = { llamas: [] as Array<boolean>, chats: 0, cargas: [] as Array<unknown> }
  class InsufficientMemoryError extends Error {}
  class LlamaChat {
    disposed = false
    constructor() {
      registro.chats++
    }
    async generateResponse(_h: unknown, o: { onTextChunk(c: string): void }) {
      const f = fallos.shift()
      if (f === 'colgar') return new Promise(() => undefined)
      if (f) throw f
      o.onTextChunk('hola')
      return { response: 'hola', functionCalls: [], metadata: { stopReason: 'eogToken' } }
    }
    dispose() {
      this.disposed = true
    }
  }
  const mod = {
    InsufficientMemoryError,
    LlamaLogLevel: { error: 'error' },
    LlamaChat,
    resolveChatWrapper: () => 'auto',
    readGgufFileInfo: async () => ({ architectureMetadata: { block_count: 35 } }),
    getLlama: async ({ gpu }: { gpu: unknown }) => {
      const enGpu = gpu !== false
      registro.llamas.push(enGpu)
      return {
        gpu: enGpu ? 'vulkan' : false,
        dispose: async () => {},
        loadModel: async (o: { gpuLayers: unknown }) => {
          registro.cargas.push(typeof o.gpuLayers === 'object' ? 'auto' : o.gpuLayers)
          const capas = !enGpu ? 0 : typeof o.gpuLayers === 'number' ? o.gpuLayers : (opts.capasAuto ?? 0)
          if (enGpu && opts.colgarCargaEnGpu) return new Promise(() => undefined)
          if (enGpu && opts.falloAlCargarEnGpu && (opts.cabeCon === undefined || capas > opts.cabeCon)) throw opts.falloAlCargarEnGpu
          return {
            gpuLayers: capas,
            dispose: async () => {},
            createContext: async () => ({ getSequence: () => ({}), dispose: async () => {} })
          }
        }
      }
    }
  }
  return { mod, registro }
}

function motor(mod: unknown, tiempos: Record<string, number> = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'zenpas-motor-'))
  dirs.push(dataDir)
  mkdirSync(join(dataDir, 'modelos'), { recursive: true })
  writeFileSync(join(dataDir, 'modelos', 'm.gguf'), 'gguf')
  return new LocalEngine({ dataDir, emitProgress: () => {}, loadModule: async () => mod as never, ...tiempos })
}

const config = { id: 'local', kind: 'local', name: 'Local', model: 'm.gguf' } as never
function peticion(): ChatRequest {
  return { system: 's', messages: [{ role: 'user', content: 'hola' }], tools: [], signal: new AbortController().signal, onToken: () => {} } as never
}

describe('motor local: recuperación de errores', () => {
  it('reconoce los errores de memoria de Vulkan/CUDA', () => {
    expect(esErrorDeMemoria(new Error('vk::Device::allocateMemory: ErrorOutOfDeviceMemory'))).toBe(true)
    expect(esErrorDeMemoria(new Error('failed to allocate compute pp buffers'))).toBe(true)
    expect(esErrorDeMemoria(new Error('Eval has failed'))).toBe(false)
  })

  it('si la GPU se queda sin VRAM al generar varias veces, acaba en la CPU y responde', async () => {
    const oom = () => new Error('vk::Device::allocateMemory: ErrorOutOfDeviceMemory')
    const { mod, registro } = moduloFalso([oom(), oom(), oom(), oom()], { capasAuto: 36 })
    const m = motor(mod)
    const r = await m.generate(config, peticion())
    expect(r.text).toBe('hola')
    expect(registro.llamas).toEqual([true, false])
    expect(registro.cargas).toEqual(['auto', 18, 9, 4, 0])
    expect(m.usandoSoloCpu).toBe(true)
  })

  it('si el modelo no cabe en la GPU al cargar, lo carga en la CPU', async () => {
    const { mod, registro } = moduloFalso([], { falloAlCargarEnGpu: new Error('failed to allocate Vulkan1 buffer') })
    const r = await motor(mod).generate(config, peticion())
    expect(r.text).toBe('hola')
    expect(registro.cargas).toEqual(['auto', 18, 9, 4, 0])
  })

  it('tras un fallo cualquiera descarta el contexto: la siguiente orden funciona (no más «Eval has failed»)', async () => {
    const { mod, registro } = moduloFalso([new Error('Eval has failed')])
    const m = motor(mod)
    await expect(m.generate(config, peticion())).rejects.toThrow(/Eval has failed/)
    const r = await m.generate(config, peticion())
    expect(r.text).toBe('hola')
    expect(registro.chats).toBe(2)
    expect(m.usandoSoloCpu).toBe(false)
  })

  it('sin VRAM: primero la mitad de capas en la GPU (más rápido que la CPU)', async () => {
    // el modelo carga con 36 capas en la GPU pero al evaluar no queda memoria para el contexto
    const { mod, registro } = moduloFalso([new Error('vk::Device::allocateMemory: ErrorOutOfDeviceMemory')], { capasAuto: 36 })
    const m = motor(mod)
    const r = await m.generate(config, peticion())
    expect(r.text).toBe('hola')
    expect(registro.cargas).toEqual(['auto', 18])
    expect(m.usandoSoloCpu).toBe(false)
  })

  it('si con la mitad tampoco cabe al cargar, baja otra vez y luego a la CPU', async () => {
    const { mod, registro } = moduloFalso([], { falloAlCargarEnGpu: new Error('failed to allocate Vulkan1 buffer'), capasAuto: 36, cabeCon: 5 })
    const m = motor(mod)
    const r = await m.generate(config, peticion())
    expect(r.text).toBe('hola')
    expect(registro.cargas).toEqual(['auto', 18, 9, 4])
  })

  it('si el motor nativo se cuelga al cargar en la GPU, no se queda «Pensando»: pasa a la CPU', async () => {
    const { mod, registro } = moduloFalso([], { colgarCargaEnGpu: true })
    const m = motor(mod, { tiempoCargaMs: 50 })
    const r = await m.generate(config, peticion())
    expect(r.text).toBe('hola')
    expect(registro.llamas).toEqual([true, false])
    expect(m.usandoSoloCpu).toBe(true)
  })

  it('si la generación se cuelga sin dar texto, reintenta en la CPU; y la orden siguiente funciona', async () => {
    const { mod, registro } = moduloFalso(['colgar'])
    const m = motor(mod, { tiempoPrimerTokenMs: 50 })
    const r = await m.generate(config, peticion())
    expect(r.text).toBe('hola')
    expect(registro.llamas).toEqual([true, false])
    expect((await m.generate(config, peticion())).text).toBe('hola')
  })

  it('colgada también en la CPU: error claro en vez de esperar para siempre, y el motor sigue usable', async () => {
    const { mod } = moduloFalso(['colgar', 'colgar'])
    const m = motor(mod, { tiempoPrimerTokenMs: 50 })
    await expect(m.generate(config, peticion())).rejects.toThrow(/dejó de responder/)
    expect((await m.generate(config, peticion())).text).toBe('hola')
  })
})
