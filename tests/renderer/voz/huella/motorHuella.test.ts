/**
 * Integración en el motor de voz: el comando se verifica a la vez que se transcribe y solo se
 * entrega si la voz coincide (o si falla el modelo y la política es fail-open).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VoiceSettings } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import { normalizarL2 } from '@renderer/voz/huella/matematicas'
import { MODELO_HUELLA } from '@renderer/voz/huella/tipos'
import { silencio, unir, vozSimulada } from '../senales'
import { ExtractorFalso, variante, vectorAleatorio } from './falsos'

const control = vi.hoisted(() => ({
  texto: 'abre spotify',
  transcripciones: 0,
  /** resuelve la transcripción en curso (para comprobar que la verificación va en paralelo) */
  soltar: null as null | (() => void),
  extractor: null as unknown
}))

vi.mock('@renderer/voz/reconocedor', () => ({
  ClienteWhisper: class {
    cargar(): Promise<void> {
      return Promise.resolve()
    }
    transcribir(): Promise<string> {
      control.transcripciones++
      return new Promise((ok) => {
        control.soltar = () => ok(control.texto)
      })
    }
    destruir(): void {}
  }
}))
vi.mock('@renderer/voz/huella/extractor', () => ({
  // el gestor crea el cliente con `new`: devolvemos el extractor falso del test
  ClienteHuella: function ClienteHuella() {
    return control.extractor
  }
}))

const { MotorVoz } = await import('@renderer/voz/motor')

const yo = vectorAleatorio(7)
const comando = unir(silencio(200), vozSimulada(1500, 3), silencio(300))

function ajustes(enabled: boolean): VoiceSettings {
  return { ...DEFAULT_SETTINGS.voice, ttsEngine: 'sistema', speakerVerification: { enabled, threshold: 0.75 } }
}

async function preparar(enabled = true) {
  const extractor = new ExtractorFalso()
  control.extractor = extractor
  const motor = new MotorVoz({ current: 0 })
  const entregados: string[] = []
  const rechazos: number[] = []
  motor.configurar(ajustes(enabled), false, (t) => entregados.push(t), (s) => rechazos.push(s))
  await motor.huellaGestor.inicializar()
  await motor.huellaGestor.guardar([1, 2, 3].map((s) => variante(yo, s)))
  return { motor, extractor, entregados, rechazos }
}

/** procesarComando es privado: se invoca como lo haría el VAD tras la activación */
const procesar = (m: InstanceType<typeof MotorVoz>, audio: Float32Array): Promise<void> =>
  (m as unknown as { procesarComando(a: Float32Array): Promise<void> }).procesarComando(audio)

async function terminar(p: Promise<void>): Promise<void> {
  for (let i = 0; i < 200 && !control.soltar; i++) await Promise.resolve()
  control.soltar?.()
  control.soltar = null
  await p
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  control.transcripciones = 0
})
afterEach(() => vi.restoreAllMocks())

describe('motor de voz con «solo obedece a mi voz»', () => {
  it('mi voz: entrega el comando y guarda la última verificación', async () => {
    const { motor, extractor, entregados, rechazos } = await preparar()
    extractor.fijo = variante(yo, 50, 0.1)
    const p = procesar(motor, comando)
    // la verificación ya se pidió antes de que termine la transcripción (en paralelo)
    for (let i = 0; i < 200 && (extractor.llamadas === 0 || control.transcripciones === 0); i++) await Promise.resolve()
    expect(extractor.llamadas).toBe(1)
    expect(control.transcripciones).toBe(1)
    await terminar(p)
    expect(entregados).toEqual(['Abre spotify'])
    expect(rechazos).toEqual([])
    expect(motor.instantanea().ultimaVerificacion).toMatchObject({ aceptada: true })
  })

  it('otra voz: no entrega, avisa «No reconocí tu voz» y llama a onRechazo', async () => {
    const { motor, extractor, entregados, rechazos } = await preparar()
    extractor.fijo = vectorAleatorio(999)
    await terminar(procesar(motor, comando))
    expect(entregados).toEqual([])
    expect(rechazos).toHaveLength(1)
    expect(rechazos[0]).toBeLessThan(0.75)
    expect(motor.instantanea().error).toBe('No reconocí tu voz.')
    expect(motor.instantanea().ultimaVerificacion).toMatchObject({ aceptada: false })
  })

  it('verificación desactivada: no se llama al modelo', async () => {
    const { motor, extractor, entregados } = await preparar(false)
    await terminar(procesar(motor, comando))
    expect(entregados).toEqual(['Abre spotify'])
    expect(extractor.llamadas).toBe(0)
  })

  it('fail-open: modelo roto → se obedece; fail-closed → no', async () => {
    const { motor, extractor, entregados, rechazos } = await preparar()
    extractor.fallo = new Error('sin conexión')
    await terminar(procesar(motor, comando))
    expect(entregados).toEqual(['Abre spotify'])
    expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/fail-open/))

    motor.huellaGestor.setNoObedecerSiFalla(true)
    await terminar(procesar(motor, comando))
    expect(entregados).toHaveLength(1)
    expect(rechazos).toHaveLength(1)
    expect(Number.isNaN(rechazos[0])).toBe(true)
    expect(motor.instantanea().error).toMatch(/No pude comprobar tu voz/)
    motor.huellaGestor.setNoObedecerSiFalla(false)
  })

  it('un comando corto se verifica junto al audio de la activación', async () => {
    const { motor, extractor, entregados } = await preparar()
    extractor.fijo = yo
    const espia = vi.spyOn(motor.huellaGestor, 'verificar')
    const activacion = vozSimulada(700, 1)
    ;(motor as unknown as { audioActivacion: unknown }).audioActivacion = { audio: activacion, ts: Date.now() }
    const corto = vozSimulada(500, 2)
    await terminar(procesar(motor, corto))
    expect(entregados).toEqual(['Abre spotify'])
    expect(espia.mock.calls[0]![0].length).toBeGreaterThan(activacion.length + corto.length)
  })

  it('la huella se guarda con el modelo WavLM-SV', async () => {
    const { motor } = await preparar()
    expect(motor.instantanea().huella).toMatchObject({ registrada: true, modelo: MODELO_HUELLA })
    expect(normalizarL2(yo).length).toBe(64)
  })
})
