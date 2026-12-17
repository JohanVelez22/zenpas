/**
 * QA 0.3.6: al arrancar, el motor recibe primero los ajustes PREDETERMINADOS (motor neural-local)
 * y después los guardados. La precarga de la voz neural no debe dispararse con los predeterminados:
 * descargaba ~60 MB de voz Piper aunque el usuario usara la voz del sistema o la nube.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { VoiceSettings } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/defaults'

const control = vi.hoisted(() => ({ cargas: [] as string[] }))

vi.mock('@renderer/voz/vozNeural', async (original) => ({
  ...(await original<typeof import('@renderer/voz/vozNeural')>()),
  ClienteVozNeural: class {
    voces = []
    modeloCargado = ''
    cargar(id: string): Promise<void> {
      control.cargas.push(id)
      return Promise.resolve()
    }
    refrescar(): Promise<never[]> {
      return Promise.resolve([])
    }
    cancelar(): void {}
    destruir(): void {}
  }
}))
vi.mock('@renderer/voz/reconocedor', () => ({
  ClienteWhisper: class {
    cargar(): Promise<void> {
      return Promise.resolve()
    }
    transcribir(): Promise<string> {
      return Promise.resolve('')
    }
    destruir(): void {}
  }
}))

const { MotorVoz } = await import('@renderer/voz/motor')
const g = globalThis as { Worker?: unknown }
const workerOriginal = g.Worker

beforeAll(() => {
  g.Worker = class {}
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterAll(() => {
  g.Worker = workerOriginal
})

const predeterminados: VoiceSettings = { ...DEFAULT_SETTINGS.voice, wakeWordEnabled: false }

describe('precarga de la voz neural', () => {
  it('no se descarga con los ajustes predeterminados antes de cargar los del usuario', () => {
    control.cargas = []
    const motor = new MotorVoz({ current: 0 })
    expect(predeterminados.ttsEngine).toBe('neural-local')
    motor.configurar(predeterminados, false, () => undefined) // ajustes aún no leídos
    motor.configurar({ ...predeterminados, ttsEngine: 'sistema' }, false, () => undefined) // los del usuario
    expect(control.cargas).toEqual([])
  })

  it('sí se precarga cuando el usuario usa neural-local y la app está lista', () => {
    control.cargas = []
    const motor = new MotorVoz({ current: 0 })
    const m = motor as unknown as { abrirMic(): Promise<void>; escucharDispositivos(): void }
    m.abrirMic = () => Promise.resolve()
    m.escucharDispositivos = () => undefined
    motor.configurar(predeterminados, true, () => undefined)
    expect(control.cargas).toEqual([DEFAULT_SETTINGS.voice.neuralVoice])
  })
})
