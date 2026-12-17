import { describe, expect, it } from 'vitest'
import { hitosEnFrase } from '../../../src/renderer/src/estado/sincroniaVoz'

describe('sincronía de la autodestrucción con la voz', () => {
  it('reparte los números de un trozo según su duración', () => {
    const texto = 'Cinco. Cuatro. Tres. Dos. Uno. ¡Bum! Tranquilo, era broma.'
    const h = hitosEnFrase({ texto, duracionMs: 5800 }, false)
    expect(h.map((x) => x.hito)).toEqual([5, 4, 3, 2, 1, 'bum', 'rearme'])
    expect(h[0]!.retrasoMs).toBe(0)
    // cada hito después del anterior y el «bum» antes del rearmado
    for (let i = 1; i < h.length; i++) expect(h[i]!.retrasoMs).toBeGreaterThan(h[i - 1]!.retrasoMs)
    expect(h.at(-1)!.retrasoMs).toBeLessThan(5800)
  })
  it('la voz del sistema marca cada palabra: solo el hito que suena', () => {
    const texto = 'Cinco. Cuatro. Tres.'
    expect(hitosEnFrase({ texto, indice: 7 }, false)).toEqual([{ hito: 4, retrasoMs: 0 }])
    expect(hitosEnFrase({ texto, indice: 0 }, false)).toEqual([{ hito: 5, retrasoMs: 0 }])
  })
  it('ninguno, un, dosis… no son números', () => {
    expect(hitosEnFrase({ texto: 'Ha sido un honor servirte, ninguno lo dosifica.', duracionMs: 2000 }, false)).toEqual([])
  })
  it('tras la explosión, la siguiente frase es el rearmado', () => {
    expect(hitosEnFrase({ texto: 'Sistemas restaurados.' }, true)).toEqual([{ hito: 'rearme', retrasoMs: 0 }])
  })
  it('mientras dice «sistema destruido» no se rearma; se rearma cuando anuncia el reinicio', () => {
    expect(hitosEnFrase({ texto: 'Sistema destruido.' }, true)).toEqual([])
    expect(hitosEnFrase({ texto: 'Fallo total del sistema.' }, true)).toEqual([])
    const texto = '¡Bum! ... Núcleo destruido. ... ... Reiniciando. Sistemas restaurados.'
    const h = hitosEnFrase({ texto, duracionMs: 4000 }, false)
    expect(h.map((x) => x.hito)).toEqual(['bum', 'rearme'])
    // el rearmado llega con «Reiniciando», no justo después del «¡bum!»
    expect(h[1]!.retrasoMs).toBeGreaterThan(4000 * (texto.indexOf('Reiniciando') - 1) / texto.length)
  })
  it('voz del sistema: el rearmado suena en la palabra que lo anuncia', () => {
    const texto = 'Núcleo destruido. Reiniciando.'
    expect(hitosEnFrase({ texto, indice: 0 }, true)).toEqual([])
    expect(hitosEnFrase({ texto, indice: texto.indexOf('Reiniciando') }, true)).toEqual([{ hito: 'rearme', retrasoMs: 0 }])
  })
})
