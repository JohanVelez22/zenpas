/**
 * Motor de voz con ruido de fondo (QA 0.3.6):
 *  - en reposo el ruido sin voz no pasa por Whisper (CPU) y la voz sí, con tope de tokens;
 *  - esperando una orden, «¿Qué?» / «¡Mira!» o un golpe no se envían al cerebro ni cancelan la escucha.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { VoiceSettings } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import { FS, silencio, unir, vozSimulada } from './senales'

const control = vi.hoisted(() => ({ textos: [] as string[], llamadas: [] as { muestras: number; maxTokens?: number }[] }))

vi.mock('@renderer/voz/reconocedor', () => ({
  ClienteWhisper: class {
    cargar(): Promise<void> {
      return Promise.resolve()
    }
    transcribir(audio: Float32Array, _idioma: string, maxTokens?: number): Promise<string> {
      control.llamadas.push({ muestras: audio.length, maxTokens })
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

interface Interno {
  comprobarPalabra(a: Float32Array): Promise<void>
  alSegmento(a: Float32Array, ms: number): Promise<void>
  fijarModo(m: 'reposo' | 'escuchando'): void
  modo: 'reposo' | 'escuchando'
  habilitado: boolean
  ruidoEscuchando: number
}

function crear() {
  const motor = new MotorVoz({ current: 0 })
  const entregados: string[] = []
  motor.configurar(ajustes, false, (t) => entregados.push(t))
  const m = motor as unknown as Interno
  return { motor, m, entregados }
}

/** pone el motor «esperando una orden» sin micrófono real */
function escuchando(m: Interno): void {
  m.habilitado = true
  m.ruidoEscuchando = 0
  m.fijarModo('escuchando')
}

const golpes = (): Float32Array => unir(...Array.from({ length: 12 }, (_, k) => unir(silencio(20, 0.5, k + 1), silencio(230, 0.02, k + 50))))

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  control.textos = []
  control.llamadas = []
})

describe('reposo con ruido de fondo', () => {
  it('el ruido sin voz (siseo, golpes) no se transcribe', async () => {
    const { m, entregados } = crear()
    control.textos = ['y', '¿Qué?', '¡Vamos!']
    await m.comprobarPalabra(silencio(2500, 0.1, 4))
    await m.comprobarPalabra(golpes())
    await m.comprobarPalabra(silencio(9000, 0.05, 8))
    expect(control.llamadas).toEqual([])
    expect(entregados).toEqual([])
  })

  it('la voz sí se transcribe, con el tope de tokens de la búsqueda de la palabra', async () => {
    const { m, entregados } = crear()
    control.textos = ['Same pas, abre Spotify.']
    await m.comprobarPalabra(unir(silencio(200, 0.01), vozSimulada(1400, 5, 0.3), silencio(300, 0.01)))
    expect(control.llamadas).toHaveLength(1)
    expect(control.llamadas[0]!.maxTokens).toBe(48)
    expect(entregados).toEqual(['Abre Spotify.'])
  })

  it('«Zenpas, ¿qué?» solo activa la escucha: «¿Qué?» no llega al cerebro', async () => {
    const { m, entregados } = crear()
    m.habilitado = true
    control.textos = ['Zenpas, ¿qué?']
    await m.comprobarPalabra(vozSimulada(1500, 6, 0.3))
    expect(entregados).toEqual([])
    expect(m.modo).toBe('escuchando')
    m.habilitado = false
  })
})

describe('voces de fondo (tele, gente) en reposo', () => {
  it('tras varias transcripciones en vano exige más volumen; la palabra dicha cerca sigue entrando', async () => {
    const { analizarSegmento } = await import('@renderer/voz/filtroRuido')
    const { m, entregados } = crear()
    const piso = (m as unknown as { vad: { pisoRuidoDb: number } }).vad.pisoRuidoDb
    const base = vozSimulada(1400, 9, 1)
    const picoBase = analizarSegmento(base, { frecuencia: FS, pisoDb: 0 }).picoSobrePisoDb
    // voz de fondo unos 15 dB sobre el piso, y la palabra dicha al micrófono unos 35 dB sobre el piso
    const escala = (db: number): Float32Array => base.map((v) => v * 10 ** ((piso + db - picoBase) / 20))
    control.textos = ['y', 'de la gente.', 'en el mundo.', 'en el próximo vídeo.', 'y', 'y']
    for (let i = 0; i < 6; i++) await m.comprobarPalabra(escala(15))
    // las primeras pasan por Whisper; al subir la exigencia (+2 dB por cada una) se dejan de transcribir
    expect(control.llamadas.length).toBeGreaterThanOrEqual(2)
    expect(control.llamadas.length).toBeLessThan(6)
    control.textos = ['Zenpas, abre Spotify.']
    await m.comprobarPalabra(escala(35))
    expect(entregados).toEqual(['Abre Spotify.'])
  })
})

describe('esperando una orden', () => {
  it('«¿Qué?» no se envía y se sigue escuchando; la orden siguiente sí llega', async () => {
    const { m, entregados } = crear()
    escuchando(m)
    control.textos = ['¿Qué?', 'Abre Spotify']
    await m.alSegmento(vozSimulada(800, 2, 0.3), 800)
    expect(entregados).toEqual([])
    expect(m.modo).toBe('escuchando')
    await m.alSegmento(vozSimulada(1200, 3, 0.3), 1200)
    expect(entregados).toEqual(['Abre Spotify'])
    expect(m.modo).toBe('reposo')
  })

  it('un golpe sin voz no se transcribe ni cancela la escucha', async () => {
    const { m, entregados } = crear()
    escuchando(m)
    await m.alSegmento(golpes(), 3000)
    expect(control.llamadas).toEqual([])
    expect(m.modo).toBe('escuchando')
    expect(entregados).toEqual([])
  })

  it('tras dos ruidos seguidos se cancela como antes (no escucha para siempre)', async () => {
    const { m, entregados } = crear()
    escuchando(m)
    control.textos = ['¡Mira!', 'y', '¡Vamos!']
    for (let i = 0; i < 3; i++) await m.alSegmento(vozSimulada(800, i + 1, 0.3), 800)
    expect(control.llamadas).toHaveLength(3)
    expect(entregados).toEqual([])
    expect(m.modo).toBe('reposo')
  })

  it('una respuesta corta legítima («Sí.») sí se envía', async () => {
    const { m, entregados } = crear()
    escuchando(m)
    control.textos = ['Sí.']
    await m.alSegmento(vozSimulada(600, 2, 0.3), 600)
    expect(entregados).toEqual(['Sí.'])
  })
})
