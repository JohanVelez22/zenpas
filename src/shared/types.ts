/**
 * Contrato compartido entre el proceso principal (main), el preload y la interfaz (renderer).
 * Todo lo que cruza IPC está tipado aquí.
 */

/* ───────────────────────── Estado del orbe ───────────────────────── */

export type OrbState =
  | 'reposo' // esperando la palabra de activación
  | 'escuchando' // grabando la voz del usuario
  | 'pensando' // el cerebro está generando
  | 'hablando' // la voz está reproduciendo la respuesta
  | 'ejecutando' // una herramienta está corriendo
  | 'error'

/* ───────────────────────── Cerebro (IA) ───────────────────────── */

export type ProviderKind =
  | 'local' // motor llama.cpp embebido (node-llama-cpp), sin instalar nada
  | 'ollama'
  | 'lmstudio'
  | 'openrouter'
  | 'omniroute'
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'groq'
  | 'custom' // cualquier endpoint compatible con OpenAI

export interface ProviderConfig {
  id: string
  kind: ProviderKind
  name: string
  /** URL base compatible con OpenAI, p. ej. https://openrouter.ai/api/v1 */
  baseUrl?: string
  /** Modelo seleccionado (id del proveedor o ruta del .gguf si kind === 'local') */
  model: string
  /** true si hay una clave guardada (la clave nunca viaja al renderer) */
  hasApiKey?: boolean
  enabled: boolean
  temperature?: number
  maxTokens?: number
}

/** Etiquetas de un modelo local para orientar la elección (ver cerebro/etiquetasModelos.ts). */
export type EtiquetaModelo = 'recomendado' | 'herramientas' | 'sin-herramientas' | 'programacion' | 'vision' | 'razonamiento' | 'embeddings'

export interface ModelInfo {
  id: string
  name: string
  contextLength?: number
  sizeBytes?: number
  free?: boolean
  description?: string
  /** solo modelos locales (Ollama): para qué sirve y si conviene a Zenpas */
  etiquetas?: EtiquetaModelo[]
}

/** Modelo GGUF descargable para el motor local embebido */
export interface LocalModelCatalogEntry {
  id: string
  name: string
  description: string
  /** URI de Hugging Face entendida por node-llama-cpp, p. ej. hf:bartowski/... */
  uri: string
  sizeGB: number
  minRamGB: number
  recommended?: boolean
  supportsTools: boolean
  /** habilidades para Zenpas (ver shared/habilidadesModelo.ts) */
  habilidades?: import('./habilidadesModelo').HabilidadModelo[]
}

export interface DownloadProgress {
  id: string
  downloadedBytes: number
  totalBytes: number
  done: boolean
  error?: string
}

export type ChatRole = 'system' | 'user' | 'assistant' | 'tool'

export interface ToolCall {
  id: string
  name: string
  /** argumentos ya parseados */
  arguments: Record<string, unknown>
}

export interface ChatMessage {
  id: string
  role: ChatRole
  content: string
  createdAt: number
  toolCalls?: ToolCall[]
  toolCallId?: string
  /** nombre de la herramienta si role === 'tool' */
  name?: string
}

export interface Conversation {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  messages: ChatMessage[]
}

/** Eventos que el cerebro emite mientras responde (streaming) */
export type BrainEvent =
  | { type: 'start'; conversationId: string; messageId: string }
  | { type: 'token'; conversationId: string; messageId: string; text: string }
  | { type: 'tool-start'; conversationId: string; call: ToolCall }
  | { type: 'tool-end'; conversationId: string; callId: string; ok: boolean; result: string }
  | { type: 'end'; conversationId: string; message: ChatMessage }
  | { type: 'error'; conversationId: string; error: string }
  /** efecto visual especial (huevos de pascua «autodestrúyete» y «modo Iron Man») */
  | { type: 'efecto'; conversationId: string; efecto: 'autodestruccion' | 'ironman' }

/* ───────────────────────── Herramientas ───────────────────────── */

export type RiskLevel = 'seguro' | 'moderado' | 'peligroso'

export interface JsonSchema {
  type: 'object'
  properties: Record<string, unknown>
  required?: string[]
}

export interface ToolDefinition {
  name: string
  description: string
  parameters: JsonSchema
  risk: RiskLevel
  /** origen: integrada, plugin:<id> o mcp:<servidor> */
  source: string
  enabled: boolean
}

export interface ToolResult {
  ok: boolean
  /** texto que se devuelve al modelo */
  content: string
  /** datos opcionales para la interfaz (p. ej. ruta de una captura) */
  data?: unknown
}

export interface ConfirmationRequest {
  id: string
  tool: string
  risk: RiskLevel
  summary: string
  arguments: Record<string, unknown>
}

/* ───────────────────────── Memoria ───────────────────────── */

export interface MemoryItem {
  id: string
  text: string
  tags: string[]
  createdAt: number
  /** veces que se usó en un contexto */
  hits: number
}

/* ───────────────────────── Plugins y MCP ───────────────────────── */

export interface PluginInfo {
  id: string
  name: string
  version: string
  description: string
  author?: string
  enabled: boolean
  tools: string[]
  path: string
  error?: string
}

/** Plugin del catálogo de Ajustes › Plugins › Explorar */
export interface CatalogoPlugin {
  id: string
  nombre: string
  descripcion: string
  version: string
  autor?: string
  herramientas: { name: string; description: string; risk: RiskLevel }[]
  /** riesgo más alto de sus herramientas */
  riesgo: RiskLevel
  /** usa internet (http o script con fetch) */
  internet: boolean
  /** ya está en la carpeta de plugins */
  instalado: boolean
  /** viene instalado de serie con Zenpas */
  deSerie: boolean
}

export interface ResultadoInstalacion {
  ok: boolean
  mensaje: string
  plugins?: PluginInfo[]
}

export interface McpServerConfig {
  id: string
  name: string
  /** comando a ejecutar (stdio), p. ej. npx */
  command?: string
  args?: string[]
  env?: Record<string, string>
  /** o bien una URL (streamable HTTP) */
  url?: string
  /** cabeceras para la URL, p. ej. Authorization: Bearer … */
  headers?: Record<string, string>
  /** id de la plantilla de la que salió (solo informativo) */
  plantilla?: string
  enabled: boolean
}

export interface McpServerStatus {
  id: string
  connected: boolean
  tools: string[]
  error?: string
}

/* ───────────────────────── Voz y oído ───────────────────────── */

export type SttEngine = 'whisper-local' | 'openai-whisper' | 'groq-whisper'
export type TtsEngine = 'sistema' | 'neural-local' | 'openai' | 'elevenlabs' | 'azure' | 'gemini' | 'google' | 'propio'

export interface VoiceSettings {
  wakeWordEnabled: boolean
  /** palabras que activan al asistente */
  wakeWords: string[]
  sttEngine: SttEngine
  /** modelo whisper local (transformers.js), p. ej. onnx-community/whisper-base */
  whisperModel: string
  language: string
  ttsEngine: TtsEngine
  /** nombre de voz del sistema o id de voz del proveedor */
  ttsVoice: string
  ttsRate: number
  ttsPitch: number
  speakResponses: boolean
  /** en la pantalla de inicio, mostrar como subtítulo lo que dices y lo que responde (por defecto sí) */
  showSubtitles?: boolean
  /** tras responder por voz, seguir escuchando unos segundos sin repetir la palabra de activación */
  followUp?: boolean
  /** bajar la música mientras escucha una orden (por defecto sí) */
  duckMedia?: boolean
  /** si el usuario susurra, responder en voz baja */
  whisperReply?: boolean
  /** umbral de sensibilidad del detector de voz (0..1) */
  vadSensitivity: number
  pushToTalkHotkey: string
  /** voz Piper para el motor neural-local, p. ej. es_MX-claude-high */
  neuralVoice: string
  /** huella de voz: solo obedece a la voz registrada */
  speakerVerification: { enabled: boolean; threshold: number }
  /** voz neural de Azure AI Speech (motor 'azure'), p. ej. es-CO-SalomeNeural */
  azureVoice?: string
  /** región del recurso de Azure AI Speech, p. ej. eastus */
  azureRegion?: string
  /** voz de Gemini TTS (motor 'gemini'), p. ej. Charon */
  geminiVoice?: string
  /** voz Chirp 3 HD de Google Cloud (motor 'google'), p. ej. es-US-Chirp3-HD-Charon */
  googleVoice?: string
  /** motores de voz añadidos por el usuario (API compatible con OpenAI /audio/speech) */
  customTts?: MotorTtsPropio[]
  /** id del motor propio en uso (motor 'propio') */
  customTtsId?: string
}

/**
 * Motor de voz propio: cualquier servicio con la API de voz de OpenAI (POST {baseUrl}/audio/speech):
 * Kokoro-FastAPI, LocalAI, openedai-speech, Chatterbox, OpenRouter… La clave (opcional) va cifrada
 * en el secreto `tts-propio:<id>`.
 */
export interface MotorTtsPropio {
  id: string
  nombre: string
  baseUrl: string
  modelo: string
  voz: string
}

/** Voz de un catálogo en la nube (ElevenLabs) para elegirla desde Ajustes. */
export interface VozCatalogo {
  id: string
  nombre: string
  descripcion?: string
  idioma?: string
  acento?: string
  genero?: string
  estilo?: string
  /** URL de la muestra (mp3) */
  muestra?: string
  /** ya está en la cuenta del usuario (se puede usar directamente) */
  propia: boolean
  /** voz predeterminada de ElevenLabs */
  predeterminada?: boolean
  /** id público del dueño (para añadirla desde la biblioteca) */
  propietario?: string
}

/* ───────────────────────── Visión ───────────────────────── */

export interface VisionSettings {
  /** proveedor que analiza imágenes; '' = usar el proveedor activo */
  providerId: string
  /** modelo con visión; '' = el del proveedor */
  model: string
  /** permitir usar la cámara web */
  cameraEnabled: boolean
}

/* ───────────────────────── Contactos y mensajería ───────────────────────── */

export type MessagingApp = 'whatsapp' | 'telegram'

export interface Contact {
  id: string
  name: string
  /** alias para reconocerlo por voz: "mamá", "mi jefe"… */
  aliases: string[]
  /** teléfono en formato internacional sin espacios: +573001234567 */
  phone?: string
  /** usuario de Telegram sin @ */
  telegramUser?: string
  preferredApp?: MessagingApp
}

/* ───────────────────────── Navegador de Zenpas ───────────────────────── */

export interface BrowserStatus {
  open: boolean
  url: string
  title: string
}

/* ───────────────────────── Ajustes ───────────────────────── */

export interface Settings {
  assistantName: string
  userName: string
  language: string
  personality: string
  activeProviderId: string
  providers: ProviderConfig[]
  voice: VoiceSettings
  /** atajo global para mostrar/ocultar la ventana */
  globalHotkey: string
  startWithWindows: boolean
  startMinimized: boolean
  alwaysOnTop: boolean
  /** pedir confirmación para acciones de este nivel o superior */
  confirmFrom: RiskLevel
  memoryEnabled: boolean
  /** aprender datos personales evidentes de la conversación («me llamo…», «vivo en…») */
  autoLearn?: boolean
  theme: {
    accent: string
    orbStyle: 'nucleo' | 'anillos' | 'plasma' | 'aro' | 'ondas' | 'galaxia' | 'cristal' | 'ecualizador' | 'radar' | 'minimo'
    /** colores propios por estado; los que falten usan el color por defecto del estado */
    stateColors: Partial<Record<OrbState, string>>
    /** el acento colorea también los estados (modo monocromo) */
    monochrome: boolean
  }
  /** orbe flotante siempre visible en una esquina */
  widget: {
    enabled: boolean
    size: number
    corner: 'abajo-derecha' | 'abajo-izquierda' | 'arriba-derecha' | 'arriba-izquierda'
    x?: number
    y?: number
    /** al crear, editar, borrar o abrir cosas, Zenpas se recoge en el orbe flotante para que se vea lo que hace */
    alTrabajar?: boolean
  }
  /** buscar actualizaciones al iniciar */
  autoUpdate: boolean
  /** credenciales OAuth propias para correo y calendario (los secretos van cifrados aparte) */
  integrations: { googleClientId: string; microsoftClientId: string }
  /** control remoto desde el celular */
  remote: { lanEnabled: boolean; port: number; telegramEnabled: boolean; telegramAllowedUsers: string[] }
  mcpServers: McpServerConfig[]
  disabledTools: string[]
  onboardingDone: boolean
  vision: VisionSettings
  /** país por defecto para completar teléfonos sin prefijo, p. ej. 57 (Colombia) */
  defaultCountryCode: string
  /** música si no se dice dónde: 'auto' = Spotify si está instalado, si no YouTube */
  musicService?: 'auto' | 'spotify' | 'youtube' | 'youtube_music'
  /** formato de la hora en pantalla y al hablar (por defecto 12 horas) */
  timeFormat?: '12h' | '24h'
  /** versión de las migraciones de ajustes ya aplicadas */
  migracion?: number
}

export interface SystemInfo {
  platform: NodeJS.Platform | string
  totalRamGB: number
  freeRamGB: number
  cpu: string
  cores: number
  gpu?: string
  /** VRAM total de la tarjeta gráfica dedicada en GB (sin GPU dedicada o desconocida: undefined) */
  vramGB?: number
  /** disco del sistema (C: en Windows): unidad, total y libre en GB */
  disco?: { unidad: string; totalGB: number; libreGB: number }
  appVersion: string
  ollamaDetected: boolean
  lmstudioDetected: boolean
}

/* ───────────────────────── Rutinas ───────────────────────── */

export type RoutineStep =
  | { kind: 'herramienta'; tool: string; args: Record<string, unknown> }
  | { kind: 'decir'; text: string }
  /** instrucción libre para el cerebro (puede usar herramientas) */
  | { kind: 'pedir'; prompt: string }
  | { kind: 'esperar'; seconds: number }

export interface RoutineSchedule {
  /** HH:MM en hora local */
  time: string
  /** 0=domingo … 6=sábado; vacío = todos los días */
  days: number[]
}

export interface Routine {
  id: string
  name: string
  description: string
  /** frases que la activan por voz o texto: "buenos días", "modo trabajo" */
  phrases: string[]
  steps: RoutineStep[]
  schedule?: RoutineSchedule
  enabled: boolean
  builtin?: boolean
  lastRunAt?: number
}

export type UpdateStatus =
  | { state: 'inactivo' }
  | { state: 'buscando' }
  | { state: 'sin-novedades'; version: string }
  | { state: 'disponible'; version: string; notes?: string }
  | { state: 'descargando'; percent: number }
  | { state: 'lista'; version: string }
  | { state: 'error'; message: string }

/* ───────────────────────── Registro de eventos ───────────────────────── */

export type LogLevel = 'debug' | 'info' | 'aviso' | 'error'

export interface LogEntry {
  id: string
  ts: number
  level: LogLevel
  /** módulo: cerebro, voz, herramientas, mensajeria, navegador, rutinas, interfaz, sistema… */
  source: string
  message: string
  detail?: string
}

export interface LogFilter {
  levels?: LogLevel[]
  source?: string
  text?: string
  limit?: number
}

/* ───────────────────────── Correo y calendario ───────────────────────── */

export type AccountProvider = 'google' | 'microsoft' | 'imap'

export interface AccountInfo {
  id: string
  provider: AccountProvider
  email: string
  services: ('correo' | 'calendario')[]
  error?: string
}

export interface ImapAccountInput {
  email: string
  password: string
  imapHost: string
  imapPort: number
  smtpHost: string
  smtpPort: number
  /** URL CalDAV opcional para el calendario */
  caldavUrl?: string
}

/* ───────────────────────── Control remoto ───────────────────────── */

export interface RemoteDevice {
  id: string
  name: string
  pairedAt: number
  lastSeen?: number
}

export interface RemoteStatus {
  lan: { running: boolean; urls: string[]; devices: RemoteDevice[]; error?: string }
  telegram: { running: boolean; botName?: string; error?: string }
}

export interface PairingInfo {
  url: string
  /** imagen PNG del QR como data URL */
  qr: string
  code: string
  expiresAt: number
}

/* ───────────────────────── API expuesta al renderer ───────────────────────── */

export interface ZenpasApi {
  settings: {
    get(): Promise<Settings>
    update(patch: Partial<Settings>): Promise<Settings>
    setApiKey(providerId: string, key: string): Promise<void>
    clearApiKey(providerId: string): Promise<void>
    /** genera una clave externa (p. ej. ElevenLabs) cifrada bajo un nombre */
    setSecret(name: string, value: string): Promise<void>
    hasSecret(name: string): Promise<boolean>
  }
  brain: {
    send(conversationId: string | null, text: string): Promise<{ conversationId: string }>
    stop(conversationId: string): Promise<void>
    listModels(providerId: string): Promise<ModelInfo[]>
    /** descarga un modelo en Ollama; el progreso llega por local.onProgress con id «ollama:<modelo>» */
    pullModel(providerId: string, model: string): Promise<void>
    testProvider(providerId: string): Promise<{ ok: boolean; message: string; latencyMs?: number }>
    /** carga ya el modelo del cerebro activo (al oír la palabra de activación, para responder antes) */
    precalentar(): Promise<void>
    onEvent(cb: (e: BrainEvent) => void): () => void
  }
  local: {
    catalog(): Promise<LocalModelCatalogEntry[]>
    installed(): Promise<{ id: string; file: string; sizeBytes: number }[]>
    download(id: string): Promise<void>
    cancelDownload(id: string): Promise<void>
    remove(id: string): Promise<void>
    onProgress(cb: (p: DownloadProgress) => void): () => void
  }
  conversations: {
    list(): Promise<Omit<Conversation, 'messages'>[]>
    get(id: string): Promise<Conversation | null>
    remove(id: string): Promise<void>
  }
  memory: {
    list(): Promise<MemoryItem[]>
    add(text: string, tags?: string[]): Promise<MemoryItem>
    remove(id: string): Promise<void>
    clear(): Promise<void>
  }
  tools: {
    list(): Promise<ToolDefinition[]>
    setEnabled(name: string, enabled: boolean): Promise<void>
    onConfirm(cb: (req: ConfirmationRequest) => void): () => void
    /** una confirmación pendiente caducó o se canceló el turno: hay que cerrarla */
    onConfirmClosed(cb: (id: string) => void): () => void
    respond(id: string, approved: boolean, remember?: boolean): Promise<void>
  }
  plugins: {
    list(): Promise<PluginInfo[]>
    setEnabled(id: string, enabled: boolean): Promise<void>
    openFolder(): Promise<void>
    reload(): Promise<PluginInfo[]>
    catalog(): Promise<CatalogoPlugin[]>
    install(id: string): Promise<ResultadoInstalacion>
    uninstall(id: string): Promise<ResultadoInstalacion>
    installFromFolder(): Promise<ResultadoInstalacion>
  }
  mcp: {
    status(): Promise<McpServerStatus[]>
    reconnect(id: string): Promise<McpServerStatus>
  }
  voice: {
    /** transcripción en la nube (OpenAI/Groq) cuando el motor no es local */
    transcribeCloud(audio: ArrayBuffer, mime: string): Promise<string>
    /** síntesis en la nube; devuelve audio mp3 */
    synthesizeCloud(text: string): Promise<ArrayBuffer>
    /** voces de la cuenta de ElevenLabs (incluye las predeterminadas) */
    elevenVoices(): Promise<VozCatalogo[]>
    /** busca en la biblioteca pública de ElevenLabs */
    elevenSearch(op: { idioma?: string; busqueda?: string; genero?: string }): Promise<VozCatalogo[]>
    /** añade una voz de la biblioteca a la cuenta; devuelve el id para usarla */
    elevenAdd(propietario: string, id: string, nombre: string): Promise<string>
    /** muestra de audio (mp3) de una voz */
    voicePreview(url: string): Promise<ArrayBuffer>
    onPushToTalk(cb: (down: boolean) => void): () => void
  }
  contacts: {
    list(): Promise<Contact[]>
    save(c: Omit<Contact, 'id'> & { id?: string }): Promise<Contact>
    remove(id: string): Promise<void>
  }
  vision: {
    /** el main pide un fotograma de la cámara; el renderer responde con PNG */
    onCameraRequest(cb: (req: { id: string }) => void): () => void
    respondCamera(id: string, png: ArrayBuffer | null, error?: string): Promise<void>
  }
  browser: {
    status(): Promise<BrowserStatus>
    show(): Promise<void>
    close(): Promise<void>
  }
  logs: {
    list(filter?: LogFilter): Promise<LogEntry[]>
    clear(): Promise<void>
    /** informe en texto plano para copiar y compartir (sin claves) */
    report(filter?: LogFilter): Promise<string>
    openFolder(): Promise<void>
    /** la interfaz también registra sus errores */
    add(level: LogLevel, source: string, message: string, detail?: string): void
    onEntry(cb: (e: LogEntry) => void): () => void
  }
  accounts: {
    list(): Promise<AccountInfo[]>
    connectOAuth(provider: 'google' | 'microsoft'): Promise<AccountInfo>
    connectImap(input: ImapAccountInput): Promise<AccountInfo>
    remove(id: string): Promise<void>
  }
  remote: {
    status(): Promise<RemoteStatus>
    pair(): Promise<PairingInfo>
    revoke(deviceId: string): Promise<void>
    onStatus(cb: (s: RemoteStatus) => void): () => void
  }
  routines: {
    list(): Promise<Routine[]>
    save(r: Omit<Routine, 'id'> & { id?: string }): Promise<Routine>
    remove(id: string): Promise<void>
    run(id: string): Promise<{ conversationId: string }>
  }
  updates: {
    status(): Promise<UpdateStatus>
    check(): Promise<UpdateStatus>
    install(): Promise<void>
    onStatus(cb: (s: UpdateStatus) => void): () => void
  }
  system: {
    info(): Promise<SystemInfo>
    openExternal(url: string): Promise<void>
    onOrbState(cb: (s: OrbState) => void): () => void
    setOrbState(s: OrbState): void
    /** bajar (true) o devolver (false) la música mientras Zenpas escucha una orden */
    atenuarMedios?(activo: boolean): void
  }
  widget: {
    /** clic en el orbe flotante: muestra Zenpas y empieza a escuchar */
    activar(): void
    mostrarPrincipal(): void
    /** la ventana principal publica su estado (escuchando/hablando) para el widget */
    publicarEstado(s: OrbState): void
    /** arrastrar el orbe desde cualquier parte: el main mueve la ventana siguiendo el cursor */
    arrastre(fase: 'inicio' | 'mover' | 'fin'): void
  }
  window: {
    minimize(): void
    toggleMaximize(): void
    hide(): void
    setCompact(compact: boolean): void
    /** captura de la ventana (PNG) para efectos como la autodestrucción; null si no se puede */
    capturar(): Promise<ArrayBuffer | null>
  }
}

/** Nombres de canales IPC (una sola fuente de verdad) */
export const IPC = {
  settingsGet: 'settings:get',
  settingsUpdate: 'settings:update',
  settingsSetApiKey: 'settings:setApiKey',
  settingsClearApiKey: 'settings:clearApiKey',
  settingsSetSecret: 'settings:setSecret',
  settingsHasSecret: 'settings:hasSecret',
  brainSend: 'brain:send',
  brainStop: 'brain:stop',
  brainListModels: 'brain:listModels',
  brainPrecalentar: 'brain:precalentar',
  brainPullModel: 'brain:pullModel',
  brainTest: 'brain:test',
  brainEvent: 'brain:event',
  localCatalog: 'local:catalog',
  localInstalled: 'local:installed',
  localDownload: 'local:download',
  localCancel: 'local:cancel',
  localRemove: 'local:remove',
  localProgress: 'local:progress',
  convList: 'conv:list',
  convGet: 'conv:get',
  convRemove: 'conv:remove',
  memList: 'mem:list',
  memAdd: 'mem:add',
  memRemove: 'mem:remove',
  memClear: 'mem:clear',
  toolsList: 'tools:list',
  toolsSetEnabled: 'tools:setEnabled',
  toolsConfirm: 'tools:confirm',
  toolsRespond: 'tools:respond',
  toolsConfirmClosed: 'tools:confirmClosed',
  pluginsList: 'plugins:list',
  pluginsSetEnabled: 'plugins:setEnabled',
  pluginsOpenFolder: 'plugins:openFolder',
  pluginsReload: 'plugins:reload',
  pluginsCatalog: 'plugins:catalog',
  pluginsInstall: 'plugins:install',
  pluginsUninstall: 'plugins:uninstall',
  pluginsInstallFolder: 'plugins:installFolder',
  mcpStatus: 'mcp:status',
  mcpReconnect: 'mcp:reconnect',
  voiceTranscribe: 'voice:transcribe',
  voiceSynthesize: 'voice:synthesize',
  voiceElevenVoices: 'voice:elevenVoices',
  voiceElevenSearch: 'voice:elevenSearch',
  voiceElevenAdd: 'voice:elevenAdd',
  voicePreview: 'voice:preview',
  voicePushToTalk: 'voice:ptt',
  contactsList: 'contacts:list',
  contactsSave: 'contacts:save',
  contactsRemove: 'contacts:remove',
  cameraRequest: 'vision:cameraRequest',
  cameraRespond: 'vision:cameraRespond',
  browserStatus: 'browser:status',
  browserShow: 'browser:show',
  browserClose: 'browser:close',
  logsList: 'logs:list',
  logsClear: 'logs:clear',
  logsReport: 'logs:report',
  logsOpenFolder: 'logs:openFolder',
  logsAdd: 'logs:add',
  logsEntry: 'logs:entry',
  accountsList: 'accounts:list',
  accountsOAuth: 'accounts:oauth',
  accountsImap: 'accounts:imap',
  accountsRemove: 'accounts:remove',
  remoteStatus: 'remote:status',
  remotePair: 'remote:pair',
  remoteRevoke: 'remote:revoke',
  remoteEvent: 'remote:event',
  routinesList: 'routines:list',
  routinesSave: 'routines:save',
  routinesRemove: 'routines:remove',
  routinesRun: 'routines:run',
  updStatus: 'upd:status',
  updCheck: 'upd:check',
  updInstall: 'upd:install',
  updEvent: 'upd:event',
  sysInfo: 'sys:info',
  sysOpenExternal: 'sys:openExternal',
  sysAtenuar: 'sys:atenuar',
  orbState: 'orb:state',
  orbSet: 'orb:set',
  winMinimize: 'win:minimize',
  winCapturar: 'win:capturar',
  winToggleMax: 'win:toggleMax',
  winHide: 'win:hide',
  winCompact: 'win:compact',
  widgetActivar: 'widget:activar',
  widgetMostrar: 'widget:mostrar',
  widgetEstado: 'widget:estado',
  widgetArrastre: 'widget:arrastre'
} as const
