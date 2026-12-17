import { describe, expect, it } from 'vitest'
import { formatoBytes, rgbCss, textoParaVoz } from '@renderer/estado/utilidades'
import { mensajesDesdeHistorial } from '@renderer/estado/tipos'
import { hexARgb } from '@renderer/orbe/motor'
import { modeloRecomendado, modelosFueraDelCatalogo } from '@renderer/estado/modelos'
import type { ChatMessage, LocalModelCatalogEntry } from '@shared/types'

describe('textoParaVoz', () => {
  it('quita el markdown y no lee bloques de código', () => {
    const t = textoParaVoz('Hola **mundo**, mira `dir` y [esto](https://x.com).\n\n```ps\nGet-Process\n```\n- uno')
    expect(t).not.toMatch(/[*`[\]]/)
    expect(t).toContain('Hola mundo')
    expect(t).toContain('esto')
    expect(t).not.toContain('Get-Process')
  })
})

describe('formatos', () => {
  it('formatea bytes en base 1000 como el catálogo', () => {
    expect(formatoBytes(5e9)).toBe('5.0 GB')
    expect(formatoBytes(0)).toBe('0 B')
  })
  it('convierte colores', () => {
    expect(rgbCss('#38e1ff')).toBe('56 225 255')
    expect(rgbCss('#fff')).toBe('255 255 255')
    expect(hexARgb('#ff0000')).toEqual([1, 0, 0])
  })
})

describe('mensajesDesdeHistorial', () => {
  it('une las llamadas a herramientas con su resultado y con el texto siguiente', () => {
    const h: ChatMessage[] = [
      { id: '1', role: 'user', content: 'hola', createdAt: 1 },
      { id: '2', role: 'assistant', content: '', createdAt: 2, toolCalls: [{ id: 't', name: 'clima', arguments: {} }] },
      { id: '3', role: 'tool', toolCallId: 't', content: 'soleado', createdAt: 3 },
      { id: '4', role: 'assistant', content: 'Hace sol', createdAt: 4 }
    ]
    const m = mensajesDesdeHistorial(h)
    expect(m).toHaveLength(2)
    expect(m[1].texto).toBe('Hace sol')
    expect(m[1].herramientas[0]).toMatchObject({ nombre: 'clima', estado: 'ok', resultado: 'soleado' })
  })
})

describe('modeloRecomendado', () => {
  const cat = (id: string, minRamGB: number, recommended = false): LocalModelCatalogEntry => ({
    id,
    name: id,
    description: '',
    uri: '',
    sizeGB: 1,
    minRamGB,
    recommended,
    supportsTools: true
  })
  const catalogo = [cat('a', 4), cat('b', 6, true), cat('c', 12, true), cat('d', 24)]
  it('elige el recomendado más grande que cabe en la RAM', () => {
    expect(modeloRecomendado(catalogo, 16)?.id).toBe('c')
    expect(modeloRecomendado(catalogo, 8)?.id).toBe('b')
  })
  it('si nada cabe, elige el más ligero', () => {
    expect(modeloRecomendado(catalogo, 2)?.id).toBe('a')
  })
})

describe('modelosFueraDelCatalogo', () => {
  it('lista los .gguf instalados que no están en el catálogo para poder elegirlos en Motor local', () => {
    const catalogo = [{ id: 'qwen3-1.7b' }, { id: 'qwen3-4b-2507' }]
    const instalados = [
      { id: 'qwen3-1.7b', file: '/m/Qwen3-1.7B-Q4_K_M.gguf', sizeBytes: 1 },
      { id: 'mi-modelo', file: '/m/mi-modelo.gguf', sizeBytes: 2 }
    ]
    expect(modelosFueraDelCatalogo(catalogo, instalados).map((m) => m.id)).toEqual(['mi-modelo'])
    expect(modelosFueraDelCatalogo(catalogo, [])).toEqual([])
  })
})
