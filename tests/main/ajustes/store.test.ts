import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { MIGRACION_AJUSTES } from '@shared/defaults'

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir() },
  safeStorage: { isEncryptionAvailable: () => false, encryptString: (s: string) => Buffer.from(s), decryptString: (b: Buffer) => b.toString() }
}))
const { createSettingsStore } = await import('../../../src/main/ajustes/store')

const carpeta = (ajustes: unknown, secretos?: unknown): string => {
  const d = mkdtempSync(join(tmpdir(), 'zenpas-ajustes-'))
  writeFileSync(join(d, 'ajustes.json'), JSON.stringify(ajustes))
  if (secretos) writeFileSync(join(d, 'secretos.json'), JSON.stringify(secretos))
  return d
}
const enDisco = (d: string) => JSON.parse(readFileSync(join(d, 'ajustes.json'), 'utf8'))

describe('almacén de ajustes: migración al arrancar', () => {
  it('ajustes antiguos (whisper-tiny, ElevenLabs sin clave) se corrigen y se guardan en disco', () => {
    const d = carpeta({ onboardingDone: true, voice: { whisperModel: 'onnx-community/whisper-tiny', ttsEngine: 'elevenlabs' } })
    const s = createSettingsStore(d).get()
    expect(s.voice.whisperModel).toBe('onnx-community/whisper-base')
    expect(s.voice.ttsEngine).toBe('neural-local')
    expect(enDisco(d).voice.whisperModel).toBe('onnx-community/whisper-base')
    expect(enDisco(d).voice.ttsEngine).toBe('neural-local')
    expect(enDisco(d).migracion).toBe(MIGRACION_AJUSTES)
    // y no se repite: un segundo arranque lo deja igual
    expect(createSettingsStore(d).get().voice.whisperModel).toBe('onnx-community/whisper-base')
  })
  it('Azure y OpenAI sin clave pasan a la voz neural local', () => {
    for (const ttsEngine of ['azure', 'openai']) {
      const d = carpeta({ migracion: 1, voice: { ttsEngine } })
      expect(createSettingsStore(d).get().voice.ttsEngine).toBe('neural-local')
    }
  })
  it('ElevenLabs CON clave se respeta', () => {
    const d = carpeta({ migracion: 1, voice: { ttsEngine: 'elevenlabs' } }, { 'secret:elevenlabs': 'b64:' + Buffer.from('k').toString('base64') })
    expect(createSettingsStore(d).get().voice.ttsEngine).toBe('elevenlabs')
  })
  it('un ajustes.json corrupto no impide arrancar', () => {
    const d = mkdtempSync(join(tmpdir(), 'zenpas-ajustes-'))
    writeFileSync(join(d, 'ajustes.json'), '{ roto')
    const s = createSettingsStore(d).get()
    expect(s.activeProviderId).toBe('local')
  })
  it('update persiste y avisa a los oyentes (cambios aplicados al momento)', () => {
    const d = carpeta({ migracion: 1 })
    const st = createSettingsStore(d)
    const vistos: string[] = []
    st.onChange((s) => vistos.push(s.theme.orbStyle))
    st.update({ theme: { ...st.get().theme, orbStyle: 'plasma' } })
    expect(vistos).toEqual(['plasma'])
    expect(enDisco(d).theme.orbStyle).toBe('plasma')
    expect(createSettingsStore(d).get().theme.orbStyle).toBe('plasma')
  })
})

describe('migración 2: personalidad más expresiva', () => {
  it('cambia la personalidad por defecto antigua y respeta una personalizada', async () => {
    const { migrarAjustes, DEFAULT_PERSONALITY } = await import('@shared/defaults')
    const antigua =
      'Eres Zenpas, un asistente personal para Windows inspirado en JARVIS: elegante, preciso, con un toque de humor sutil. ' +
      'Respondes en español de forma breve y natural porque tus respuestas se leen en voz alta. ' +
      'Usas las herramientas disponibles para actuar en el equipo cuando el usuario lo pide, y explicas lo que hiciste en una frase.'
    expect(migrarAjustes({ migracion: 1, personality: antigua }).personality).toBe(DEFAULT_PERSONALITY)
    expect(migrarAjustes({ migracion: 1, personality: 'Mi asistente' }).personality).toBe('Mi asistente')
  })
})
