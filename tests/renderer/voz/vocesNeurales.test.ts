import { describe, expect, it } from 'vitest'
import { PATH_MAP } from '@mintplex-labs/piper-tts-web'
import {
  archivosModelo,
  buscarVozNeural,
  escalaLongitudDesdeVelocidad,
  HF_PIPER_ESPEJO,
  HF_PIPER_OFICIAL,
  parametrosSintesis,
  resolverVozNeural,
  VOCES_NEURALES,
  VOZ_NEURAL_PREDETERMINADA
} from '@renderer/voz/vocesNeurales'
import { DEFAULT_SETTINGS } from '@shared/defaults'

describe('catálogo de voces neurales', () => {
  it('ids únicos y en español', () => {
    const ids = VOCES_NEURALES.map((v) => v.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const v of VOCES_NEURALES) expect(v.modelo).toMatch(/^es_(ES|MX|AR)-/)
  })

  it('los modelos existen en la lista del paquete (salvo los marcados soloOficial)', () => {
    const rutas = PATH_MAP as Record<string, string>
    for (const v of VOCES_NEURALES) {
      if (v.soloOficial) {
        expect(rutas[v.modelo]).toBeUndefined()
        continue
      }
      expect(rutas[v.modelo], v.modelo).toBe(`${v.ruta}/${v.modelo}.onnx`)
    }
  })

  it('id y calidad coherentes con el nombre del modelo', () => {
    for (const v of VOCES_NEURALES) {
      expect(v.modelo.endsWith(`-${v.calidad}`)).toBe(true)
      expect(v.id.startsWith(v.modelo)).toBe(true)
      expect(v.tamanoMB).toBeGreaterThan(10)
    }
  })

  it('recomienda una masculina tipo JARVIS y una femenina', () => {
    const jarvis = VOCES_NEURALES.filter((v) => v.recomendada === 'jarvis')
    const fem = VOCES_NEURALES.filter((v) => v.recomendada === 'femenina')
    expect(jarvis).toHaveLength(1)
    expect(jarvis[0]!.genero).toBe('masculina')
    expect(fem).toHaveLength(1)
    expect(fem[0]!.genero).toBe('femenina')
  })

  it('la voz predeterminada de los ajustes existe', () => {
    expect(buscarVozNeural(DEFAULT_SETTINGS.voice.neuralVoice)).toBeDefined()
    expect(buscarVozNeural(VOZ_NEURAL_PREDETERMINADA)).toBeDefined()
  })

  it('resolverVozNeural cae en la predeterminada si el id no existe', () => {
    expect(resolverVozNeural('xx_XX-nadie-low').id).toBe(VOZ_NEURAL_PREDETERMINADA)
    expect(resolverVozNeural('').id).toBe(VOZ_NEURAL_PREDETERMINADA)
    expect(resolverVozNeural('es_ES-davefx-medium').id).toBe('es_ES-davefx-medium')
  })

  it('las variantes multi-locutor comparten modelo', () => {
    const el = buscarVozNeural('es_ES-sharvard-medium')!
    const ella = buscarVozNeural('es_ES-sharvard-medium#1')!
    expect(el.modelo).toBe(ella.modelo)
    expect([el.locutor, ella.locutor]).toEqual([0, 1])
    expect(ella.genero).toBe('femenina')
  })

  it('archivosModelo usa el espejo y el oficial como alternativa', () => {
    const a = archivosModelo(buscarVozNeural('es_MX-claude-high')!)
    expect(a.onnx.nombre).toBe('es_MX-claude-high.onnx')
    expect(a.onnx.urls).toEqual([
      `${HF_PIPER_ESPEJO}/es/es_MX/claude/high/es_MX-claude-high.onnx`,
      `${HF_PIPER_OFICIAL}/es/es_MX/claude/high/es_MX-claude-high.onnx`
    ])
    expect(a.config.urls[0]).toBe(`${HF_PIPER_ESPEJO}/es/es_MX/claude/high/es_MX-claude-high.onnx.json`)
    const d = archivosModelo(buscarVozNeural('es_AR-daniela-high')!)
    expect(d.onnx.urls).toEqual([`${HF_PIPER_OFICIAL}/es/es_AR/daniela/high/es_AR-daniela-high.onnx`])
  })
})

describe('velocidad → length_scale', () => {
  it('length_scale = 1 / rate', () => {
    expect(escalaLongitudDesdeVelocidad(1)).toBe(1)
    expect(escalaLongitudDesdeVelocidad(1.25)).toBeCloseTo(0.8)
    expect(escalaLongitudDesdeVelocidad(0.8)).toBeCloseTo(1.25)
    expect(escalaLongitudDesdeVelocidad(DEFAULT_SETTINGS.voice.ttsRate)).toBeCloseTo(1 / 1.05)
  })

  it('limita valores extremos o inválidos', () => {
    expect(escalaLongitudDesdeVelocidad(10)).toBe(0.5)
    expect(escalaLongitudDesdeVelocidad(0.1)).toBe(2)
    expect(escalaLongitudDesdeVelocidad(0)).toBe(1)
    expect(escalaLongitudDesdeVelocidad(Number.NaN)).toBe(1)
    expect(escalaLongitudDesdeVelocidad(undefined)).toBe(1)
  })

  it('el tono se aplica con playbackRate y se compensa la duración', () => {
    expect(parametrosSintesis(1, 1)).toEqual({ escalaLongitud: 1, velocidadReproduccion: 1 })
    const grave = parametrosSintesis(1, 0.9)
    expect(grave.velocidadReproduccion).toBe(0.9)
    // duración percibida = escala / playbackRate = 1 / rate
    expect(grave.escalaLongitud / grave.velocidadReproduccion).toBeCloseTo(1)
    const r = parametrosSintesis(1.2, 1.1)
    expect(r.escalaLongitud / r.velocidadReproduccion).toBeCloseTo(1 / 1.2)
    // el tono se limita a ±15 %
    expect(parametrosSintesis(1, 0.5).velocidadReproduccion).toBe(0.85)
    expect(parametrosSintesis(1, 2).velocidadReproduccion).toBe(1.15)
  })
})
