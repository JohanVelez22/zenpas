import { describe, expect, it } from 'vitest'
import { TAM_CABECERA_WAV, codificarWav } from '@renderer/voz/wav'

const texto = (v: DataView, pos: number, n: number) => String.fromCharCode(...Array.from({ length: n }, (_, i) => v.getUint8(pos + i)))

describe('codificarWav', () => {
  it('escribe una cabecera RIFF/WAVE PCM 16 bits mono correcta', () => {
    const muestras = new Float32Array(1600)
    const buf = codificarWav(muestras, 16000)
    const v = new DataView(buf)
    expect(buf.byteLength).toBe(TAM_CABECERA_WAV + 1600 * 2)
    expect(texto(v, 0, 4)).toBe('RIFF')
    expect(v.getUint32(4, true)).toBe(36 + 3200)
    expect(texto(v, 8, 4)).toBe('WAVE')
    expect(texto(v, 12, 4)).toBe('fmt ')
    expect(v.getUint32(16, true)).toBe(16)
    expect(v.getUint16(20, true)).toBe(1) // PCM
    expect(v.getUint16(22, true)).toBe(1) // mono
    expect(v.getUint32(24, true)).toBe(16000)
    expect(v.getUint32(28, true)).toBe(32000) // bytes/s
    expect(v.getUint16(32, true)).toBe(2)
    expect(v.getUint16(34, true)).toBe(16)
    expect(texto(v, 36, 4)).toBe('data')
    expect(v.getUint32(40, true)).toBe(3200)
  })

  it('convierte y recorta las muestras', () => {
    const buf = codificarWav(new Float32Array([0, 1, -1, 0.5, 2, -3, Number.NaN]), 16000)
    const v = new DataView(buf, TAM_CABECERA_WAV)
    const leer = (i: number) => v.getInt16(i * 2, true)
    expect(leer(0)).toBe(0)
    expect(leer(1)).toBe(32767)
    expect(leer(2)).toBe(-32768)
    expect(leer(3)).toBe(16384)
    expect(leer(4)).toBe(32767)
    expect(leer(5)).toBe(-32768)
    expect(leer(6)).toBe(0)
  })

  it('audio vacío produce solo la cabecera; frecuencia inválida lanza', () => {
    expect(codificarWav(new Float32Array(0)).byteLength).toBe(44)
    expect(() => codificarWav(new Float32Array(1), 0)).toThrow(/Frecuencia/)
  })
})
