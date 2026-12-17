/**
 * Palabra de activación con ruido de fondo: el VAD puede entregar un segmento largo en el que
 * «Zenpas» va a mitad; el motor debe mirar más allá del comienzo.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { VoiceSettings } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import { FS, silencio, unir, vozSimulada } from './senales'

const control = vi.hoisted(() => ({ textos: [] as string[], muestras: [] as number[] }))

vi.mock('@renderer/voz/reconocedor', () => ({
  ClienteWhisper: class {
    cargar(): Promise<void> {
      return Promise.resolve()
    }
    transcribir(audio: Float32Array): Promise<string> {
      control.muestras.push(audio.length)
      return Promise.resolve(control.textos.shift() ?? '')
    }
    destruir(): void {}
  }
}))

const { MotorVoz } = await import('@renderer/voz/motor')

const ajustes: VoiceSettings = {
  ...DEFAULT_SETTINGS.voice,
  sttEngine: 'whisper-local',
  ttsEngine: 'sistema',
  wakeWordEnabled: true,
  speakerVerification: { enabled: false, threshold: 0.75 }
}

const comprobar = (m: InstanceType<typeof MotorVoz>, audio: Float32Array): Promise<void> =>
  (m as unknown as { comprobarPalabra(a: Float32Array): Promise<void> }).comprobarPalabra(audio)

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
  control.textos = []
  control.muestras = []
})

describe('palabra de activación en segmentos largos', () => {
  it('encuentra «Zenpas» a mitad de un segmento con ruido y entrega la orden', async () => {
    const motor = new MotorVoz({ current: 0 })
    const entregados: string[] = []
    motor.configurar(ajustes, false, (t) => entregados.push(t))
    const audio = unir(silencio(6000, 0.02, 1), vozSimulada(1200, 5, 0.3), silencio(800, 0.02, 2))
    control.textos = ['Zenpas, abre Spotify.']
    await comprobar(motor, audio)
    // la ventana inicial (solo ruido, sin voz sonora) ya no pasa por Whisper: ahorro de CPU (QA 0.3.6)
    expect(control.muestras).toHaveLength(1)
    expect(control.muestras[0]).toBeLessThanOrEqual(3 * FS)
    expect(entregados).toEqual(['Abre Spotify.'])
  })

  it('una frase corta sin la palabra se transcribe una sola vez y se ignora', async () => {
    const motor = new MotorVoz({ current: 0 })
    const entregados: string[] = []
    motor.configurar(ajustes, false, (t) => entregados.push(t))
    control.textos = ['qué calor hace hoy']
    await comprobar(motor, vozSimulada(1500, 3, 0.3))
    expect(control.muestras).toHaveLength(1)
    expect(entregados).toEqual([])
  })
})
