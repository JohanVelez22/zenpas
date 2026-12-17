import { describe, expect, it } from 'vitest'
import { pulirPcm, reproducirEnCadena } from '@renderer/voz/cadenaVoz'
import { limpiarTexto, trocearOraciones } from '@renderer/voz/limpiarTexto'

const esperar = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Sintetizador falso que registra la línea de tiempo de eventos. */
function escenario(retrasoSintesis = 10, duracion = 30) {
  const eventos: string[] = []
  let enVuelo = 0
  let maxEnVuelo = 0
  return {
    eventos,
    get maxEnVuelo() {
      return maxEnVuelo
    },
    sintetizar: async (t: string, i: number) => {
      eventos.push(`sint:${i}`)
      enVuelo++
      maxEnVuelo = Math.max(maxEnVuelo, enVuelo)
      await esperar(retrasoSintesis)
      enVuelo--
      eventos.push(`listo:${i}`)
      return `audio(${t})`
    },
    reproducir: async (a: string, i: number) => {
      eventos.push(`play:${i}`)
      await esperar(duracion)
      eventos.push(`fin:${i}`)
      expect(a).toMatch(/^audio\(/)
    }
  }
}

describe('reproducirEnCadena', () => {
  it('reproduce en orden y sintetiza el siguiente mientras suena el actual', async () => {
    const e = escenario()
    const n = await reproducirEnCadena(['a', 'b', 'c'], { ...e, vigente: () => true })
    expect(n).toBe(3)
    const ev = e.eventos
    const plays = ev.filter((x) => x.startsWith('play'))
    expect(plays).toEqual(['play:0', 'play:1', 'play:2'])
    // la síntesis del 1 empieza antes de que termine de sonar el 0
    expect(ev.indexOf('sint:1')).toBeLessThan(ev.indexOf('fin:0'))
    // y ya está lista cuando acaba el 0 (sin hueco)
    expect(ev.indexOf('listo:1')).toBeLessThan(ev.indexOf('fin:0'))
    // nunca más de una síntesis en vuelo con adelanto 1 (el worker es secuencial)
    expect(e.maxEnVuelo).toBe(1)
  })

  it('no pide nada más tras cancelar', async () => {
    const e = escenario()
    let vigente = true
    const p = reproducirEnCadena(['a', 'b', 'c', 'd'], {
      ...e,
      vigente: () => vigente,
      reproducir: async (a, i) => {
        await e.reproducir(a, i)
        if (i === 1) vigente = false
      }
    })
    expect(await p).toBe(2)
    expect(e.eventos).not.toContain('play:2')
    expect(e.eventos).not.toContain('sint:3')
  })

  it('un fallo de síntesis indica desde qué trozo continuar', async () => {
    const e = escenario(1, 1)
    const error = await reproducirEnCadena(['a', 'b', 'c'], {
      ...e,
      vigente: () => true,
      sintetizar: async (t, i) => {
        if (i === 1) throw new Error('modelo roto')
        return e.sintetizar(t, i)
      }
    }).catch((x: unknown) => x as Error & { indice?: number })
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe('modelo roto')
    expect((error as { indice?: number }).indice).toBe(1)
    expect(e.eventos).toContain('fin:0')
  })

  it('funciona con el troceo real por oraciones', async () => {
    const texto = limpiarTexto(
      '## Resumen\nHola, soy **Zenpas**. Hoy hace sol en Madrid, con 24 grados. ¿Quieres que abra el calendario? Te espero.'
    )
    const trozos = trocearOraciones(texto)
    expect(trozos.length).toBeGreaterThan(1)
    const e = escenario(1, 1)
    const leidos: string[] = []
    await reproducirEnCadena(trozos, {
      vigente: () => true,
      sintetizar: async (t) => t,
      reproducir: async (a) => void leidos.push(a)
    })
    expect(leidos.join(' ')).toBe(trozos.join(' '))
    expect(e.eventos).toEqual([])
  })

  it('sin trozos no hace nada', async () => {
    expect(await reproducirEnCadena([], { vigente: () => true, sintetizar: async () => 1, reproducir: async () => {} })).toBe(0)
  })
})

describe('pulirPcm', () => {
  const fr = 22050
  const tono = (n: number, amp: number): Float32Array => Float32Array.from({ length: n }, (_, i) => amp * Math.sin(i / 5))

  it('recorta silencios largos dejando margen y aplica fundidos', () => {
    const pcm = new Float32Array(fr) // 1 s
    pcm.set(tono(fr / 2, 0.5), fr / 4)
    const r = pulirPcm(pcm, fr)
    expect(r.length).toBeLessThan(pcm.length)
    expect(r.length).toBeGreaterThan(fr / 2)
    expect(r[0]).toBe(0)
    expect(Math.abs(r[r.length - 1]!)).toBeLessThan(1e-6)
  })

  it('baja la ganancia si satura y la sube si es muy floja; deja intacto lo normal', () => {
    const pico = (x: Float32Array): number => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
    expect(pico(pulirPcm(tono(4000, 1.4), fr))).toBeLessThanOrEqual(0.951)
    expect(pico(pulirPcm(tono(4000, 0.1), fr))).toBeCloseTo(0.2, 1)
    expect(pico(pulirPcm(tono(4000, 0.6), fr))).toBeCloseTo(0.6, 2)
  })

  it('silencio total → vacío', () => {
    expect(pulirPcm(new Float32Array(1000), fr).length).toBe(0)
    expect(pulirPcm(new Float32Array(0), fr).length).toBe(0)
  })
})
