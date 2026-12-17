/**
 * QA del cerebro (0.3.6): casos reales del usuario con el motor local y Ollama.
 * Sin binarios nativos ni red: node-llama-cpp y fetch se simulan.
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { DownloadProgress } from '@shared/types'
import { createBrain } from '../../../src/main/cerebro'
import { LocalEngine } from '../../../src/main/cerebro/local/motor'
import { descargarModeloOllama } from '../../../src/main/cerebro/ollama'
import type { ChatRequest } from '../../../src/main/cerebro/tipos'
import { connRefused, fakeTools, memConversations, memMemory, memSettings } from './utilidades'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** node-llama-cpp simulado; `fallos` son los errores que lanzarán las generaciones, en orden. */
function moduloFalso(fallos: Array<Error | null> = [], opts: { retardoMs?: number } = {}) {
  const registro = { llamas: [] as boolean[], cargas: [] as Array<{ ruta: string; gpuLayers: unknown }>, contextosLiberados: 0, generando: 0 }
  class LlamaChat {
    disposed = false
    async generateResponse(_h: unknown, o: { onTextChunk(c: string): void }) {
      registro.generando++
      try {
        if (opts.retardoMs) await new Promise((r) => setTimeout(r, opts.retardoMs))
        if (this.disposed) throw new Error('Eval has failed: el contexto se liberó durante la generación')
        const f = fallos.shift()
        if (f) throw f
        o.onTextChunk('hola')
        return { response: 'hola', functionCalls: [], metadata: { stopReason: 'eogToken' } }
      } finally {
        registro.generando--
      }
    }
    dispose() {
      this.disposed = true
    }
  }
  let chatActual: LlamaChat | null = null
  const mod = {
    InsufficientMemoryError: class extends Error {},
    LlamaLogLevel: { error: 'error' },
    LlamaChat: class extends LlamaChat {
      constructor() {
        super()
        chatActual = this
      }
    },
    resolveChatWrapper: () => 'auto',
    getLlama: async ({ gpu }: { gpu: unknown }) => {
      const enGpu = gpu !== false
      registro.llamas.push(enGpu)
      return {
        gpu: enGpu ? 'vulkan' : false,
        dispose: async () => {},
        loadModel: async (o: { modelPath: string; gpuLayers: unknown }) => {
          registro.cargas.push({ ruta: o.modelPath, gpuLayers: typeof o.gpuLayers === 'object' ? 'auto' : o.gpuLayers })
          return {
            dispose: async () => {},
            createContext: async () => ({
              getSequence: () => ({}),
              dispose: async () => {
                registro.contextosLiberados++
                chatActual?.dispose()
              }
            })
          }
        }
      }
    }
  }
  return { mod, registro }
}

function motorCon(mod: unknown, archivos = ['a.gguf', 'b.gguf']) {
  const dataDir = mkdtempSync(join(tmpdir(), 'zenpas-qa-'))
  dirs.push(dataDir)
  mkdirSync(join(dataDir, 'modelos'), { recursive: true })
  for (const f of archivos) writeFileSync(join(dataDir, 'modelos', f), 'gguf')
  return { engine: new LocalEngine({ dataDir, emitProgress: () => {}, loadModule: async () => mod as never }), dataDir }
}

const cfg = (model: string) => ({ id: 'local', kind: 'local', name: 'Local', model }) as never
const peticion = (signal = new AbortController().signal): ChatRequest =>
  ({ system: 's', messages: [{ role: 'user', content: 'hola' }], tools: [], signal, onToken: () => {} }) as never

describe('motor local: cambio de modelo tras quedarse sin VRAM', () => {
  it('al elegir OTRO modelo después de un fallo de VRAM, se vuelve a intentar en la GPU (no se queda en la CPU)', async () => {
    const { mod, registro } = moduloFalso([new Error('vk::Device::allocateMemory: ErrorOutOfDeviceMemory')])
    const { engine } = motorCon(mod)
    // el 8B no cabe: pasa a la CPU
    expect((await engine.generate(cfg('a.gguf'), peticion())).text).toBe('hola')
    expect(engine.usandoSoloCpu).toBe(true)
    // el usuario pulsa «Usar este modelo» con uno más pequeño: debe probar la GPU otra vez
    expect((await engine.generate(cfg('b.gguf'), peticion())).text).toBe('hola')
    expect(registro.cargas.at(-1)).toMatchObject({ gpuLayers: 'auto' })
    expect(registro.llamas.at(-1)).toBe(true)
    expect(engine.usandoSoloCpu).toBe(false)
  })

  it('con el MISMO modelo que no cupo, sigue en la CPU (no vuelve a fallar en la GPU en cada orden)', async () => {
    const { mod, registro } = moduloFalso([new Error('ErrorOutOfDeviceMemory')])
    const { engine } = motorCon(mod)
    await engine.generate(cfg('a.gguf'), peticion())
    await engine.generate(cfg('a.gguf'), peticion())
    expect(registro.cargas.map((c) => c.gpuLayers)).toEqual(['auto', 0])
    expect(engine.usandoSoloCpu).toBe(true)
  })
})

describe('motor local: borrar el modelo en uso', () => {
  it('borrar el modelo mientras responde espera a que termine la respuesta (no la rompe)', async () => {
    const { mod, registro } = moduloFalso([], { retardoMs: 60 })
    const { engine } = motorCon(mod)
    const respuesta = engine.generate(cfg('a.gguf'), peticion())
    await new Promise((r) => setTimeout(r, 15))
    expect(registro.generando).toBe(1)
    await engine.remove('a')
    await expect(respuesta).resolves.toMatchObject({ text: 'hola' })
    expect((await engine.installed()).map((m) => m.id)).toEqual(['b'])
  })
})

describe('Ollama: descargar modelos', () => {
  const ndjson = (lineas: object[]): Response => new Response(new Blob([lineas.map((l) => JSON.stringify(l)).join('\n')]).stream(), { status: 200 })

  it('si la descarga se corta antes de «success», no se da por buena', async () => {
    const cortada = async () => ndjson([{ status: 'pulling manifest' }, { status: 'pulling a', digest: 'a', total: 100, completed: 40 }])
    await expect(descargarModeloOllama('http://x', 'qwen3:4b', () => {}, cortada)).rejects.toThrow(/no terminó|interrump/i)
  })

  it('un error HTTP de Ollama muestra su detalle', async () => {
    const f = async () => new Response(JSON.stringify({ error: 'pull model manifest: file does not exist' }), { status: 500 })
    await expect(descargarModeloOllama('http://x', 'noexiste:1b', () => {}, f)).rejects.toThrow(/file does not exist/)
  })

  it('con Ollama apagado, «Descargar» dice que Ollama no está en ejecución (no «fetch failed»)', async () => {
    const settings = memSettings({ activeProviderId: 'ollama' })
    const progreso: DownloadProgress[] = []
    const brain = createBrain(
      {
        settings,
        tools: fakeTools([], () => ({ ok: true, content: '' })),
        memory: memMemory(),
        conversations: memConversations(),
        setOrb: () => {},
        emit: () => {},
        emitProgress: (p) => progreso.push(p)
      },
      {
        fetch: async () => {
          throw connRefused()
        },
        localEngine: new LocalEngine({ dataDir: '/tmp/zenpas-qa-no-existe', emitProgress: () => {}, loadModule: async () => ({}) as never }),
        autoStartOllama: false
      }
    )
    await expect(brain.pullModel('ollama', 'qwen3:4b')).rejects.toThrow(/Ollama no está en ejecución/)
    expect(progreso.at(-1)).toMatchObject({ id: 'ollama:qwen3:4b', done: true })
    expect(progreso.at(-1)!.error).toMatch(/Ollama no está en ejecución/)
  })
})

describe('motor local: cancelar una descarga', () => {
  it('avisa con un texto de cancelación que la interfaz reconoce (/cancelad/i), no como un fallo', async () => {
    const progreso: DownloadProgress[] = []
    const dataDir = mkdtempSync(join(tmpdir(), 'zenpas-qa-dl-'))
    dirs.push(dataDir)
    const mod = {
      createModelDownloader: async () => ({
        entrypointFilePath: join(dataDir, 'modelos', 'x.gguf'),
        cancel: async () => {},
        download: ({ signal }: { signal: AbortSignal }) =>
          new Promise((_r, rej) => signal.addEventListener('abort', () => rej(new DOMException('cancelado', 'AbortError'))))
      })
    }
    const engine = new LocalEngine({ dataDir, emitProgress: (p) => progreso.push(p), loadModule: async () => mod as never })
    const descarga = engine.download('qwen3-1.7b')
    await new Promise((r) => setTimeout(r, 10))
    await engine.cancelDownload('qwen3-1.7b')
    await descarga
    const fin = progreso.at(-1)!
    expect(fin.done).toBe(true)
    // MotorLocal.tsx comparaba con «Cancelada» y mostraba «La descarga falló: Descarga cancelada.»
    expect(fin.error).toMatch(/cancelad/i)
  })
})

describe('Probar conexión del motor local', () => {
  function brainLocal(model: string) {
    const { mod } = moduloFalso()
    const { engine, dataDir } = motorCon(mod)
    const settings = memSettings({ activeProviderId: 'local' })
    settings.update({ providers: settings.get().providers.map((p) => (p.kind === 'local' ? { ...p, model } : p)) })
    const brain = createBrain(
      { settings, tools: fakeTools([], () => ({ ok: true, content: '' })), memory: memMemory(), conversations: memConversations(), setOrb: () => {}, emit: () => {}, emitProgress: () => {} },
      { localEngine: engine, autoStartOllama: false, fetch: async () => { throw connRefused() } }
    )
    return { brain, dataDir }
  }

  it('dice qué modelo se usará', async () => {
    const { brain, dataDir } = brainLocal('')
    expect((await brain.testProvider('local')).ok).toBe(true)
    const r = await brainLocal(join(dataDir, 'modelos', 'b.gguf')).brain.testProvider('local')
    expect(r.ok).toBe(true)
    expect(r.message).toMatch(/Modelo en uso: b\.gguf/)
  })

  it('si el modelo elegido ya no está descargado, lo avisa en vez de usar otro en silencio', async () => {
    const r = await brainLocal('/no/existe/qwen3-8b.gguf').brain.testProvider('local')
    expect(r.ok).toBe(false)
    expect(r.message).toMatch(/qwen3-8b\.gguf.*ya no está descargado/)
  })
})
