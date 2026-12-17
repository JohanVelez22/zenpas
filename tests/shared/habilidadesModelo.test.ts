import { describe, expect, it } from 'vitest'
import { coberturaZenpas, esCompleto, habilidadesDe } from '../../src/shared/habilidadesModelo'
import { LOCAL_CATALOG } from '../../src/main/cerebro/catalogo'

describe('habilidades de los modelos del motor local', () => {
  it('todos los modelos del catálogo tienen habilidades y coinciden con supportsTools', () => {
    for (const c of LOCAL_CATALOG) {
      const h = habilidadesDe(c)
      expect(h.length, c.id).toBeGreaterThan(0)
      expect(h.includes('acciones') || h.includes('acciones-basicas'), c.id).toBe(c.supportsTools)
    }
  })

  it('el recomendado por defecto (Qwen3 4B Instruct) cubre todo Zenpas salvo la visión, que va aparte', () => {
    const q = LOCAL_CATALOG.find((c) => c.id === 'qwen3-4b-2507')!
    expect(esCompleto(habilidadesDe(q))).toBe(true)
    const sinVision = coberturaZenpas(habilidadesDe(q), false)
    expect(sinVision.filter((x) => !x.ok).map((x) => x.id)).toEqual(['vision'])
    expect(sinVision.find((x) => x.id === 'vision')!.nota).toMatch(/qwen3.5:4b/)
    expect(coberturaZenpas(habilidadesDe(q), true).every((x) => x.ok)).toBe(true)
  })

  it('para cada equipo hay al menos un modelo completo que cabe en 8 GB de RAM', () => {
    expect(LOCAL_CATALOG.some((c) => c.minRamGB <= 8 && esCompleto(habilidadesDe(c)))).toBe(true)
  })

  it('un modelo sin herramientas no cubre acciones ni rutinas', () => {
    const cob = coberturaZenpas(habilidadesDe({ supportsTools: false, habilidades: ['espanol'] }), true)
    expect(cob.filter((x) => !x.ok).map((x) => x.id)).toEqual(['acciones', 'rutinas'])
  })

  it('sin habilidades declaradas se deduce de supportsTools', () => {
    expect(habilidadesDe({ supportsTools: true })).toEqual(['acciones-basicas'])
    expect(habilidadesDe({ supportsTools: false })).toEqual([])
  })
})
