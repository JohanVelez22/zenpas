/**
 * Conversación seguida (0.3.7): tras responder a una orden de voz, Zenpas escucha la réplica unos
 * segundos sin pedir otra vez «Zenpas». Lo que no sea una orden vuelve a reposo sin avisar.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VoiceSettings } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import { silencio, vozSimulada } from './senales'

const control = vi.hoisted(() => ({ textos: [] as string[] }))

vi.mock('@renderer/voz/reconocedor', () => ({
  ClienteWhisper: class {
    cargar(): Promise<void> {
      return Promise.resolve()
    }
    transcribir(): Promise<string> {
      return Promise.resolve(control.textos.shift() ?? '')
    }
    destruir(): void {}
  }
}))

const { MotorVoz } = await import('@renderer/voz/motor')

interface Interno {
  alSegmento(a: Float32Array, ms: number): Promise<void>
  alCambiarHabla(h: boolean): void
  entregar(t: string): void
  modo: 'reposo' | 'escuchando'
  habilitado: boolean
  seguimiento: boolean
  mic: { abierto: boolean } | null
}

function crear(extra: Partial<VoiceSettings> = {}) {
  const motor = new MotorVoz({ current: 0 })
  const entregados: string[] = []
  motor.configurar({ ...DEFAULT_SETTINGS.voice, sttEngine: 'whisper-local', ttsEngine: 'sistema', speakerVerification: { enabled: false, threshold: 0.75 }, ...extra }, false, (t) => entregados.push(t))
  const m = motor as unknown as Interno
  m.habilitado = true
  m.mic = { abierto: true } as never
  return { m, entregados }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  control.textos = []
})
afterEach(() => vi.useRealTimers())

describe('conversación seguida', () => {
  it('tras responder a una orden de voz escucha la réplica sin palabra de activación', async () => {
    const { m, entregados } = crear()
    m.entregar('¿qué hora es?')
    m.alCambiarHabla(true)
    m.alCambiarHabla(false)
    expect(m.modo).toBe('escuchando')
    expect(m.seguimiento).toBe(true)
    control.textos = ['y en Madrid']
    await m.alSegmento(vozSimulada(1200), 1200)
    expect(entregados).toEqual(['¿qué hora es?', 'Y en Madrid'])
  })

  it('si nadie contesta vuelve a reposo en silencio', () => {
    const { m } = crear()
    m.entregar('hola')
    m.alCambiarHabla(true)
    m.alCambiarHabla(false)
    vi.advanceTimersByTime(7000)
    expect(m.modo).toBe('reposo')
    expect(m.seguimiento).toBe(false)
  })

  it('el ruido durante la espera no se envía', async () => {
    const { m, entregados } = crear()
    m.entregar('hola')
    m.alCambiarHabla(true)
    m.alCambiarHabla(false)
    control.textos = ['y']
    await m.alSegmento(silencio(1500, 0.05, 3), 1500)
    expect(entregados).toEqual(['hola'])
    expect(m.modo).toBe('reposo')
  })

  it('desactivada, no sigue escuchando', () => {
    const { m } = crear({ followUp: false })
    m.entregar('hola')
    m.alCambiarHabla(true)
    m.alCambiarHabla(false)
    expect(m.modo).toBe('reposo')
  })
})
