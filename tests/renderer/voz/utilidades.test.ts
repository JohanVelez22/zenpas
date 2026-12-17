import { describe, expect, it } from 'vitest'
import { EnvolventeHabla, nivelDesdeRms, suavizar } from '@renderer/voz/envolvente'
import { AcumuladorProgreso, idiomaWhisper } from '@renderer/voz/mensajesWhisper'
import { duracionSonido } from '@renderer/voz/sonidos'

describe('nivel y envolvente', () => {
  it('nivelDesdeRms mapea dB a 0..1', () => {
    expect(nivelDesdeRms(0)).toBe(0)
    expect(nivelDesdeRms(1e-4)).toBe(0)
    expect(nivelDesdeRms(1)).toBe(1)
    const medio = nivelDesdeRms(10 ** (-33.5 / 20))
    expect(medio).toBeGreaterThan(0.4)
    expect(medio).toBeLessThan(0.6)
  })
  it('suavizar sube rápido y baja despacio', () => {
    expect(suavizar(0, 1)).toBeCloseTo(0.5)
    expect(suavizar(1, 0)).toBeCloseTo(0.88)
  })
  it('la envolvente pulsa con cada palabra y decae', () => {
    const e = new EnvolventeHabla()
    expect(e.valor(0)).toBe(0)
    e.iniciar()
    const base = e.valor(1000)
    expect(base).toBeGreaterThan(0)
    expect(base).toBeLessThan(0.35)
    e.pulso(2000)
    expect(e.valor(2000)).toBeGreaterThan(0.6)
    expect(e.valor(2600)).toBeLessThan(0.35)
    e.detener()
    expect(e.valor(3000)).toBe(0)
  })
})

describe('whisper: utilidades', () => {
  it('idiomaWhisper', () => {
    expect(idiomaWhisper('es')).toBe('es')
    expect(idiomaWhisper('es-MX')).toBe('es')
    expect(idiomaWhisper('auto')).toBeNull()
    expect(idiomaWhisper('')).toBeNull()
  })
  it('AcumuladorProgreso combina archivos', () => {
    const a = new AcumuladorProgreso()
    expect(a.valor()).toBe(0)
    a.actualizar('encoder.onnx', 50, 100)
    expect(a.actualizar('decoder.onnx', 0, 300)).toBeCloseTo(50 / 400)
    expect(a.terminar('encoder.onnx')).toBeCloseTo(100 / 400)
    a.terminar('decoder.onnx')
    expect(a.valor()).toBe(1)
  })
  it('duración del sonido de activación', () => {
    expect(duracionSonido('activacion')).toBeGreaterThan(100)
    expect(duracionSonido('activacion')).toBeLessThan(400)
  })
})
