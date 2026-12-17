import { describe, expect, it, vi } from 'vitest'
import {
  detectLocalServers,
  findOllamaExecutable,
  ollamaRoot,
  parseOllamaHost,
  pickFirstChatModel,
  precargarModeloOllama,
  type FsLike
} from '../../../src/main/cerebro/ollama'
import { connRefused, jsonResponse } from './utilidades'

describe('detectLocalServers', () => {
  it('detecta Ollama y LM Studio cuando responden', async () => {
    const fetch = vi.fn(async (url: string) => {
      if (url === 'http://127.0.0.1:11434/api/version') return jsonResponse({ version: '0.9.0' })
      if (url === 'http://127.0.0.1:1234/v1/models') return jsonResponse({ data: [] })
      throw connRefused()
    })
    expect(await detectLocalServers({ fetch, env: {} })).toEqual({ ollama: true, lmstudio: true })
  })

  it('devuelve false si los puertos están cerrados', async () => {
    const fetch = vi.fn(async () => {
      throw connRefused()
    })
    expect(await detectLocalServers({ fetch, env: {} })).toEqual({ ollama: false, lmstudio: false })
  })

  it('respeta OLLAMA_HOST', async () => {
    const fetch = vi.fn(async (url: string) => (url.startsWith('http://127.0.0.1:11500') ? jsonResponse({}) : jsonResponse({}, 500)))
    const r = await detectLocalServers({ fetch, env: { OLLAMA_HOST: '0.0.0.0:11500' } })
    expect(r.ollama).toBe(true)
    expect(fetch).toHaveBeenCalledWith('http://127.0.0.1:11500/api/version', expect.anything())
  })

  it('no se cuelga si el servidor no contesta (timeout)', async () => {
    const fetch = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('a', 'AbortError'))))
    )
    const r = await detectLocalServers({ fetch, timeoutMs: 50, env: {} })
    expect(r).toEqual({ ollama: false, lmstudio: false })
  })
})

describe('ollamaRoot / parseOllamaHost', () => {
  it('normaliza valores típicos', () => {
    expect(parseOllamaHost('0.0.0.0')).toBe('http://127.0.0.1:11434')
    expect(parseOllamaHost('http://pc-casa:8080')).toBe('http://pc-casa:8080')
    expect(parseOllamaHost('')).toBeNull()
  })
  it('prioriza la URL configurada si no es la de por defecto', () => {
    expect(ollamaRoot('http://192.168.1.5:11434/v1', { OLLAMA_HOST: '127.0.0.1:9999' })).toBe('http://192.168.1.5:11434')
    expect(ollamaRoot('http://127.0.0.1:11434/v1', { OLLAMA_HOST: '127.0.0.1:9999' })).toBe('http://127.0.0.1:9999')
    expect(ollamaRoot(undefined, {})).toBe('http://127.0.0.1:11434')
  })
})

describe('pickFirstChatModel', () => {
  it('descarta modelos de embeddings', () => {
    expect(pickFirstChatModel([{ name: 'nomic-embed-text:latest' }, { name: 'qwen3:4b' }])).toBe('qwen3:4b')
    expect(pickFirstChatModel([{ name: 'nomic-embed-text' }])).toBeNull()
  })
  it('prefiere qwen3.5:4b a un modelo de programación aunque este salga primero', () => {
    const tags = [
      { name: 'qwen2.5-coder:latest', size: 4.7e9 },
      { name: 'qwen3-vl:4b', size: 3.3e9 },
      { name: 'qwen3.5:4b', size: 3.4e9 }
    ]
    expect(pickFirstChatModel(tags, 6)).toBe('qwen3.5:4b')
  })
  it('si solo hay un coder, lo usa (mejor eso que nada)', () => {
    expect(pickFirstChatModel([{ name: 'qwen2.5-coder:latest', size: 4.7e9 }])).toBe('qwen2.5-coder:latest')
  })
})

/** Sistema de archivos falso con rutas estilo Windows */
function fakeFs(files: string[], dirs: string[]): FsLike {
  const clean = (p: string): string => p.replace(/\//g, '\\').replace(/\\+$/, '')
  const key = (p: string): string => clean(p).toLowerCase()
  const fileSet = new Set(files.map(key))
  const dirSet = new Set(dirs.map(key))
  const all = [...files, ...dirs].map(clean)
  const children = (p: string) => {
    const base = key(p)
    const out = new Map<string, boolean>()
    for (const f of all) {
      if (!f.toLowerCase().startsWith(base + '\\')) continue
      const rest = f.slice(base.length + 1)
      const name = rest.split('\\')[0]!
      const isDir = rest.includes('\\') || dirSet.has(f.toLowerCase())
      out.set(name, (out.get(name) ?? false) || isDir)
    }
    return [...out].map(([name, isDir]) => ({ name, isDirectory: () => isDir, isFile: () => !isDir }))
  }
  return {
    existsSync: (p) => fileSet.has(key(p)) || dirSet.has(key(p)),
    statSync: (p) => ({ isFile: () => fileSet.has(key(p)), isDirectory: () => dirSet.has(key(p)) }),
    readdirSync: (p) => children(p)
  }
}

describe('findOllamaExecutable', () => {
  const env = {
    LOCALAPPDATA: 'C:\\Users\\j\\AppData\\Local',
    APPDATA: 'C:\\Users\\j\\AppData\\Roaming',
    ProgramFiles: 'C:\\Program Files',
    SystemDrive: 'C:',
    PATH: 'C:\\Windows;C:\\Tools'
  }

  it('encuentra la instalación estándar', () => {
    const fs = fakeFs(['C:\\Users\\j\\AppData\\Local\\Programs\\Ollama\\ollama.exe'], [])
    expect(findOllamaExecutable({ env, platform: 'win32', fs })).toBe('C:\\Users\\j\\AppData\\Local\\Programs\\Ollama\\ollama.exe')
  })

  it('encuentra ollama.exe en el PATH', () => {
    const fs = fakeFs(['C:\\Tools\\ollama.exe'], [])
    expect(findOllamaExecutable({ env, platform: 'win32', fs })).toBe('C:\\Tools\\ollama.exe')
  })

  it('encuentra Ollama empaquetado dentro de WolfCore Dev', () => {
    const exe = 'C:\\Program Files\\WolfCore Dev\\resources\\bin\\ollama\\ollama.exe'
    const fs = fakeFs([exe, 'C:\\Program Files\\Otra\\app.exe'], ['C:\\Program Files\\WolfCore Dev\\resources\\bin\\ollama'])
    expect(findOllamaExecutable({ env, platform: 'win32', fs })).toBe(exe)
  })

  it('devuelve null si no hay Ollama', () => {
    expect(findOllamaExecutable({ env, platform: 'win32', fs: fakeFs([], []) })).toBeNull()
  })
})

describe('precargarModeloOllama', () => {
  it('precarga con el mismo num_ctx que el chat para que Ollama no recargue en la primera orden', async () => {
    const fetch = vi.fn(async () => new Response('{}', { status: 200 }))
    await precargarModeloOllama('http://127.0.0.1:11434', 'qwen3.5:4b', fetch as never, '30m', undefined, 8192)
    const cuerpo = JSON.parse((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
    expect(cuerpo).toEqual({ model: 'qwen3.5:4b', keep_alive: '30m', options: { num_ctx: 8192 } })
  })
})
