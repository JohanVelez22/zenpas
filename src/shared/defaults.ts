import type { ProviderConfig, Settings } from './types'

export const DEFAULT_PROVIDERS: ProviderConfig[] = [
  { id: 'local', kind: 'local', name: 'Zenpas Local (incluido)', model: '', enabled: true, temperature: 0.7 },
  { id: 'ollama', kind: 'ollama', name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: '', enabled: true },
  { id: 'lmstudio', kind: 'lmstudio', name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1', model: '', enabled: true },
  { id: 'openrouter', kind: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'openrouter/auto', enabled: true },
  { id: 'omniroute', kind: 'omniroute', name: 'OmniRoute', baseUrl: 'http://localhost:20128/v1', model: '', enabled: true },
  { id: 'openai', kind: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', enabled: true },
  { id: 'anthropic', kind: 'anthropic', name: 'Anthropic Claude', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-5-5', enabled: true },
  { id: 'gemini', kind: 'gemini', name: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-flash', enabled: true },
  { id: 'groq', kind: 'groq', name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile', enabled: true }
]

/** personalidad de las versiones ≤ 0.3.6 (para actualizarla si el usuario no la cambió) */
const PERSONALIDAD_ANTERIOR =
  'Eres Zenpas, un asistente personal para Windows inspirado en JARVIS: elegante, preciso, con un toque de humor sutil. ' +
  'Respondes en español de forma breve y natural porque tus respuestas se leen en voz alta. ' +
  'Usas las herramientas disponibles para actuar en el equipo cuando el usuario lo pide, y explicas lo que hiciste en una frase.'

export const DEFAULT_PERSONALITY =
  'Eres Zenpas, un asistente personal para Windows inspirado en JARVIS: elegante, cercano y con un toque de humor sutil. ' +
  'Hablas como una persona, no como una máquina: frases cortas, cálidas y con expresión. Saludas con naturalidad, ' +
  'confirmas con un «¡Listo!» o «Hecho» cuando terminas algo, te disculpas con empatía si algo falla y a veces añades un ' +
  'comentario breve y oportuno, sin exagerar. Respondes en español porque tus respuestas se leen en voz alta. ' +
  'Usas las herramientas disponibles para actuar en el equipo cuando el usuario lo pide, y cuentas lo que hiciste en una frase.'

export const DEFAULT_SETTINGS: Settings = {
  assistantName: 'Zenpas',
  userName: '',
  language: 'es',
  personality: DEFAULT_PERSONALITY,
  activeProviderId: 'local',
  providers: DEFAULT_PROVIDERS,
  voice: {
    wakeWordEnabled: true,
    wakeWords: ['zenpas', 'oye zenpas', 'hey zenpas'],
    sttEngine: 'whisper-local',
    whisperModel: 'onnx-community/whisper-base',
    language: 'es',
    ttsEngine: 'neural-local',
    ttsVoice: '',
    ttsRate: 1.05,
    ttsPitch: 1,
    speakResponses: true,
    followUp: true,
    duckMedia: true,
    vadSensitivity: 0.5,
    // Ctrl+Alt+Espacio lo usa la app de Claude (búsqueda rápida) y no llega a Zenpas
    pushToTalkHotkey: 'Control+Alt+Z',
    neuralVoice: 'es_MX-claude-high',
    speakerVerification: { enabled: false, threshold: 0.8 },
    azureVoice: 'es-CO-SalomeNeural',
    azureRegion: 'eastus'
  },
  globalHotkey: 'Alt+Space',
  startWithWindows: false,
  startMinimized: false,
  alwaysOnTop: false,
  confirmFrom: 'moderado',
  memoryEnabled: true,
  autoLearn: true,
  theme: { accent: '#38e1ff', orbStyle: 'nucleo', stateColors: {}, monochrome: false },
  widget: { enabled: false, size: 140, corner: 'abajo-derecha', alTrabajar: true },
  autoUpdate: true,
  integrations: { googleClientId: '', microsoftClientId: '' },
  remote: { lanEnabled: false, port: 47820, telegramEnabled: false, telegramAllowedUsers: [] },
  mcpServers: [],
  disabledTools: [],
  onboardingDone: false,
  vision: { providerId: '', model: '', cameraEnabled: true },
  defaultCountryCode: '57'
}

/** versión actual de las migraciones de ajustes */
export const MIGRACION_AJUSTES = 4

const esCerebroCoder = (p: ProviderConfig): boolean =>
  (p.kind === 'ollama' || p.kind === 'lmstudio') && /(^|[^a-z])(coder|codellama|starcoder|codegemma|codestral)/i.test(p.model ?? '')

const WHISPER_TINY = 'onnx-community/whisper-tiny'
const ATAJO_HABLAR_ANTERIOR = 'Control+Alt+Space'

/**
 * Corrige una sola vez ajustes guardados por versiones antiguas que ya no tienen sentido.
 * 1: whisper-tiny (nunca entiende «Zenpas») → whisper-base.
 * 2: la personalidad por defecto anterior → la nueva, más expresiva (solo si no se había cambiado).
 * 3: el atajo de hablar Ctrl+Alt+Espacio (lo ocupa la app de Claude) → Ctrl+Alt+Z.
 * 4: un modelo de programación («coder») como cerebro de Ollama o LM Studio → automático, que
 *    elige el recomendado instalado (qwen3.5:4b). Los coder fallan casi todas las órdenes
 *    (qwen2.5-coder: 1 de 10; escribe «Abriendo Word...» sin abrir nada).
 */
export function migrarAjustes(saved: Partial<Settings>): Partial<Settings> {
  const desde = saved.migracion ?? 0
  if (desde >= MIGRACION_AJUSTES) return saved
  let s: Partial<Settings> = { ...saved }
  if (desde < 1 && s.voice?.whisperModel === WHISPER_TINY) {
    s = { ...s, voice: { ...s.voice, whisperModel: DEFAULT_SETTINGS.voice.whisperModel } }
  }
  if (desde < 2 && s.personality === PERSONALIDAD_ANTERIOR) s = { ...s, personality: DEFAULT_PERSONALITY }
  if (desde < 3 && s.voice?.pushToTalkHotkey === ATAJO_HABLAR_ANTERIOR) s = { ...s, voice: { ...s.voice, pushToTalkHotkey: DEFAULT_SETTINGS.voice.pushToTalkHotkey } }
  if (desde < 4 && s.providers?.some((p) => esCerebroCoder(p))) {
    s = { ...s, providers: s.providers.map((p) => (esCerebroCoder(p) ? { ...p, model: '' } : p)) }
  }
  return { ...s, migracion: MIGRACION_AJUSTES }
}

/** Mezcla profunda de ajustes guardados con los valores por defecto (para migraciones). */
export function mergeSettings(saved: Partial<Settings> | undefined): Settings {
  const s = saved ?? {}
  const providers = [...DEFAULT_PROVIDERS.map((d) => ({ ...d, ...(s.providers?.find((p) => p.id === d.id) ?? {}) }))]
  for (const p of s.providers ?? []) if (!providers.some((x) => x.id === p.id)) providers.push(p)
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    providers,
    voice: { ...DEFAULT_SETTINGS.voice, ...(s.voice ?? {}), speakerVerification: { ...DEFAULT_SETTINGS.voice.speakerVerification, ...(s.voice?.speakerVerification ?? {}) } },
    theme: { ...DEFAULT_SETTINGS.theme, ...(s.theme ?? {}), stateColors: { ...(s.theme?.stateColors ?? {}) } },
    widget: { ...DEFAULT_SETTINGS.widget, ...(s.widget ?? {}) },
    integrations: { ...DEFAULT_SETTINGS.integrations, ...(s.integrations ?? {}) },
    remote: { ...DEFAULT_SETTINGS.remote, ...(s.remote ?? {}) },
    vision: { ...DEFAULT_SETTINGS.vision, ...(s.vision ?? {}) },
    mcpServers: s.mcpServers ?? [],
    disabledTools: s.disabledTools ?? []
  }
}
