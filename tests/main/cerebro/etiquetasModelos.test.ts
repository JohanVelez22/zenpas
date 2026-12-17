import { describe, expect, it } from 'vitest'
import type { ModelInfo } from '@shared/types'
import { etiquetarModelo, marcarRecomendado } from '../../../src/main/cerebro/etiquetasModelos'
import { descargarModeloOllama, mapOllamaTags } from '../../../src/main/cerebro/ollama'

describe('etiquetas de modelos de Ollama', () => {
  it('usa las capabilities de Ollama cuando las hay', () => {
    // el caso real de Johan: qwen2.5-coder dice tener tools, pero es de programación
    expect(etiquetarModelo({ nombre: 'qwen2.5-coder:latest', capacidades: ['completion', 'tools', 'insert'] })).toEqual(['herramientas', 'programacion'])
    expect(etiquetarModelo({ nombre: 'qwen3:8b', capacidades: ['completion', 'tools', 'thinking'] })).toEqual(['herramientas', 'razonamiento'])
    expect(etiquetarModelo({ nombre: 'gemma3:4b', capacidades: ['completion', 'vision'] })).toEqual(['sin-herramientas', 'vision'])
    expect(etiquetarModelo({ nombre: 'nomic-embed-text:latest', capacidades: ['embedding'] })).toEqual(['embeddings'])
  })

  it('sin capabilities, lo deduce del nombre', () => {
    expect(etiquetarModelo({ nombre: 'llama3.1:8b' })).toContain('herramientas')
    expect(etiquetarModelo({ nombre: 'qwen2.5-coder:7b' })).toEqual(['sin-herramientas', 'programacion'])
    expect(etiquetarModelo({ nombre: 'deepseek-r1:8b' })).toEqual(['sin-herramientas', 'razonamiento'])
    expect(etiquetarModelo({ nombre: 'llava:7b' })).toEqual(['sin-herramientas', 'vision'])
  })

  it('recomienda el mejor modelo de chat con herramientas y lo pone primero; nunca uno de código', () => {
    const m = (id: string, gb: number, etiquetas: ModelInfo['etiquetas']): ModelInfo => ({ id, name: id, sizeBytes: gb * 1e9, etiquetas })
    const lista = marcarRecomendado([
      m('qwen2.5-coder:latest', 4.7, ['herramientas', 'programacion']),
      m('llama3.2:3b', 2, ['herramientas']),
      m('qwen3:8b', 5.2, ['herramientas', 'razonamiento']),
      m('gemma3:12b', 8, ['sin-herramientas', 'vision'])
    ])
    expect(lista[0]!.id).toBe('qwen3:8b')
    expect(lista[0]!.etiquetas![0]).toBe('recomendado')
    expect(lista.filter((x) => x.etiquetas?.includes('recomendado'))).toHaveLength(1)
    // solo modelos de código: ninguno recomendado
    const soloCodigo = marcarRecomendado([m('qwen2.5-coder:latest', 4.7, ['herramientas', 'programacion'])])
    expect(soloCodigo[0]!.etiquetas).not.toContain('recomendado')
  })

  it('mapOllamaTags añade etiquetas', () => {
    expect(mapOllamaTags([{ name: 'qwen2.5-coder:latest', size: 4.7e9 }])[0]!.etiquetas).toContain('programacion')
  })
})

describe('descargarModeloOllama', () => {
  const ndjson = (lineas: object[]): Response =>
    new Response(new Blob([lineas.map((l) => JSON.stringify(l)).join('\n')]).stream(), { status: 200 })

  it('suma el progreso de todas las capas', async () => {
    const pedidos: { url: string; body: string }[] = []
    const progreso: [number, number][] = []
    await descargarModeloOllama(
      'http://127.0.0.1:11434',
      'qwen3:8b',
      (h, t) => progreso.push([h, t]),
      async (url, init) => {
        pedidos.push({ url, body: String(init?.body) })
        return ndjson([
          { status: 'pulling manifest' },
          { status: 'pulling a', digest: 'a', total: 100, completed: 50 },
          { status: 'pulling b', digest: 'b', total: 10, completed: 10 },
          { status: 'pulling a', digest: 'a', total: 100, completed: 100 },
          { status: 'success' }
        ])
      }
    )
    expect(pedidos[0]!.url).toBe('http://127.0.0.1:11434/api/pull')
    expect(JSON.parse(pedidos[0]!.body)).toEqual({ model: 'qwen3:8b', stream: true })
    expect(progreso.at(-1)).toEqual([110, 110])
  })

  it('rechaza nombres raros y propaga los errores de Ollama', async () => {
    await expect(descargarModeloOllama('http://x', 'qwen3:8b; rm -rf', () => {}, async () => ndjson([]))).rejects.toThrow(/no es un nombre/)
    await expect(descargarModeloOllama('http://x', 'noexiste:1b', () => {}, async () => ndjson([{ error: 'pull model manifest: file does not exist' }]))).rejects.toThrow(/Ollama: pull model manifest/)
  })
})

describe('recomendado con visión', () => {
  it('prefiere un modelo con herramientas y visión (todo en uno) frente a otro parecido sin visión', async () => {
    const { marcarRecomendado } = await import('../../../src/main/cerebro/etiquetasModelos')
    const lista = marcarRecomendado([
      { id: 'qwen3:4b', name: 'qwen3:4b', sizeBytes: 2.5e9, etiquetas: ['herramientas', 'razonamiento'] },
      { id: 'qwen3-vl:4b', name: 'qwen3-vl:4b', sizeBytes: 3.3e9, etiquetas: ['herramientas', 'vision', 'razonamiento'] }
    ])
    expect(lista[0]!.id).toBe('qwen3-vl:4b')
    expect(lista[0]!.etiquetas).toContain('recomendado')
  })
})

describe('recomendado según la tarjeta gráfica', () => {
  it('con 6 GB de VRAM prefiere uno que quepa entero (más rápido) a uno de 8B que no cabe', async () => {
    const { marcarRecomendado } = await import('../../../src/main/cerebro/etiquetasModelos')
    const modelos = [
      { id: 'qwen3:8b', name: 'qwen3:8b', sizeBytes: 5.2e9, etiquetas: ['herramientas', 'razonamiento'] as never },
      { id: 'qwen3:4b', name: 'qwen3:4b', sizeBytes: 2.5e9, etiquetas: ['herramientas', 'razonamiento'] as never }
    ]
    expect(marcarRecomendado(modelos)[0]!.id).toBe('qwen3:8b')
    expect(marcarRecomendado(modelos, 6)[0]!.id).toBe('qwen3:4b')
    expect(marcarRecomendado(modelos, 12)[0]!.id).toBe('qwen3:8b')
  })
})
