import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { esErrorDeMemoria, LocalEngine } from '../../src/main/cerebro/local/motor'
import type { ChatRequest } from '../../src/main/cerebro/tipos'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** Simula node-llama-cpp: `fallos` es la cola de errores que lanzarán las generaciones. */
function moduloFalso(fallos: Array<Error | null>, opts: { falloAlCargarEnGpu?: Error; capasAuto?: number; cabeCon?: number } = {}) {
  const registro = { llamas: [] as Array<boolean>, chats: 0, cargas: [] as Array<unknown> }
  class InsufficientMemoryError extends Error {}
  class LlamaChat {
    disposed = false
    constructor() {
      registro.chats++
    }
    async generateResponse(_h: unknown, o: { onTextChunk(c: string): void }) {
      const f = fallos.shift()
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

function motor(mod: unknown) {
  const dataDir = mkdtempSync(join(tmpdir(), 'zenpas-motor-'))
  dirs.push(dataDir)
  mkdirSync(join(dataDir, 'modelos'), { recursive: true })
  writeFileSync(join(dataDir, 'modelos', 'm.gguf'), 'gguf')
  return new LocalEngine({ dataDir, emitProgress: () => {}, loadModule: async () => mod as never })
}

const config = { id: 'local', kind: 'local', name: 'Local', model: 'm.gguf' } as never
function peticion(): ChatRequest {
  return { system: 's', messages: [{ role: 'user', content: 'hola' }], tools: [], signal: new AbortController().signal, onToken: () => {} } as never
}


describe('revisión: motor local', () => {
  it('auto había puesto 0 capas en la GPU y falla por memoria al evaluar: no debería subir a 18 capas', async () => {
    const oom = () => new Error('vk::Device::allocateMemory: ErrorOutOfDeviceMemory')
    const { mod, registro } = moduloFalso([oom()], { capasAuto: 0, falloAlCargarEnGpu: new Error('failed to allocate Vulkan1 buffer'), cabeCon: 0 })
    const m = motor(mod)
    const r = await m.generate(config, peticion())
    expect(r.text).toBe('hola')
    expect(registro.cargas).toEqual(['auto', 0])
  })
})
