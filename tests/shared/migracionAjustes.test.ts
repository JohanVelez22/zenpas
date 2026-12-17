import { describe, expect, it } from 'vitest'
import { MIGRACION_AJUSTES, mergeSettings, migrarAjustes } from '../../src/shared/defaults'

describe('migración de ajustes', () => {
  it('cambia whisper-tiny por whisper-base una sola vez', () => {
    const s = mergeSettings(migrarAjustes({ voice: { whisperModel: 'onnx-community/whisper-tiny' } } as never))
    expect(s.voice.whisperModel).toBe('onnx-community/whisper-base')
    expect(s.migracion).toBe(MIGRACION_AJUSTES)
  })
  it('respeta whisper-tiny si el usuario lo elige después de migrar', () => {
    const s = mergeSettings(migrarAjustes({ migracion: MIGRACION_AJUSTES, voice: { whisperModel: 'onnx-community/whisper-tiny' } } as never))
    expect(s.voice.whisperModel).toBe('onnx-community/whisper-tiny')
  })
  it('no toca otros modelos', () => {
    const s = mergeSettings(migrarAjustes({ voice: { whisperModel: 'onnx-community/whisper-small' } } as never))
    expect(s.voice.whisperModel).toBe('onnx-community/whisper-small')
  })
  it('el atajo de hablar Ctrl+Alt+Espacio (lo ocupa la app de Claude) pasa a Ctrl+Alt+Z; uno propio se respeta', () => {
    expect(mergeSettings(migrarAjustes({ migracion: 2, voice: { pushToTalkHotkey: 'Control+Alt+Space' } } as never)).voice.pushToTalkHotkey).toBe('Control+Alt+Z')
    expect(mergeSettings(migrarAjustes({ migracion: 2, voice: { pushToTalkHotkey: 'F8' } } as never)).voice.pushToTalkHotkey).toBe('F8')
  })
  it('un coder como cerebro de Ollama pasa a automático (elige qwen3.5:4b); otros modelos se respetan', () => {
    const s = mergeSettings(
      migrarAjustes({
        migracion: 3,
        providers: [
          { id: 'ollama', kind: 'ollama', name: 'Ollama', model: 'qwen2.5-coder:latest', enabled: true },
          { id: 'lmstudio', kind: 'lmstudio', name: 'LM Studio', model: 'qwen3-4b-instruct-2507', enabled: true }
        ]
      } as never)
    )
    expect(s.providers.find((p) => p.id === 'ollama')?.model).toBe('')
    expect(s.providers.find((p) => p.id === 'lmstudio')?.model).toBe('qwen3-4b-instruct-2507')
  })
})
