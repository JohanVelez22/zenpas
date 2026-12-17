import { describe, expect, it } from 'vitest'
import { DetectorVoz, aDecibelios, rmsDe, zcrDe, type EventoVad } from '@renderer/voz/vad'
import { FS, aleatorio, conRuido, silencio, tono, unir, vozSimulada } from './senales'

/** procesa en bloques de 320 muestras (como el worklet) y devuelve los eventos */
function pasar(vad: DetectorVoz, x: Float32Array, bloque = 320): EventoVad[] {
  const ev: EventoVad[] = []
  for (let i = 0; i < x.length; i += bloque) ev.push(...vad.procesar(x.subarray(i, i + bloque)))
  return ev
}
const fines = (ev: EventoVad[]) => ev.filter((e): e is Extract<EventoVad, { tipo: 'fin' }> => e.tipo === 'fin')

describe('medidas básicas', () => {
  it('rms, dB y zcr de un tono', () => {
    const x = tono(100, 1000, 0.5)
    expect(rmsDe(x)).toBeCloseTo(0.5 / Math.SQRT2, 2)
    expect(aDecibelios(0)).toBe(-100)
    expect(aDecibelios(1)).toBeCloseTo(0)
    // 1000 Hz a 16 kHz → 2000 cruces/s → 0,125 por muestra
    expect(zcrDe(x)).toBeCloseTo(0.125, 2)
  })
})

describe('DetectorVoz', () => {
  it('no detecta nada en silencio con ruido de fondo', () => {
    const vad = new DetectorVoz()
    const ev = pasar(vad, silencio(5000))
    expect(ev).toEqual([])
    expect(vad.enVoz).toBe(false)
    expect(vad.pisoRuidoDb).toBeLessThan(-55)
  })

  it('detecta una ráfaga de tono y la entrega con pre-roll al terminar el silencio', () => {
    const vad = new DetectorVoz()
    const x = unir(silencio(1000), conRuido(tono(1000, 300, 0.2)), silencio(1500, 0.0015, 9))
    const ev = pasar(vad, x)
    expect(ev.map((e) => e.tipo)).toEqual(['inicio', 'fin'])
    const fin = fines(ev)[0]!
    expect(fin.motivo).toBe('silencio')
    // ~1 s de tono + hasta 300 ms de pre-roll + 200 ms de cola
    expect(fin.duracionMs).toBeGreaterThanOrEqual(1100)
    expect(fin.duracionMs).toBeLessThanOrEqual(1600)
    expect(fin.audio.length).toBe((fin.duracionMs / 1000) * FS)
  })

  it('el pre-roll incluye audio anterior al inicio detectado', () => {
    const vad = new DetectorVoz({ preRollMs: 300 })
    const x = unir(silencio(1000), conRuido(tono(600, 300, 0.2)), silencio(1200))
    const fin = fines(pasar(vad, x))[0]!
    // las primeras muestras del segmento son el silencio previo (pre-roll)
    expect(rmsDe(fin.audio, 0, 1600)).toBeLessThan(0.01)
  })

  it('una frase con pausas cortas entre sílabas es un solo segmento', () => {
    const vad = new DetectorVoz()
    const silaba = (s: number) => vozSimulada(250, s)
    const pausa = (s: number) => silencio(180, 0.0015, s)
    const frase = unir(silaba(1), pausa(2), silaba(3), pausa(4), silaba(5), pausa(6), silaba(7))
    const ev = pasar(vad, unir(silencio(800), frase, silencio(1200, 0.0015, 11)))
    expect(fines(ev)).toHaveLength(1)
    expect(ev.filter((e) => e.tipo === 'inicio')).toHaveLength(1)
  })

  it('dos frases separadas por más de 800 ms son dos segmentos', () => {
    const vad = new DetectorVoz()
    const x = unir(silencio(800), vozSimulada(900, 1), silencio(1300, 0.0015, 5), vozSimulada(700, 2), silencio(1200, 0.0015, 6))
    const f = fines(pasar(vad, x))
    expect(f).toHaveLength(2)
    expect(f[0]!.duracionMs).toBeGreaterThan(900)
  })

  it('descarta golpes/clics más cortos que la voz mínima', () => {
    const vad = new DetectorVoz({ minVozMs: 200 })
    const x = unir(silencio(800), tono(100, 300, 0.4), silencio(1200))
    const ev = pasar(vad, x)
    expect(fines(ev)).toHaveLength(0)
    expect(ev.some((e) => e.tipo === 'descartado')).toBe(true)
  })

  it('un tono continuo se aprende como ruido de fondo antes del máximo y no vuelve a abrir segmentos', () => {
    const vad = new DetectorVoz({ maxSegmentoMs: 15000 })
    const x = unir(silencio(500), conRuido(tono(20000, 250, 0.1)))
    const ev = pasar(vad, x)
    const f = fines(ev)
    expect(f).toHaveLength(1)
    expect(f[0]!.duracionMs).toBeLessThan(15000)
    // tras recalibrar no vuelve a abrir otro segmento con el mismo tono
    expect(vad.enVoz).toBe(false)
  })

  it('la sensibilidad cambia el umbral: voz muy baja solo se detecta con sensibilidad alta', () => {
    const baja = unir(silencio(800), vozSimulada(800, 3, 0.006), silencio(1200))
    expect(fines(pasar(new DetectorVoz({ sensibilidad: 0 }), baja))).toHaveLength(0)
    expect(fines(pasar(new DetectorVoz({ sensibilidad: 1 }), baja))).toHaveLength(1)
  })

  it('el margen extra (mientras habla el asistente) exige más energía', () => {
    const vad = new DetectorVoz({ sensibilidad: 0.5 })
    const umbral = vad.umbralInicioDb()
    vad.setMargenExtra(10)
    expect(vad.umbralInicioDb()).toBeCloseTo(umbral + 10)
  })

  it('rechaza ruido blanco fuerte (ZCR alta) como inicio de voz', () => {
    const vad = new DetectorVoz()
    const x = unir(silencio(800), silencio(1000, 0.3, 77), silencio(1200))
    expect(fines(pasar(vad, x))).toHaveLength(0)
  })

  it('forzarFin entrega el segmento abierto y reiniciar lo descarta', () => {
    const vad = new DetectorVoz()
    pasar(vad, unir(silencio(800), vozSimulada(600, 4)))
    expect(vad.enVoz).toBe(true)
    const ev = vad.forzarFin()
    expect(ev?.tipo).toBe('fin')
    expect(ev && ev.tipo === 'fin' && ev.motivo).toBe('forzado')
    expect(vad.forzarFin()).toBeNull()

    pasar(vad, vozSimulada(600, 5))
    expect(vad.enVoz).toBe(true)
    vad.reiniciar()
    expect(vad.enVoz).toBe(false)
    expect(fines(pasar(vad, silencio(1500)))).toHaveLength(0)
  })

  it('es independiente del tamaño de bloque de entrada', () => {
    const x = unir(silencio(800), vozSimulada(900, 1), silencio(1300))
    const a = fines(pasar(new DetectorVoz(), x, 320))
    const b = fines(pasar(new DetectorVoz(), x, 128))
    const c = fines(pasar(new DetectorVoz(), x, 4096))
    expect(a.map((e) => e.duracionMs)).toEqual(b.map((e) => e.duracionMs))
    expect(a.map((e) => e.duracionMs)).toEqual(c.map((e) => e.duracionMs))
  })
})

/** ruido de fondo «de voces» (TV, gente, portátil ruidoso): armónicos con un nivel que cambia cada 200 ms */
function ruidoVariable(ms: number, semilla = 11, dbMin = -40, dbMax = -18): Float32Array {
  const r = aleatorio(semilla)
  const base = vozSimulada(ms, semilla + 1, 1)
  const rmsBase = rmsDe(base)
  const x = new Float32Array(base.length)
  const paso = FS / 5
  let nivel = 0
  for (let i = 0; i < x.length; i++) {
    if (i % paso === 0) nivel = 10 ** ((dbMin + r() * (dbMax - dbMin)) / 20) / rmsBase
    x[i] = base[i]! * nivel
  }
  return x
}

const sumar = (a: Float32Array, b: Float32Array, desde = 0): Float32Array => {
  const x = a.slice()
  for (let i = 0; i < b.length && desde + i < x.length; i++) x[desde + i]! += b[i]!
  return x
}

describe('ruido de fondo fuerte y variable', () => {
  it('con solo ruido no queda pegado en segmentos de 15 s', () => {
    const vad = new DetectorVoz()
    const f = fines(pasar(vad, ruidoVariable(40_000)))
    const largos = f.filter((e) => e.motivo === 'maximo')
    // como mucho el primero llega al máximo mientras aprende el ruido
    expect(largos.length).toBeLessThanOrEqual(1)
    expect(f.slice(1).every((e) => e.duracionMs < 8000)).toBe(true)
    expect(f.slice(1).filter((e) => e.duracionMs < 3000).length).toBeGreaterThan(f.length / 2)
  })

  it('una orden dicha sobre el ruido termina por silencio y no arrastra el ruido', () => {
    const vad = new DetectorVoz()
    const ruido = ruidoVariable(20_000)
    const voz = vozSimulada(1800, 9, 0.35)
    const x = sumar(ruido, voz, FS * 12)
    const ev = pasar(vad, x)
    const f = fines(ev)
    // el segmento que contiene la voz (12 s .. 13,8 s)
    let conVoz: (typeof f)[number] | undefined
    // posición de cada segmento contando las muestras procesadas
    const vad2 = new DetectorVoz()
    let fin = 0
    for (let i = 0; i < x.length; i += 320) {
      for (const e of vad2.procesar(x.subarray(i, i + 320))) {
        if (e.tipo !== 'fin') continue
        fin = (i + 320) / FS
        const inicio = fin - e.duracionMs / 1000
        if (inicio < 13.8 && fin > 12) conVoz = e
      }
    }
    expect(conVoz).toBeDefined()
    expect(conVoz!.motivo).toBe('silencio')
    expect(conVoz!.duracionMs).toBeLessThan(5000)
    expect(f.length).toBeGreaterThan(0)
  })

  it('en una habitación silenciosa un dictado largo con pausas cortas sigue siendo un solo segmento', () => {
    const vad = new DetectorVoz()
    const partes: Float32Array[] = [silencio(4000)]
    for (let k = 0; k < 6; k++) partes.push(conRuido(vozSimulada(1500, 20 + k, 0.25)), silencio(300, 0.0015, k + 2))
    partes.push(silencio(1500))
    const f = fines(pasar(vad, unir(...partes)))
    expect(f).toHaveLength(1)
    expect(f[0]!.motivo).toBe('silencio')
    expect(f[0]!.duracionMs).toBeGreaterThan(10000)
  })

  it('setMaxSegmentoMs acorta el máximo', () => {
    const vad = new DetectorVoz()
    vad.setMaxSegmentoMs(3000)
    const f = fines(pasar(vad, unir(silencio(500), vozSimulada(6000, 7, 0.3))))
    expect(f[0]!.motivo).toBe('maximo')
    expect(f[0]!.duracionMs).toBe(3000)
  })
})
