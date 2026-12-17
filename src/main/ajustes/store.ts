import { app, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Settings } from '@shared/types'
import { MIGRACION_AJUSTES, mergeSettings, migrarAjustes } from '@shared/defaults'
import type { SettingsStore } from '../contratos'

/** Escritura atómica: evita archivos corruptos si Windows se apaga a mitad de guardado. */
export function writeJsonAtomic(file: string, data: unknown): void {
  const tmp = `${file}.tmp`
  writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  renameSync(tmp, file)
}

export function readJson<T>(file: string, fallback: T): T {
  try {
    if (!existsSync(file)) return fallback
    return JSON.parse(readFileSync(file, 'utf8')) as T
  } catch {
    return fallback
  }
}

/**
 * Ajustes en %APPDATA%/Zenpas/ajustes.json y secretos cifrados con DPAPI (safeStorage)
 * en secretos.json. Las claves nunca se envían al renderer.
 */
export function createSettingsStore(dataDir = join(app.getPath('userData'))): SettingsStore {
  mkdirSync(dataDir, { recursive: true })
  const settingsFile = join(dataDir, 'ajustes.json')
  const secretsFile = join(dataDir, 'secretos.json')
  const guardados = readJson<Partial<Settings> | null>(settingsFile, null)
  let secrets = readJson<Record<string, string>>(secretsFile, {})
  let settings: Settings = mergeSettings(guardados ? migrarAjustes(guardados) : { migracion: MIGRACION_AJUSTES })
  // una voz en la nube sin clave deja a Zenpas mudo o con la voz robótica: usar la neural local
  const sinClaveTts =
    (settings.voice.ttsEngine === 'elevenlabs' && !secrets['secret:elevenlabs']) ||
    (settings.voice.ttsEngine === 'azure' && !secrets['secret:azure-speech']) ||
    (settings.voice.ttsEngine === 'openai' && !secrets['apikey:openai']) ||
    (settings.voice.ttsEngine === 'gemini' && !secrets['apikey:gemini']) ||
    (settings.voice.ttsEngine === 'google' && !secrets['secret:google-tts'] && !secrets['apikey:gemini']) ||
    (settings.voice.ttsEngine === 'propio' && !(settings.voice.customTts ?? []).some((m) => /^https?:\/\//i.test(m.baseUrl)))
  if (sinClaveTts) settings = { ...settings, voice: { ...settings.voice, ttsEngine: 'neural-local' } }
  if (guardados && (guardados.migracion !== settings.migracion || sinClaveTts)) {
    try {
      writeJsonAtomic(settingsFile, settings)
    } catch {
      /* se reintentará en el próximo guardado */
    }
  }
  const listeners = new Set<(s: Settings) => void>()

  const encrypt = (v: string): string =>
    safeStorage.isEncryptionAvailable() ? 'enc:' + safeStorage.encryptString(v).toString('base64') : 'b64:' + Buffer.from(v).toString('base64')
  const decrypt = (v: string): string | null => {
    try {
      if (v.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(v.slice(4), 'base64'))
      if (v.startsWith('b64:')) return Buffer.from(v.slice(4), 'base64').toString('utf8')
      return null
    } catch {
      return null
    }
  }

  const refreshKeyFlags = (): void => {
    settings = {
      ...settings,
      providers: settings.providers.map((p) => ({ ...p, hasApiKey: Boolean(secrets[`apikey:${p.id}`]) }))
    }
  }
  refreshKeyFlags()

  const save = (): void => {
    writeJsonAtomic(settingsFile, settings)
    for (const l of listeners) l(settings)
  }
  const saveSecrets = (): void => {
    writeJsonAtomic(secretsFile, secrets)
    refreshKeyFlags()
    save()
  }

  return {
    dataDir,
    get: () => settings,
    update(patch) {
      settings = mergeSettings({ ...settings, ...patch })
      refreshKeyFlags()
      save()
      return settings
    },
    getProvider: (id) => settings.providers.find((p) => p.id === id),
    getApiKey: (id) => (secrets[`apikey:${id}`] ? decrypt(secrets[`apikey:${id}`]) : null),
    setApiKey(id, key) {
      secrets = { ...secrets, [`apikey:${id}`]: encrypt(key.trim()) }
      saveSecrets()
    },
    clearApiKey(id) {
      const { [`apikey:${id}`]: _removed, ...rest } = secrets
      secrets = rest
      saveSecrets()
    },
    getSecret: (name) => (secrets[`secret:${name}`] ? decrypt(secrets[`secret:${name}`]) : null),
    setSecret(name, value) {
      secrets = { ...secrets, [`secret:${name}`]: encrypt(value.trim()) }
      saveSecrets()
    },
    onChange(cb) {
      listeners.add(cb)
      return () => listeners.delete(cb)
    }
  }
}
