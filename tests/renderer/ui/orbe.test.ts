import { describe, expect, it } from 'vitest'
import {
  DEFAULT_STATE_COLORS,
  ESTADOS_ORBE,
  TEMAS_ORBE,
  coloresOrbe,
  derivarSecundario,
  esPersonalizado,
  hexARgb,
  hslARgb,
  limpiarColores,
  normalizarHex,
  resolverColorEstado,
  resolverColoresEstado,
  rgbAHex,
  rgbAHsl,
  temaActivo
} from '@renderer/orbe/colores'
import { nivelSintetico } from '@renderer/orbe/nivelSimulado'
import { calcularPosicionWidget, encajar, posicionEnEsquina, tamanoWidget } from '../../../src/main/widget/posicion'

const cerca = (a: number[], b: number[], tol = 1 / 255): void => a.forEach((v, i) => expect(Math.abs(v - b[i])).toBeLessThanOrEqual(tol))

describe('conversión de colores', () => {
  it('normaliza hex de 3 y 6 cifras, con o sin #', () => {
    expect(normalizarHex('#ABC')).toBe('#aabbcc')
    expect(normalizarHex('38E1FF')).toBe('#38e1ff')
    expect(normalizarHex(' #ff0000 ')).toBe('#ff0000')
    expect(normalizarHex('#12345')).toBeNull()
    expect(normalizarHex('rojo')).toBeNull()
    expect(normalizarHex(undefined)).toBeNull()
  })
  it('hex ↔ rgb ida y vuelta', () => {
    expect(hexARgb('#ff0000')).toEqual([1, 0, 0])
    expect(hexARgb('#fff')).toEqual([1, 1, 1])
    expect(rgbAHex([1, 0, 0])).toBe('#ff0000')
    for (const h of ['#38e1ff', '#9a7bff', '#000000', '#7f7f7f']) expect(rgbAHex(hexARgb(h))).toBe(h)
  })
  it('un hex inválido no rompe el motor: devuelve el cian de Zenpas', () => {
    expect(hexARgb('nada')).toEqual([0.22, 0.88, 1])
  })
  it('rgb ↔ hsl ida y vuelta', () => {
    expect(rgbAHsl([1, 0, 0])).toEqual([0, 1, 0.5])
    expect(rgbAHsl([0.5, 0.5, 0.5])).toEqual([0, 0, 0.5])
    for (const h of ['#38e1ff', '#ffbf5e', '#3dffa8', '#ff4d5e']) {
      const c = hexARgb(h)
      const [hh, s, l] = rgbAHsl(c)
      cerca(hslARgb(hh, s, l), c)
    }
  })
  it('rgbAHex recorta valores fuera de rango', () => {
    expect(rgbAHex([1.4, -0.2, 0.5])).toBe('#ff0080')
  })
  it('el secundario derivado es otro color, más profundo', () => {
    const c = hexARgb('#ff3b3b')
    const s = derivarSecundario(c)
    expect(rgbAHex(s)).not.toBe('#ff3b3b')
    expect(rgbAHsl(s)[2]).toBeLessThan(rgbAHsl(c)[2])
  })
})

describe('colores por estado', () => {
  const base = { accent: '#38e1ff', stateColors: {}, monochrome: false }

  it('por defecto: reposo y escucha usan el acento; el resto, la paleta de serie', () => {
    const r = resolverColoresEstado(base)
    expect(r.reposo).toBe('#38e1ff')
    expect(r.escuchando).toBe('#38e1ff')
    expect(r.pensando).toBe(DEFAULT_STATE_COLORS.pensando)
    expect(r.hablando).toBe('#ffbf5e')
    expect(r.ejecutando).toBe('#3dffa8')
    expect(r.error).toBe('#ff4d5e')
  })

  it('con la paleta de serie el motor conserva los colores originales', () => {
    expect(coloresOrbe('pensando', base)).toEqual({ c1: hexARgb('#9a7bff'), c2: hexARgb('#3d6bff') })
    expect(coloresOrbe('hablando', base)).toEqual({ c1: hexARgb('#ffbf5e'), c2: hexARgb('#ff7a3d') })
    expect(coloresOrbe('error', base).c2).toEqual(hexARgb('#ff2d78'))
    expect(coloresOrbe('reposo', base).c1).toEqual(hexARgb('#38e1ff'))
  })

  it('usa el color personalizado de un estado y deja los demás como estaban', () => {
    const t = { ...base, stateColors: { hablando: '#FF0000' } }
    expect(resolverColorEstado('hablando', t)).toBe('#ff0000')
    expect(resolverColorEstado('pensando', t)).toBe('#9a7bff')
    expect(coloresOrbe('hablando', t).c1).toEqual([1, 0, 0])
    expect(esPersonalizado('hablando', t)).toBe(true)
    expect(esPersonalizado('pensando', t)).toBe(false)
  })

  it('un personalizado igual al de serie no cuenta como personalizado', () => {
    const t = { ...base, stateColors: { pensando: '#9A7BFF' } }
    expect(esPersonalizado('pensando', t)).toBe(false)
    expect(coloresOrbe('pensando', t)).toEqual(coloresOrbe('pensando', base))
  })

  it('ignora colores inválidos', () => {
    const t = { ...base, stateColors: { error: 'rojo' } }
    expect(resolverColorEstado('error', t)).toBe('#ff4d5e')
    expect(limpiarColores({ error: 'rojo', hablando: '#ABC' })).toEqual({ hablando: '#aabbcc' })
  })

  it('reposo y escucha siguen al acento cuando cambia', () => {
    const t = { ...base, accent: '#ff5cc8' }
    expect(resolverColorEstado('reposo', t)).toBe('#ff5cc8')
    expect(coloresOrbe('reposo', t).c1).toEqual(hexARgb('#ff5cc8'))
  })

  it('monocromo: todos los estados usan el acento, aunque haya personalizados', () => {
    const t = { accent: '#3dff7a', stateColors: { hablando: '#ff0000', error: '#ffffff' }, monochrome: true }
    for (const e of ESTADOS_ORBE) {
      expect(resolverColorEstado(e, t)).toBe('#3dff7a')
      if (e !== 'escuchando') expect(coloresOrbe(e, t)).toEqual(coloresOrbe('reposo', t))
    }
    expect(coloresOrbe('hablando', t).c1).toEqual(hexARgb('#3dff7a'))
  })

  it('los temas predefinidos están completos, son válidos y se reconocen', () => {
    expect(TEMAS_ORBE.map((t) => t.nombre)).toEqual(['JARVIS', 'Ultrón', 'Viernes', 'Matrix', 'Iron Man', 'Ártico', 'Solar', 'Océano'])
    for (const t of TEMAS_ORBE) {
      expect(normalizarHex(t.accent)).toBe(t.accent)
      for (const e of ESTADOS_ORBE) expect(normalizarHex(t.stateColors[e])).toBe(t.stateColors[e])
      expect(temaActivo({ accent: t.accent, stateColors: { ...t.stateColors }, monochrome: false })?.id).toBe(t.id)
    }
    const ultron = TEMAS_ORBE[1]
    expect(temaActivo({ accent: ultron.accent, stateColors: { ...ultron.stateColors, error: '#000000' } })).toBeNull()
    expect(temaActivo({ accent: ultron.accent, stateColors: ultron.stateColors, monochrome: true })).toBeNull()
  })
})

describe('nivel sintético', () => {
  it('solo hay nivel al hablar o escuchar, siempre en 0..1', () => {
    for (let t = 0; t < 20; t += 0.37) {
      const h = nivelSintetico('hablando', t)
      expect(h).toBeGreaterThanOrEqual(0)
      expect(h).toBeLessThanOrEqual(1)
      expect(nivelSintetico('reposo', t)).toBe(0)
      expect(nivelSintetico('pensando', t)).toBe(0)
    }
    expect(nivelSintetico('escuchando', 1)).toBeGreaterThan(0)
  })
})

describe('posición del orbe flotante', () => {
  // pantalla 1920×1080 con la barra de tareas abajo (48 px)
  const area = { x: 0, y: 0, width: 1920, height: 1032 }

  it('limita el tamaño a 96–240 px', () => {
    expect(tamanoWidget(50)).toBe(96)
    expect(tamanoWidget(500)).toBe(240)
    expect(tamanoWidget(141.6)).toBe(142)
    expect(tamanoWidget(Number.NaN)).toBe(140)
  })

  it('coloca el widget en cada esquina del área de trabajo con margen', () => {
    expect(posicionEnEsquina('abajo-derecha', area, 140)).toEqual({ x: 1920 - 140 - 24, y: 1032 - 140 - 24, width: 140, height: 140 })
    expect(posicionEnEsquina('abajo-izquierda', area, 140)).toEqual({ x: 24, y: 868, width: 140, height: 140 })
    expect(posicionEnEsquina('arriba-derecha', area, 140)).toEqual({ x: 1756, y: 24, width: 140, height: 140 })
    expect(posicionEnEsquina('arriba-izquierda', area, 140)).toEqual({ x: 24, y: 24, width: 140, height: 140 })
  })

  it('respeta el desplazamiento del área de trabajo (barra arriba o a la izquierda, segunda pantalla)', () => {
    const barraIzquierda = { x: 62, y: 0, width: 1858, height: 1080 }
    expect(posicionEnEsquina('arriba-izquierda', barraIzquierda, 120)).toMatchObject({ x: 86, y: 24 })
    const segunda = { x: -1280, y: 100, width: 1280, height: 984 }
    expect(posicionEnEsquina('abajo-derecha', segunda, 100)).toMatchObject({ x: -124, y: 100 + 984 - 124 })
  })

  it('sin posición guardada usa la esquina de la pantalla principal', () => {
    expect(calcularPosicionWidget({ size: 160, corner: 'arriba-derecha' }, [area])).toEqual({ x: 1736, y: 24, width: 160, height: 160 })
  })

  it('con posición guardada la respeta, encajándola dentro del área', () => {
    expect(calcularPosicionWidget({ size: 140, corner: 'abajo-derecha', x: 500, y: 300 }, [area])).toEqual({ x: 500, y: 300, width: 140, height: 140 })
    // asomando por la derecha (centro aún en pantalla): se mete dentro
    expect(calcularPosicionWidget({ size: 140, corner: 'abajo-derecha', x: 1830, y: 300 }, [area])).toMatchObject({ x: 1780, y: 300 })
    expect(calcularPosicionWidget({ size: 140, corner: 'abajo-derecha', x: 600, y: 1000 }, [area])).toMatchObject({ x: 600, y: 892 })
  })

  it('si la pantalla donde estaba ya no existe, vuelve a la esquina', () => {
    const r = calcularPosicionWidget({ size: 140, corner: 'abajo-izquierda', x: 2500, y: 400 }, [area])
    expect(r).toEqual(posicionEnEsquina('abajo-izquierda', area, 140))
  })

  it('reconoce la segunda pantalla', () => {
    const segunda = { x: 1920, y: 0, width: 1280, height: 1024 }
    expect(calcularPosicionWidget({ size: 140, corner: 'abajo-derecha', x: 2500, y: 400 }, [area, segunda])).toMatchObject({ x: 2500, y: 400 })
  })

  it('encajar no deja salir el rectángulo por ningún lado', () => {
    expect(encajar({ x: -50, y: -50, width: 100, height: 100 }, area)).toMatchObject({ x: 0, y: 0 })
    expect(encajar({ x: 5000, y: 5000, width: 100, height: 100 }, area)).toMatchObject({ x: 1820, y: 932 })
  })

  it('en un área diminuta el margen se reduce para que quepa', () => {
    const r = posicionEnEsquina('abajo-derecha', { x: 0, y: 0, width: 150, height: 150 }, 140)
    expect(r.x).toBeGreaterThanOrEqual(0)
    expect(r.x + r.width).toBeLessThanOrEqual(150)
  })
})
