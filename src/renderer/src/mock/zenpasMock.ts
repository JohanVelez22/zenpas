/**
 * Implementación falsa de ZenpasApi para ver la interfaz en un navegador normal (sin Electron).
 * Se instala solo si window.zenpas no existe. Sirve para desarrollo y para las capturas.
 *
 * Parámetros de URL útiles:
 *   ?estado=reposo|escuchando|pensando|hablando|ejecutando|error  → fija el estado del orbe
 *   ?vista=inicio|conversaciones|contactos|memoria|herramientas|ajustes&tab=cerebro|vision|voz → abre una vista
 *   ?editar=<id>|nuevo → (con vista=contactos) abre el formulario de un contacto
 *   ?editar=<id>|nueva → (con vista=rutinas) abre el editor de una rutina
 *   ?onboarding=1   → muestra el asistente de primera vez
 *   ?chat=1         → carga una conversación de ejemplo con el panel abierto
 *   ?chat=fase2     → conversación con WhatsApp, pantalla, música y navegador
 *   ?confirmar=1|moderado|whatsapp|telegram → muestra un diálogo de confirmación
 *   ?navegador=1    → el navegador de Zenpas está abierto (chip HUD)
 *   ?tts=neural     → motor de voz neural local elegido
 *   ?compacto=1     → modo compacto
 *   ?tema=jarvis|ultron|viernes|matrix|ironman|artico|solar|oceano, ?monocromo=1 → colores del orbe; ?flotante=1 → orbe flotante activado
 *   ?widget=1&escritorio=1&subtitulo=1&tamflotante=200 → orbe flotante sobre un escritorio simulado
 */
import { DEFAULT_SETTINGS, mergeSettings } from '@shared/defaults'
import { TEMAS_ORBE } from '../orbe/colores'
import type {
  BrainEvent,
  CatalogoPlugin,
  BrowserStatus,
  ChatMessage,
  Contact,
  ConfirmationRequest,
  Conversation,
  DownloadProgress,
  LocalModelCatalogEntry,
  McpServerStatus,
  MemoryItem,
  ModelInfo,
  OrbState,
  PluginInfo,
  Routine,
  Settings,
  SystemInfo,
  ToolDefinition,
  ZenpasApi
} from '@shared/types'

declare global {
  interface Window {
    __ZENPAS_MOCK__?: boolean
    /** solo en el mock: simula un error del cerebro (para capturas) */
    __forzarError?: () => void
  }
}

type Oyente<T> = (v: T) => void

function emisor<T>(): { on(cb: Oyente<T>): () => void; emit(v: T): void } {
  const set = new Set<Oyente<T>>()
  return {
    on(cb) {
      set.add(cb)
      return () => set.delete(cb)
    },
    emit(v) {
      for (const cb of set) cb(v)
    }
  }
}

const espera = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const uid = (): string => Math.random().toString(36).slice(2, 10)

export const parametros = new URLSearchParams(typeof location !== 'undefined' ? location.search : '')

const CATALOGO: LocalModelCatalogEntry[] = [
  {
    id: 'qwen3-1.7b',
    name: 'Qwen3 1.7B',
    description: 'Muy ligero y rápido. Ideal para equipos con poca memoria.',
    uri: 'hf:Qwen/Qwen3-1.7B-GGUF',
    sizeGB: 1.1,
    minRamGB: 4,
    supportsTools: true,
    habilidades: ['acciones-basicas', 'espanol', 'razona', 'rapido']
  },
  {
    id: 'llama-3.2-3b',
    name: 'Llama 3.2 3B Instruct',
    description: 'Equilibrio entre velocidad y calidad para conversación diaria.',
    uri: 'hf:bartowski/Llama-3.2-3B-Instruct-GGUF',
    sizeGB: 2.0,
    minRamGB: 6,
    recommended: true,
    supportsTools: true,
    habilidades: ['acciones-basicas', 'espanol', 'rapido']
  },
  {
    id: 'qwen3-8b',
    name: 'Qwen3 8B',
    description: 'Razona mejor y usa herramientas con soltura. Necesita más memoria.',
    uri: 'hf:Qwen/Qwen3-8B-GGUF',
    sizeGB: 5.0,
    minRamGB: 12,
    recommended: true,
    supportsTools: true,
    habilidades: ['acciones', 'espanol', 'razona']
  },
  {
    id: 'gemma-3-12b',
    name: 'Gemma 3 12B',
    description: 'Respuestas ricas y buen español. Para equipos potentes.',
    uri: 'hf:google/gemma-3-12b-it-GGUF',
    sizeGB: 7.3,
    minRamGB: 20,
    supportsTools: false,
    habilidades: ['espanol']
  }
]

const HERRAMIENTAS: ToolDefinition[] = [
  { name: 'abrir_aplicacion', description: 'Abre una aplicación instalada', parameters: { type: 'object', properties: {} }, risk: 'seguro', source: 'integrada', enabled: true },
  { name: 'buscar_web', description: 'Busca en internet y resume', parameters: { type: 'object', properties: {} }, risk: 'seguro', source: 'integrada', enabled: true },
  { name: 'volumen', description: 'Sube, baja o silencia el volumen', parameters: { type: 'object', properties: {} }, risk: 'seguro', source: 'integrada', enabled: true },
  { name: 'captura_pantalla', description: 'Toma una captura de la pantalla', parameters: { type: 'object', properties: {} }, risk: 'moderado', source: 'integrada', enabled: true },
  { name: 'escribir_archivo', description: 'Crea o modifica un archivo', parameters: { type: 'object', properties: {} }, risk: 'moderado', source: 'integrada', enabled: true },
  { name: 'ejecutar_powershell', description: 'Ejecuta un comando de PowerShell', parameters: { type: 'object', properties: {} }, risk: 'peligroso', source: 'integrada', enabled: true },
  { name: 'apagar_equipo', description: 'Apaga o reinicia el equipo', parameters: { type: 'object', properties: {} }, risk: 'peligroso', source: 'integrada', enabled: false },
  { name: 'clima_actual', description: 'Consulta el tiempo de una ciudad', parameters: { type: 'object', properties: {} }, risk: 'seguro', source: 'plugin:clima', enabled: true },
  { name: 'spotify_reproducir', description: 'Reproduce música en Spotify', parameters: { type: 'object', properties: {} }, risk: 'seguro', source: 'plugin:spotify', enabled: true },
  { name: 'enviar_whatsapp', description: 'Envía un mensaje de WhatsApp a un contacto', parameters: { type: 'object', properties: {} }, risk: 'peligroso', source: 'integrada', enabled: true },
  { name: 'enviar_telegram', description: 'Envía un mensaje de Telegram a un contacto', parameters: { type: 'object', properties: {} }, risk: 'peligroso', source: 'integrada', enabled: true },
  { name: 'guardar_contacto', description: 'Guarda o actualiza un contacto', parameters: { type: 'object', properties: {} }, risk: 'seguro', source: 'integrada', enabled: true },
  { name: 'reproducir_musica', description: 'Busca y reproduce una canción, artista o lista', parameters: { type: 'object', properties: {} }, risk: 'seguro', source: 'integrada', enabled: true },
  { name: 'ver_pantalla', description: 'Mira la pantalla y describe lo que hay', parameters: { type: 'object', properties: {} }, risk: 'seguro', source: 'integrada', enabled: true },
  { name: 'ver_camara', description: 'Toma una foto con la cámara y la describe', parameters: { type: 'object', properties: {} }, risk: 'moderado', source: 'integrada', enabled: true },
  { name: 'leer_documento', description: 'Lee PDF, Word o Excel', parameters: { type: 'object', properties: {} }, risk: 'seguro', source: 'integrada', enabled: true },
  { name: 'navegador_abrir', description: 'Abre una página en el navegador de Zenpas', parameters: { type: 'object', properties: {} }, risk: 'seguro', source: 'integrada', enabled: true },
  { name: 'leer_repositorio', description: 'Lee archivos de un repositorio', parameters: { type: 'object', properties: {} }, risk: 'moderado', source: 'mcp:github', enabled: true }
]

const PLUGINS: PluginInfo[] = [
  { id: 'clima', name: 'Clima', version: '1.2.0', description: 'Pronóstico del tiempo con Open-Meteo, sin claves.', author: 'Comunidad Zenpas', enabled: true, tools: ['clima_actual'], path: 'C:\\Users\\tú\\AppData\\Roaming\\Zenpas\\plugins\\clima' },
  { id: 'spotify', name: 'Spotify', version: '0.4.1', description: 'Controla la reproducción de Spotify en este equipo.', author: 'Comunidad Zenpas', enabled: true, tools: ['spotify_reproducir'], path: 'C:\\Users\\tú\\AppData\\Roaming\\Zenpas\\plugins\\spotify' },
  { id: 'traductor', name: 'Traductor', version: '1.0.0', description: 'Traduce frases entre idiomas con la API pública de MyMemory (sin clave, unas 5.000 palabras al día).', author: 'Equipo Zenpas', enabled: true, tools: ['traducir'], path: 'C:\\Users\\tú\\AppData\\Roaming\\Zenpas\\plugins\\traductor' },
  { id: 'festivos-colombia', name: 'Festivos de Colombia', version: '1.0.0', description: 'Días festivos de Colombia (y de otros países) con la API pública Nager.Date, sin clave.', author: 'Equipo Zenpas', enabled: true, tools: ['proximos', 'del_anio'], path: 'C:\\Users\\tú\\AppData\\Roaming\\Zenpas\\plugins\\festivos-colombia' },
  { id: 'paises', name: 'Países del mundo', version: '1.0.0', description: 'Capital, población, moneda, idiomas y región de cualquier país con REST Countries, sin clave.', author: 'Equipo Zenpas', enabled: true, tools: ['info'], path: 'C:\\Users\\tú\\AppData\\Roaming\\Zenpas\\plugins\\paises' },
  { id: 'domotica', name: 'Domótica', version: '0.1.0', description: 'Luces y enchufes de Home Assistant.', enabled: false, tools: [], path: 'C:\\Users\\tú\\AppData\\Roaming\\Zenpas\\plugins\\domotica', error: 'Falta el token de Home Assistant en config.json' }
]

const cat = (id: string, nombre: string, descripcion: string, herramientas: string[], internet = true, deSerie = false): CatalogoPlugin => ({
  id,
  nombre,
  descripcion,
  version: '1.0.0',
  autor: 'Equipo Zenpas',
  herramientas: herramientas.map((name) => ({ name, description: name, risk: 'seguro' as const })),
  riesgo: 'seguro',
  internet,
  instalado: false,
  deSerie
})
const CATALOGO_PLUGINS: CatalogoPlugin[] = [
  cat('traductor', 'Traductor', 'Traduce frases entre idiomas con la API pública de MyMemory (sin clave, unas 5.000 palabras al día).', ['traducir'], true, true),
  cat('festivos-colombia', 'Festivos de Colombia', 'Días festivos de Colombia (y de otros países) con la API pública Nager.Date, sin clave.', ['proximos', 'del_anio'], true, true),
  cat('paises', 'Países del mundo', 'Capital, población, moneda, idiomas y región de cualquier país con REST Countries, sin clave.', ['info'], true, true),
  cat('sismos', 'Sismos', 'Últimos temblores cerca de Colombia (o de una ciudad) con los datos públicos del Servicio Geológico de EE. UU. (USGS).', ['recientes']),
  cat('calidad-aire', 'Calidad del aire', 'Índice de calidad del aire, partículas PM2.5 y PM10 e índice UV de cualquier ciudad, con Open-Meteo (sin clave).', ['actual']),
  cat('libros', 'Libros', 'Busca libros por título, autor o tema en Open Library: autor, año, páginas y ediciones. Sin clave.', ['buscar']),
  cat('github-publico', 'GitHub (repos públicos)', 'Estrellas, issues abiertos, última versión y última actividad de cualquier repositorio público de GitHub. Sin token.', ['repositorio']),
  cat('hora-mundial', 'Hora en el mundo', 'Qué hora es ahora en otra ciudad o país y cuánta diferencia hay con Colombia. Funciona sin internet.', ['hora_en'], false),
  cat('frases', 'Frases para el día', 'Una frase célebre o motivadora en español, con su autor. Funciona sin internet.', ['frase'], false)
]

const RESPUESTAS = [
  'Hecho. He abierto **Spotify** y puesto tu lista *Concentración*. ¿Algo más?',
  'Ahora mismo hay **18 °C** en Madrid con cielo despejado. Mañana subirá a 22 °C.\n\n- Viento: 9 km/h\n- Humedad: 41 %\n- Lluvia: 0 %',
  'Claro. Para listar los procesos que más memoria usan puedes ejecutar:\n\n```powershell\nGet-Process | Sort-Object WS -Descending | Select-Object -First 5\n```\n\nSi quieres, lo ejecuto yo.',
  'Te lo resumo: el informe trimestral está en `Documentos/Informes`. Más detalles en [la documentación](https://zenpas.app/docs).'
]

const CONTACTOS: Contact[] = [
  { id: 'k1', name: 'Mamá', aliases: ['mamá', 'mi mamá', 'ma'], phone: '+573104567890', preferredApp: 'whatsapp' },
  { id: 'k2', name: 'Papá', aliases: ['papá', 'pa'], phone: '+573157654321', preferredApp: 'whatsapp' },
  { id: 'k3', name: 'Carlos Trabajo', aliases: ['carlos', 'mi jefe'], phone: '+573001234567', telegramUser: 'carlos_dev', preferredApp: 'telegram' },
  { id: 'k4', name: 'Valentina Ríos', aliases: ['vale'], phone: '+573205550199', telegramUser: 'valerios' },
  { id: 'k5', name: 'Andrés Medellín', aliases: ['andrés', 'el parce'], phone: '+573128889900', preferredApp: 'whatsapp' },
  { id: 'k6', name: 'Tía Gloria', aliases: ['tía gloria', 'la tía'], phone: '+573114443322' },
  { id: 'k7', name: 'Sofía Madrid', aliases: ['sofi'], phone: '+34612345678', preferredApp: 'whatsapp' }
]

const hace = (s: number): number => Date.now() - s * 1000

/** rutinas de ejemplo (las cuatro integradas + una propia) */
const RUTINAS: Routine[] = [
  {
    id: 'rutina-buenos-dias',
    name: 'Buenos días',
    description: 'Hora y fecha, el tiempo, tus recordatorios de hoy y los titulares de Colombia.',
    phrases: ['buenos días', 'buen día', 'empieza mi día'],
    steps: [
      { kind: 'herramienta', tool: 'hora_fecha', args: {} },
      { kind: 'herramienta', tool: 'clima', args: { ciudad: 'Bogotá, Colombia' } },
      { kind: 'herramienta', tool: 'listar_recordatorios', args: {} },
      { kind: 'herramienta', tool: 'titulares_noticias', args: { cantidad: 5 } },
      { kind: 'pedir', prompt: 'Empieza con «Buenos días» y mi nombre. De los recordatorios menciona solo los de hoy y lee los titulares en una línea cada uno.' }
    ],
    schedule: { time: '07:00', days: [1, 2, 3, 4, 5] },
    enabled: true,
    builtin: true,
    lastRunAt: hace(60 * 60 * 9)
  },
  {
    id: 'rutina-modo-trabajo',
    name: 'Modo trabajo',
    description: 'Abre el navegador y VS Code, pone música de concentración en YouTube y activa no molestar.',
    phrases: ['modo trabajo', 'a trabajar', 'hora de trabajar'],
    steps: [
      { kind: 'herramienta', tool: 'abrir_aplicacion', args: { nombre: 'navegador' } },
      { kind: 'herramienta', tool: 'abrir_aplicacion', args: { nombre: 'vscode' } },
      { kind: 'herramienta', tool: 'reproducir_musica', args: { consulta: 'música lofi para concentrarse', servicio: 'youtube' } },
      { kind: 'herramienta', tool: 'modo_no_molestar', args: { activar: true } },
      { kind: 'decir', text: 'Modo trabajo activado. Yo me encargo de las distracciones.' }
    ],
    enabled: true,
    builtin: true,
    lastRunAt: hace(60 * 60 * 26)
  },
  {
    id: 'rutina-buenas-noches',
    name: 'Buenas noches',
    description: 'Resume los recordatorios de mañana, baja el volumen y te sugiere programar el apagado.',
    phrases: ['buenas noches', 'me voy a dormir'],
    steps: [
      { kind: 'herramienta', tool: 'listar_recordatorios', args: {} },
      { kind: 'herramienta', tool: 'control_volumen', args: { accion: 'establecer', cantidad: 20 } },
      { kind: 'pedir', prompt: 'Resume solo los recordatorios de mañana y despídete. Sugiere, sin hacerlo, programar el apagado en 30 minutos.' }
    ],
    enabled: true,
    builtin: true
  },
  {
    id: 'rutina-modo-cine',
    name: 'Modo cine',
    description: 'Baja el brillo, deja el volumen al 60 % y pausa las notificaciones.',
    phrases: ['modo cine', 'modo película'],
    steps: [
      { kind: 'herramienta', tool: 'brillo_pantalla', args: { accion: 'establecer', cantidad: 30 } },
      { kind: 'herramienta', tool: 'control_volumen', args: { accion: 'establecer', cantidad: 60 } },
      { kind: 'herramienta', tool: 'modo_no_molestar', args: { activar: true } },
      { kind: 'decir', text: 'Modo cine listo. Que disfrutes la película.' }
    ],
    enabled: true,
    builtin: true
  },
  {
    id: 'r-gaming',
    name: 'Modo gaming',
    description: 'Steam, Discord y volumen alto.',
    phrases: ['modo gaming', 'hora de jugar'],
    steps: [
      { kind: 'herramienta', tool: 'abrir_aplicacion', args: { nombre: 'steam' } },
      { kind: 'herramienta', tool: 'abrir_aplicacion', args: { nombre: 'discord' } },
      { kind: 'esperar', seconds: 5 },
      { kind: 'herramienta', tool: 'control_volumen', args: { accion: 'establecer', cantidad: 80 } }
    ],
    schedule: { time: '20:30', days: [5, 6] },
    enabled: false
  }
]

/** Conversación de ejemplo con las herramientas de la fase 2 (?chat=fase2). */
const MENSAJES_FASE2: ChatMessage[] = [
  { id: 'f1', role: 'user', content: 'Busca vuelos de Bogotá a Cartagena para el viernes', createdAt: hace(600) },
  {
    id: 'f2',
    role: 'assistant',
    content: '',
    createdAt: hace(598),
    toolCalls: [
      { id: 'fn1', name: 'navegador_abrir', arguments: { url: 'https://www.google.com/travel/flights' } },
      { id: 'fn2', name: 'navegador_buscar', arguments: { consulta: 'Bogotá a Cartagena viernes' } }
    ]
  },
  { id: 'f3', role: 'tool', toolCallId: 'fn1', name: 'navegador_abrir', content: 'Página abierta', createdAt: hace(596) },
  { id: 'f4', role: 'tool', toolCallId: 'fn2', name: 'navegador_buscar', content: '3 resultados', createdAt: hace(593) },
  { id: 'f5', role: 'assistant', content: 'El más barato sale a las **6:10** por **$189.000**. Te dejé el navegador abierto con los resultados.', createdAt: hace(590) },
  { id: 'f6', role: 'user', content: '¿Qué ves en mi pantalla?', createdAt: hace(300) },
  { id: 'f7', role: 'assistant', content: '', createdAt: hace(299), toolCalls: [{ id: 'fv1', name: 'ver_pantalla', arguments: {} }] },
  { id: 'f8', role: 'tool', toolCallId: 'fv1', name: 'ver_pantalla', content: 'VS Code con App.tsx; error TS en la línea 42.', createdAt: hace(296) },
  {
    id: 'f9',
    role: 'assistant',
    content: 'Tienes **Visual Studio Code** abierto con `App.tsx`. Hay un error en la línea 42: falta cerrar una llave.',
    createdAt: hace(295)
  },
  { id: 'f10', role: 'user', content: 'Pon Bohemian Rhapsody', createdAt: hace(200) },
  {
    id: 'f11',
    role: 'assistant',
    content: '',
    createdAt: hace(199),
    toolCalls: [{ id: 'fm1', name: 'reproducir_musica', arguments: { consulta: 'Bohemian Rhapsody', plataforma: 'spotify' } }]
  },
  { id: 'f12', role: 'tool', toolCallId: 'fm1', name: 'reproducir_musica', content: 'Reproduciendo Bohemian Rhapsody — Queen', createdAt: hace(197) },
  { id: 'f13', role: 'assistant', content: 'Sonando **Bohemian Rhapsody**, de Queen.', createdAt: hace(196) },
  { id: 'f14', role: 'user', content: 'Envíale a mamá por WhatsApp que llego a las 8', createdAt: hace(60) },
  {
    id: 'f15',
    role: 'assistant',
    content: '',
    createdAt: hace(59),
    toolCalls: [{ id: 'fw1', name: 'enviar_whatsapp', arguments: { contacto: 'mamá', mensaje: 'Hola ma, llego a las 8.' } }]
  },
  { id: 'f16', role: 'tool', toolCallId: 'fw1', name: 'enviar_whatsapp', content: 'Mensaje enviado a Mamá (+57 310 456 7890)', createdAt: hace(55) },
  { id: 'f17', role: 'assistant', content: 'Listo, le escribí a tu mamá: «Hola ma, llego a las 8».', createdAt: hace(54) }
]

const MENSAJES_DEMO: ChatMessage[] = [
  { id: 'm1', role: 'user', content: '¿Qué tiempo hace hoy en Madrid?', createdAt: Date.now() - 300000 },
  {
    id: 'm2',
    role: 'assistant',
    content: '',
    createdAt: Date.now() - 298000,
    toolCalls: [{ id: 't1', name: 'clima_actual', arguments: { ciudad: 'Madrid' } }]
  },
  { id: 'm3', role: 'tool', toolCallId: 't1', name: 'clima_actual', content: '{"temp":18,"cielo":"despejado"}', createdAt: Date.now() - 297000 },
  { id: 'm4', role: 'assistant', content: RESPUESTAS[1], createdAt: Date.now() - 296000 },
  { id: 'm5', role: 'user', content: 'Pon algo de música para concentrarme', createdAt: Date.now() - 120000 },
  {
    id: 'm6',
    role: 'assistant',
    content: '',
    createdAt: Date.now() - 119000,
    toolCalls: [{ id: 't2', name: 'spotify_reproducir', arguments: { lista: 'Concentración', aleatorio: true } }]
  },
  { id: 'm7', role: 'tool', toolCallId: 't2', name: 'spotify_reproducir', content: 'Reproduciendo «Concentración»', createdAt: Date.now() - 118000 },
  { id: 'm8', role: 'assistant', content: RESPUESTAS[0], createdAt: Date.now() - 117000 },
  { id: 'm9', role: 'user', content: '¿Qué procesos consumen más memoria?', createdAt: Date.now() - 60000 },
  { id: 'm10', role: 'assistant', content: RESPUESTAS[2], createdAt: Date.now() - 59000 }
]

export function instalarMock(): void {
  if (typeof window === 'undefined' || window.zenpas) return
  window.__ZENPAS_MOCK__ = true

  let settings: Settings = mergeSettings({
    ...DEFAULT_SETTINGS,
    userName: 'Johan',
    onboardingDone: parametros.get('onboarding') !== '1',
    activeProviderId: 'openrouter',
    providers: DEFAULT_SETTINGS.providers.map((p) =>
      p.id === 'openrouter'
        ? { ...p, hasApiKey: true, model: 'meta-llama/llama-3.3-70b-instruct:free' }
        : p.id === 'local'
          ? { ...p, model: 'C:\\Users\\tú\\AppData\\Roaming\\Zenpas\\models\\llama-3.2-3b.gguf' }
          : p
    ),
    mcpServers: [
      { id: 'github', name: 'GitHub', url: 'https://api.githubcopilot.com/mcp/', headers: { Authorization: 'Bearer ghp_demo' }, plantilla: 'github', enabled: true },
      { id: 'notas', name: 'Notas (HTTP)', url: 'http://localhost:7300/mcp', enabled: true }
    ]
  })
  if (parametros.get('tts') === 'neural') settings.voice = { ...settings.voice, ttsEngine: 'neural-local' }
  if (parametros.get('tts') === 'elevenlabs') settings.voice = { ...settings.voice, ttsEngine: 'elevenlabs', ttsVoice: 'JBFqnCBsd6RMkjVDRZzb' }
  if (parametros.get('tts') === 'propio')
    settings.voice = { ...settings.voice, ttsEngine: 'propio', customTts: [{ id: 'k1', nombre: 'Kokoro en mi PC', baseUrl: 'http://localhost:8880/v1', modelo: 'kokoro', voz: 'ef_dora' }], customTtsId: 'k1' }
  if (parametros.get('vision') === 'ollama') settings.vision = { ...settings.vision, providerId: 'ollama', model: 'qwen2.5vl:7b' }
  const acento = parametros.get('acento')
  if (acento) settings.theme.accent = '#' + acento.replace('#', '')
  const estilo = parametros.get('estilo')
  if (estilo && ['nucleo', 'anillos', 'plasma', 'aro', 'ondas', 'galaxia', 'cristal', 'ecualizador', 'radar', 'minimo'].includes(estilo))
    settings.theme.orbStyle = estilo as typeof settings.theme.orbStyle
  // capturas del orbe: ?tema=ultron (tema predefinido), ?monocromo=1, ?flotante=1 (orbe flotante activado)
  const temaPredefinido = TEMAS_ORBE.find((t) => t.id === parametros.get('tema'))
  if (temaPredefinido) settings.theme = { ...settings.theme, accent: temaPredefinido.accent, stateColors: { ...temaPredefinido.stateColors } }
  if (parametros.get('monocromo') === '1') settings.theme = { ...settings.theme, monochrome: true }
  if (parametros.get('flotante') === '1') settings.widget = { ...settings.widget, enabled: true }
  if (parametros.get('tamflotante')) settings.widget = { ...settings.widget, size: Number(parametros.get('tamflotante')) || settings.widget.size }

  const secretos = new Set<string>(parametros.get('tts') === 'elevenlabs' ? ['elevenlabs'] : [])
  const eventos = emisor<BrainEvent>()
  const progreso = emisor<DownloadProgress>()
  const confirmaciones = emisor<ConfirmationRequest>()
  const orbe = emisor<OrbState>()
  const ptt = emisor<boolean>()

  const conversaciones = new Map<string, Conversation>()
  conversaciones.set('demo', {
    id: 'demo',
    title: 'Tiempo, música y procesos',
    createdAt: Date.now() - 300000,
    updatedAt: Date.now() - 59000,
    messages: MENSAJES_DEMO
  })
  conversaciones.set('fase2', {
    id: 'fase2',
    title: 'Vuelos, pantalla, música y WhatsApp',
    createdAt: hace(600),
    updatedAt: hace(54),
    messages: MENSAJES_FASE2
  })
  conversaciones.set('c2', { id: 'c2', title: 'Resumen del informe trimestral', createdAt: Date.now() - 86400000, updatedAt: Date.now() - 86000000, messages: [] })
  conversaciones.set('c3', { id: 'c3', title: 'Organizar la carpeta de Descargas', createdAt: Date.now() - 3 * 86400000, updatedAt: Date.now() - 3 * 86000000, messages: [] })

  let memoria: MemoryItem[] = [
    { id: 'mem1', text: 'Johan prefiere respuestas breves y en español de España.', tags: ['preferencias'], createdAt: Date.now() - 9e8, hits: 14 },
    { id: 'mem2', text: 'Su lista de Spotify para trabajar se llama «Concentración».', tags: ['música'], createdAt: Date.now() - 5e8, hits: 3 },
    { id: 'mem3', text: 'Vive en Madrid y usa el sistema métrico.', tags: ['ubicación'], createdAt: Date.now() - 2e8, hits: 8 }
  ]
  const instalados = [{ id: 'llama-3.2-3b', file: 'C:\\Users\\tú\\AppData\\Roaming\\Zenpas\\models\\llama-3.2-3b.gguf', sizeBytes: 2.0e9 }]
  const descargas = new Map<string, number>()
  if (parametros.get('descarga') !== '0') descargas.set('qwen3-8b', 0)

  let contactos = CONTACTOS.map((c) => ({ ...c, aliases: [...c.aliases] }))
  let rutinas: Routine[] = structuredClone(RUTINAS)
  const navegador: BrowserStatus = {
    open: parametros.get('navegador') === '1' || parametros.get('chat') === 'fase2',
    url: 'https://www.google.com/travel/flights?q=Bogot%C3%A1%20a%20Cartagena',
    title: 'Vuelos de Bogotá a Cartagena · viernes'
  }
  let herramientas = HERRAMIENTAS.map((h) => ({ ...h }))
  let plugins = PLUGINS.map((p) => ({ ...p }))
  let respuesta = 0
  let confirmacionEmitida = false

  async function responder(conversationId: string, texto: string): Promise<void> {
    await espera(500)
    const especial = elegirHerramienta(texto)
    if (especial) {
      const call = { id: uid(), name: especial.nombre, arguments: especial.argumentos }
      eventos.emit({ type: 'tool-start', conversationId, call })
      orbe.emit('ejecutando')
      await espera(1300)
      if (especial.nombre.startsWith('navegador_')) {
        navegador.open = true
        navegador.title = `${String(especial.argumentos.consulta ?? 'Búsqueda')} · Google`
        navegador.url = `https://www.google.com/search?q=${encodeURIComponent(String(especial.argumentos.consulta ?? ''))}`
      }
      eventos.emit({ type: 'tool-end', conversationId, callId: call.id, ok: true, result: especial.resultado })
      orbe.emit('pensando')
      await emitirTexto(conversationId, especial.respuesta)
      return
    }
    const usaHerramienta = /abre|pon|música|captura|tiempo|clima/i.test(texto)
    if (usaHerramienta) {
      const call = { id: uid(), name: /tiempo|clima/i.test(texto) ? 'clima_actual' : 'abrir_aplicacion', arguments: { consulta: texto.slice(0, 40) } }
      eventos.emit({ type: 'tool-start', conversationId, call })
      orbe.emit('ejecutando')
      await espera(1100)
      eventos.emit({ type: 'tool-end', conversationId, callId: call.id, ok: true, result: 'Listo' })
      orbe.emit('pensando')
    }
    await emitirTexto(conversationId, RESPUESTAS[respuesta++ % RESPUESTAS.length])
  }

  /** Respuestas simuladas para las herramientas nuevas según lo que pide el usuario. */
  function elegirHerramienta(texto: string): { nombre: string; argumentos: Record<string, unknown>; resultado: string; respuesta: string } | null {
    const t = texto.toLowerCase()
    const destino = /mam[áa]/.test(t) ? 'mamá' : /pap[áa]/.test(t) ? 'papá' : /carlos|jefe/.test(t) ? 'Carlos Trabajo' : 'Valentina Ríos'
    const mensaje = texto.match(/que (.+)$/i)?.[1] ?? 'Ya voy en camino.'
    if (/whatsapp|escr[íi]bele|env[íi]ale/.test(t) && !/telegram/.test(t))
      return { nombre: 'enviar_whatsapp', argumentos: { contacto: destino, mensaje }, resultado: `Mensaje enviado a ${destino}`, respuesta: `Listo, se lo envié por WhatsApp: «${mensaje}».` }
    if (/telegram/.test(t))
      return { nombre: 'enviar_telegram', argumentos: { contacto: destino, mensaje }, resultado: `Mensaje enviado a ${destino}`, respuesta: `Enviado por Telegram: «${mensaje}».` }
    if (/pantalla/.test(t))
      return {
        nombre: 'ver_pantalla',
        argumentos: {},
        resultado: 'Navegador con un correo abierto',
        respuesta: 'Veo tu **correo** abierto con un mensaje de Carlos sobre la reunión del jueves a las 10:00.'
      }
    if (/c[áa]mara|qu[ée] ves/.test(t))
      return { nombre: 'ver_camara', argumentos: {}, resultado: 'Persona frente al escritorio', respuesta: 'Te veo frente al escritorio, con una taza de café y buena luz.' }
    if (/^pon |m[úu]sica|reproduce|canci[óo]n/.test(t)) {
      const consulta = texto.replace(/^(pon(me)?|reproduce)\s+/i, '').trim() || 'música para concentrarse'
      return { nombre: 'reproducir_musica', argumentos: { consulta, plataforma: 'spotify' }, resultado: `Reproduciendo ${consulta}`, respuesta: `Sonando **${consulta}**.` }
    }
    if (/busca|navegador|vuelos|p[áa]gina/.test(t))
      return {
        nombre: 'navegador_buscar',
        argumentos: { consulta: texto.replace(/^busca\s+/i, '') },
        resultado: 'Resultados cargados',
        respuesta: 'Te dejé los resultados abiertos en el navegador. ¿Quieres que lea alguno?'
      }
    if (/guarda a /.test(t)) {
      const nombre = texto.match(/guarda a (\S+)/i)?.[1] ?? 'Contacto'
      return { nombre: 'guardar_contacto', argumentos: { nombre }, resultado: 'Guardado', respuesta: `Guardé a ${nombre} en tus contactos.` }
    }
    return null
  }

  async function emitirTexto(conversationId: string, contenido: string): Promise<void> {
    const messageId = uid()
    eventos.emit({ type: 'start', conversationId, messageId })
    const trozos = contenido.match(/.{1,4}/gs) ?? []
    for (const t of trozos) {
      await espera(28)
      eventos.emit({ type: 'token', conversationId, messageId, text: t })
    }
    const message: ChatMessage = { id: messageId, role: 'assistant', content: contenido, createdAt: Date.now() }
    conversaciones.get(conversationId)?.messages.push(message)
    eventos.emit({ type: 'end', conversationId, message })
    orbe.emit('reposo')
  }

  const info: SystemInfo = {
    platform: 'win32',
    totalRamGB: Number(parametros.get('ram') ?? 16),
    freeRamGB: 6.4,
    cpu: 'AMD Ryzen 7 7840HS',
    cores: 16,
    gpu: 'Radeon 780M',
    appVersion: '0.1.0',
    ollamaDetected: true,
    vramGB: parametros.get('vram') ? Number(parametros.get('vram')) : 6,
    disco: { unidad: 'C:', totalGB: 476.3, libreGB: 182.4 },
    lmstudioDetected: false
  }

  const api: ZenpasApi = {
    settings: {
      get: async () => structuredClone(settings),
      update: async (patch) => {
        settings = { ...settings, ...patch }
        return structuredClone(settings)
      },
      setApiKey: async (id) => {
        settings = { ...settings, providers: settings.providers.map((p) => (p.id === id ? { ...p, hasApiKey: true } : p)) }
      },
      clearApiKey: async (id) => {
        settings = { ...settings, providers: settings.providers.map((p) => (p.id === id ? { ...p, hasApiKey: false } : p)) }
      },
      setSecret: async (n, v) => {
        if (v) secretos.add(n)
        else secretos.delete(n)
      },
      hasSecret: async (n) => secretos.has(n)
    },
    brain: {
      send: async (cid, text) => {
        const id = cid ?? uid()
        if (!conversaciones.has(id))
          conversaciones.set(id, { id, title: text.slice(0, 40), createdAt: Date.now(), updatedAt: Date.now(), messages: [] })
        conversaciones.get(id)!.messages.push({ id: uid(), role: 'user', content: text, createdAt: Date.now() })
        orbe.emit('pensando')
        void responder(id, text)
        return { conversationId: id }
      },
      stop: async () => orbe.emit('reposo'),
      pullModel: async () => {
        await espera(1500)
      },
      precalentar: async () => undefined,
      listModels: async (pid): Promise<ModelInfo[]> => {
        await espera(400)
        if (pid === 'openrouter')
          return [
            { id: 'openrouter/auto', name: 'Auto (elige el mejor)' },
            { id: 'meta-llama/llama-3.3-70b-instruct:free', name: 'Llama 3.3 70B Instruct', free: true, contextLength: 131072 },
            { id: 'deepseek/deepseek-chat-v3:free', name: 'DeepSeek V3', free: true, contextLength: 163840 },
            { id: 'google/gemini-2.5-flash', name: 'Gemini 2.5 Flash', contextLength: 1048576 },
            { id: 'anthropic/claude-sonnet-5-5', name: 'Claude Sonnet 5.5', contextLength: 200000 },
            { id: 'qwen/qwen3-235b-a22b:free', name: 'Qwen3 235B A22B', free: true, contextLength: 40960 },
            { id: 'openai/gpt-4o-mini', name: 'GPT-4o mini', contextLength: 128000 },
            { id: 'google/gemma-3-27b-it:free', name: 'Gemma 3 27B', free: true, contextLength: 96000 },
            { id: 'qwen/qwen2.5-vl-72b-instruct:free', name: 'Qwen2.5 VL 72B Instruct', free: true, contextLength: 32768 },
            { id: 'meta-llama/llama-4-maverick:free', name: 'Llama 4 Maverick', free: true, contextLength: 128000 },
            { id: 'mistralai/mistral-small-3.2-24b-instruct:free', name: 'Mistral Small 3.2 24B', free: true, contextLength: 96000 }
          ]
        return [
          { id: 'qwen3.5:4b', name: 'qwen3.5:4b', sizeBytes: 3.4e9, etiquetas: ['recomendado', 'herramientas', 'vision', 'razonamiento'] },
          { id: 'qwen3-vl:4b', name: 'qwen3-vl:4b', sizeBytes: 3.3e9, etiquetas: ['herramientas', 'vision', 'razonamiento'] },
          { id: 'qwen2.5-coder:latest', name: 'qwen2.5-coder:latest', sizeBytes: 4.7e9, etiquetas: ['herramientas', 'programacion'] },
          { id: 'llama3.2:3b', name: 'llama3.2:3b', sizeBytes: 2.0e9, etiquetas: ['herramientas'] },
          { id: 'qwen2.5vl:7b', name: 'qwen2.5vl:7b', sizeBytes: 6.0e9, etiquetas: ['herramientas', 'vision'] },
          { id: 'gemma3:4b', name: 'gemma3:4b', sizeBytes: 3.3e9, etiquetas: ['sin-herramientas', 'vision'] },
          { id: 'nomic-embed-text:latest', name: 'nomic-embed-text:latest', sizeBytes: 2.7e8, etiquetas: ['embeddings'] }
        ]
      },
      testProvider: async () => {
        await espera(600)
        return { ok: true, message: 'Conexión correcta', latencyMs: 212 }
      },
      onEvent: (cb) => eventos.on(cb)
    },
    local: {
      catalog: async () => CATALOGO,
      installed: async () => instalados.slice(),
      download: async (id) => {
        descargas.set(id, 0)
        const total = (CATALOGO.find((c) => c.id === id)?.sizeGB ?? 1) * 1e9
        while (descargas.has(id)) {
          const v = Math.min(total, (descargas.get(id) ?? 0) + total * 0.04)
          descargas.set(id, v)
          progreso.emit({ id, downloadedBytes: v, totalBytes: total, done: v >= total })
          if (v >= total) {
            descargas.delete(id)
            instalados.push({ id, file: `C:\\models\\${id}.gguf`, sizeBytes: total })
            break
          }
          await espera(300)
        }
      },
      cancelDownload: async (id) => {
        descargas.delete(id)
        progreso.emit({ id, downloadedBytes: 0, totalBytes: 0, done: true, error: 'Cancelada' })
      },
      remove: async (id) => {
        const i = instalados.findIndex((x) => x.id === id)
        if (i >= 0) instalados.splice(i, 1)
      },
      onProgress: (cb) => {
        const off = progreso.on(cb)
        // descarga a medias para que la captura muestre la barra de progreso
        if (descargas.has('qwen3-8b'))
          setTimeout(() => progreso.emit({ id: 'qwen3-8b', downloadedBytes: 2.9e9, totalBytes: 5.0e9, done: false }), 50)
        return off
      }
    },
    conversations: {
      list: async () =>
        [...conversaciones.values()]
          .map(({ messages: _m, ...c }) => c)
          .sort((a, b) => b.updatedAt - a.updatedAt),
      get: async (id) => structuredClone(conversaciones.get(id) ?? null),
      remove: async (id) => {
        conversaciones.delete(id)
      }
    },
    memory: {
      list: async () => memoria.slice(),
      add: async (text, tags = []) => {
        const m = { id: uid(), text, tags, createdAt: Date.now(), hits: 0 }
        memoria = [m, ...memoria]
        return m
      },
      remove: async (id) => {
        memoria = memoria.filter((m) => m.id !== id)
      },
      clear: async () => {
        memoria = []
      }
    },
    tools: {
      list: async () => herramientas.map((h) => ({ ...h })),
      setEnabled: async (n, e) => {
        herramientas = herramientas.map((h) => (h.name === n ? { ...h, enabled: e } : h))
      },
      onConfirmClosed: () => () => undefined,
      onConfirm: (cb) => {
        const off = confirmaciones.on(cb)
        const tipoConfirmacion = parametros.get('confirmar')
        if ((tipoConfirmacion === 'whatsapp' || tipoConfirmacion === 'telegram') && !confirmacionEmitida) {
          confirmacionEmitida = true
          const wa = tipoConfirmacion === 'whatsapp'
          setTimeout(
            () =>
              confirmaciones.emit({
                id: 'conf-msg',
                tool: wa ? 'enviar_whatsapp' : 'enviar_telegram',
                risk: 'peligroso',
                summary: wa ? 'Zenpas quiere enviar un WhatsApp a Mamá.' : 'Zenpas quiere enviar un Telegram a Carlos Trabajo.',
                arguments: wa
                  ? { contacto: 'Mamá', telefono: '+57 310 456 7890', mensaje: 'Hola ma, llego a las 8. Guárdame un poquito de ajiaco, porfa.', adjunto: 'C:\\Users\\Johan\\Documents\\tiquete-bus.pdf' }
                  : { contacto: 'Carlos Trabajo', usuario: 'carlos_dev', mensaje: 'Carlos, te envío el informe en 10 minutos.' }
              }),
            300
          )
        } else if (tipoConfirmacion && !confirmacionEmitida) {
          confirmacionEmitida = true
          setTimeout(
            () =>
              confirmaciones.emit({
                id: 'conf1',
                tool: 'ejecutar_powershell',
                risk: (parametros.get('confirmar') === 'moderado' ? 'moderado' : 'peligroso'),
                summary: 'Zenpas quiere ejecutar un comando de PowerShell que borra archivos temporales.',
                arguments: { comando: 'Remove-Item $env:TEMP\\* -Recurse -Force', confirmar: true }
              }),
            300
          )
        }
        return off
      },
      respond: async () => undefined
    },
    plugins: {
      list: async () => plugins.map((p) => ({ ...p })),
      setEnabled: async (id, e) => {
        plugins = plugins.map((p) => (p.id === id ? { ...p, enabled: e } : p))
      },
      openFolder: async () => undefined,
      reload: async () => plugins.map((p) => ({ ...p })),
      catalog: async () =>
        CATALOGO_PLUGINS.map((c) => ({ ...c, instalado: plugins.some((p) => p.id === c.id) })).sort(
          (a, b) => Number(a.instalado) - Number(b.instalado) || a.nombre.localeCompare(b.nombre, 'es')
        ),
      install: async (id) => {
        const c = CATALOGO_PLUGINS.find((x) => x.id === id)
        if (!c) return { ok: false, mensaje: 'No está en el catálogo.' }
        await espera(500)
        plugins = [...plugins, { id, name: c.nombre, version: c.version, description: c.descripcion, author: c.autor, enabled: true, tools: c.herramientas.map((h) => `${id}__${h.name}`), path: `C:\\Users\\tú\\AppData\\Roaming\\Zenpas\\plugins\\${id}` }]
        return { ok: true, mensaje: `Instalado: ${c.nombre}.` }
      },
      uninstall: async (id) => {
        plugins = plugins.filter((p) => p.id !== id)
        return { ok: true, mensaje: 'Plugin quitado.' }
      },
      installFromFolder: async () => ({ ok: false, mensaje: '' })
    },
    mcp: {
      status: async (): Promise<McpServerStatus[]> => [
        { id: 'github', connected: true, tools: ['leer_repositorio', 'crear_issue'] },
        { id: 'notas', connected: false, tools: [], error: 'ECONNREFUSED 127.0.0.1:7300' }
      ],
      reconnect: async (id) => {
        await espera(500)
        return { id, connected: true, tools: ['buscar_nota'] }
      }
    },
    voice: {
      transcribeCloud: async () => 'texto de prueba',
      synthesizeCloud: async () => new ArrayBuffer(0),
      elevenVoices: async () => [
        { id: 'JBFqnCBsd6RMkjVDRZzb', nombre: 'George', descripcion: 'Cálida y narrativa', genero: 'male', acento: 'british', propia: true, predeterminada: true, muestra: 'https://storage.googleapis.com/x.mp3' },
        { id: 'EXAVITQu4vr4xnSDxMaL', nombre: 'Sarah', descripcion: 'Suave y segura', genero: 'female', acento: 'american', propia: true, predeterminada: true, muestra: 'https://storage.googleapis.com/y.mp3' }
      ],
      elevenSearch: async () => [
        { id: 'aBcDeFgHiJkLmNoPqRsT', nombre: 'Andrés · narrador colombiano', descripcion: 'Voz grave, ideal para asistente', idioma: 'es', acento: 'colombian', genero: 'male', estilo: 'calm', propia: false, propietario: 'owner1234567890', muestra: 'https://storage.googleapis.com/z.mp3' },
        { id: 'UvWxYzAbCdEfGhIjKlMn', nombre: 'Valentina', descripcion: 'Joven y cercana', idioma: 'es', acento: 'latin american', genero: 'female', estilo: 'friendly', propia: false, propietario: 'owner2234567890', muestra: 'https://storage.googleapis.com/w.mp3' }
      ],
      elevenAdd: async (_p: string, id: string) => id,
      voicePreview: async () => new ArrayBuffer(0),
      onPushToTalk: (cb) => ptt.on(cb)
    },
    contacts: {
      list: async () => contactos.map((c) => ({ ...c, aliases: [...c.aliases] })),
      save: async (c) => {
        const guardado: Contact = { ...c, id: c.id ?? uid(), aliases: [...(c.aliases ?? [])] }
        const i = contactos.findIndex((x) => x.id === guardado.id)
        if (i >= 0) contactos[i] = guardado
        else contactos = [...contactos, guardado]
        return { ...guardado }
      },
      remove: async (id) => {
        contactos = contactos.filter((c) => c.id !== id)
      }
    },
    vision: {
      // en el navegador no hay proceso principal que pida fotogramas
      onCameraRequest: () => () => undefined,
      respondCamera: async () => undefined
    },
    browser: {
      status: async () => ({ ...navegador }),
      show: async () => undefined,
      close: async () => {
        navegador.open = false
      }
    },
    routines: {
      list: async () => structuredClone(rutinas),
      save: async (r) => {
        const previa = rutinas.find((x) => x.id === r.id)
        const guardada: Routine = { ...structuredClone(r), id: r.id ?? uid(), builtin: previa?.builtin, lastRunAt: previa?.lastRunAt }
        rutinas = previa ? rutinas.map((x) => (x.id === guardada.id ? guardada : x)) : [...rutinas, guardada]
        return structuredClone(guardada)
      },
      remove: async (id) => {
        if (rutinas.find((r) => r.id === id)?.builtin) throw new Error('Las rutinas integradas no se pueden borrar; puedes desactivarlas.')
        rutinas = rutinas.filter((r) => r.id !== id)
      },
      run: async (id) => {
        const r = rutinas.find((x) => x.id === id)
        if (!r) throw new Error('Esa rutina ya no existe.')
        r.lastRunAt = Date.now()
        await espera(600)
        return api.brain.send(null, `Ejecuté la rutina «${r.name}». Resume para el usuario en voz natural y breve, en español, como JARVIS.`)
      }
    },
    widget: { activar: () => {}, mostrarPrincipal: () => {}, publicarEstado: () => {}, arrastre: () => {} },
    // BLOQUE-MOCK-LOGS (lo amplía el registro de eventos)
    // Registro de ejemplo con fallos realistas. ?registro=vacio → sin eventos; ?registro=estatico → sin eventos en vivo.
    logs: (() => {
      type Entrada = import('@shared/types').LogEntry
      const nuevos = emisor<Entrada>()
      const det = (...l: string[]): string => l.join('\n')
      const base: [number, Entrada['level'], string, string, string?][] = [
        [14, 'error', 'cerebro', 'OpenRouter respondió 401: la clave no es válida. Revísala en Ajustes › Cerebro.', det('Proveedor: OpenRouter · modelo anthropic/claude-sonnet-4', 'Conversación: c-8f2a', 'POST https://openrouter.ai/api/v1/chat/completions', 'Authorization: Bearer [oculto]', 'Respuesta: {"error":{"message":"No auth credentials found","code":401}}')],
        [22, 'aviso', 'herramientas', '«enviar_whatsapp» falló: No se encontró la ventana de WhatsApp Desktop.', det('Argumentos: {"contacto":"mamá","mensaje":"Llego en 10 minutos"}', 'Duración: 4120 ms', 'Respuesta: No se encontró la ventana de WhatsApp Desktop. ¿Está instalada e iniciada sesión?', '', 'Ventanas visibles: Spotify, Explorador de archivos, Zenpas')],
        [41, 'info', 'mensajeria', 'WhatsApp Desktop abierto; esperando a que cargue la ventana'],
        [63, 'error', 'cerebro', 'Ollama no responde en http://127.0.0.1:11434', det('TypeError: fetch failed', '    at node:internal/deps/undici/undici:13510:13', '    at async listarModelosOllama (out/main/index.js:2214:19)', '    at async Object.detectServers (out/main/index.js:2290:7)', 'Causa: Error: connect ECONNREFUSED 127.0.0.1:11434', '    at TCPConnectWrap.afterConnect [as oncomplete] (node:net:1611:16)', 'Datos: {"code":"ECONNREFUSED","errno":-4078,"syscall":"connect","address":"127.0.0.1","port":11434}')],
        [64, 'aviso', 'cerebro', 'Se cambió al proveedor de respaldo Groq porque Ollama no está disponible'],
        [95, 'debug', 'voz', 'VAD: fin de frase tras 820 ms de silencio (nivel 0.031)'],
        [96, 'info', 'voz', 'Transcripción local lista en 640 ms (whisper-small, es)'],
        [131, 'error', 'vision', 'OCR falló: el idioma «spa» no está instalado', det('Error: Failed loading language \'spa\'', '    at Tesseract.recognize (out/main/vision/ocr.js:88:15)', '    at async leerTextoPantalla (out/main/vision/index.js:142:22)', 'Datos: {"idioma":"spa","ruta":"C:\\\\Users\\\\<usuario>\\\\AppData\\\\Roaming\\\\Zenpas\\\\tessdata"}')],
        [133, 'info', 'herramientas', '«capturar_pantalla» correcta (310 ms)'],
        [178, 'aviso', 'navegador', 'La página tardó más de 15 s en cargar; se continúa con lo que hay', det('URL: https://www.elcolombiano.com/', 'Estado: domcontentloaded · 15 004 ms')],
        [240, 'debug', 'rutinas', 'Rutina «Buenos días»: paso 2/4 (clima) completado'],
        [241, 'aviso', 'rutinas', 'Rutina «Buenos días»: no se pudieron leer las noticias (tiempo de espera agotado)', det('GET https://news.google.com/rss?hl=es-419&gl=CO', 'AbortError: This operation was aborted', '    at async leerNoticias (out/main/rutinas/noticias.js:31:17)')],
        [305, 'error', 'mensajeria', 'Telegram rechazó el envío: el bot no tiene permiso para escribir a @laura_g', det('POST https://api.telegram.org/bot######:[oculto]/sendMessage', 'Respuesta: {"ok":false,"error_code":403,"description":"Forbidden: bot can\'t initiate conversation with a user"}')],
        [360, 'info', 'herramientas', 'MCP «archivos» conectado (12 herramientas)'],
        [362, 'aviso', 'herramientas', 'MCP «github» no pudo arrancar: el comando npx no está en el PATH', det('Error: spawn npx ENOENT', '    at ChildProcess._handle.onexit (node:internal/child_process:286:19)', 'Datos: {"errno":-4058,"code":"ENOENT","syscall":"spawn npx","path":"npx"}')],
        [540, 'error', 'interfaz', 'Error en la interfaz: Cannot read properties of undefined (reading \'map\')', det('TypeError: Cannot read properties of undefined (reading \'map\')', '    at ListaModelos (assets/index-D4f9k2.js:412:33)', '    at renderWithHooks (assets/index-D4f9k2.js:3891:22)', 'En assets/index-D4f9k2.js:412:33')],
        [600, 'debug', 'sistema', 'Memoria del proceso: 182 MB (heap 96 MB)'],
        [720, 'info', 'actualizaciones', 'Sin novedades: Zenpas 0.3.0 es la última versión'],
        [900, 'aviso', 'consola', 'Electron Security Warning (Insecure Content-Security-Policy)'],
        [1500, 'info', 'sistema', 'Zenpas 0.3.0 iniciado en 1,8 s (Windows 11 · 16 núcleos)']
      ]
      let lista: Entrada[] =
        parametros.get('registro') === 'vacio'
          ? []
          : base.map(([s, level, source, message, detail], i) => ({ id: `log-${i + 1}`, ts: hace(s), level, source, message, ...(detail ? { detail } : {}) }))
      // unos cuantos eventos de depuración antiguos para que «Cargar más» tenga sentido
      if (lista.length) for (let i = 0; i < 170; i++) lista.push({ id: `log-v${i}`, ts: hace(1600 + i * 37), level: i % 9 === 0 ? 'info' : 'debug', source: i % 3 ? 'voz' : 'widget', message: i % 3 ? `Nivel del micrófono ${(0.01 + (i % 7) / 100).toFixed(3)} · ruido de fondo estable` : 'Orbe flotante: posición guardada' })
      const anadir = (level: Entrada['level'], source: string, message: string, detail?: string): void => {
        const e: Entrada = { id: `log-${uid()}`, ts: Date.now(), level, source, message, ...(detail ? { detail } : {}) }
        lista = [e, ...lista].slice(0, 2000)
        nuevos.emit(e)
      }
      if (lista.length && parametros.get('registro') !== 'estatico') {
        const vivos: [Entrada['level'], string, string][] = [
          ['debug', 'voz', 'Palabra clave «Zenpas» detectada (confianza 0.91)'],
          ['info', 'herramientas', '«abrir_aplicacion» correcta (1240 ms)'],
          ['aviso', 'cerebro', 'Groq: límite de peticiones alcanzado; reintento en 2 s']
        ]
        let n = 0
        setInterval(() => {
          const [l, s, m] = vivos[n++ % vivos.length]
          anadir(l, s, m)
        }, 9000)
      }
      // mismo criterio que el proceso principal (niveles, módulo y todos los términos, sin tildes)
      const sinTildes = (t: string): string => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      const filtrar = (f: import('@shared/types').LogFilter): Entrada[] => {
        const terminos = sinTildes(f.text ?? '').split(/\s+/).filter(Boolean)
        const r = lista.filter(
          (e) =>
            (!f.levels?.length || f.levels.includes(e.level)) &&
            (!f.source || e.source === f.source) &&
            terminos.every((t) => sinTildes(`${e.source} ${e.message} ${e.detail ?? ''}`).includes(t))
        )
        return f.limit ? r.slice(0, f.limit) : r
      }
      return {
        list: async (f = {}) => filtrar(f),
        clear: async () => {
          await espera(200)
          lista = []
        },
        report: async (f = {}) => {
          const sel = filtrar({ ...f, limit: f.limit ?? 500 }).reverse()
          const fecha = (ts: number): string => new Date(ts).toISOString().replace('T', ' ').slice(0, 23)
          return [
            `Informe de Zenpas · ${fecha(Date.now()).slice(0, 19)} (vista previa)`,
            'Versión: 0.3.0',
            `Sistema: Windows 11 (compilación 22631) · x64`,
            `CPU: ${info.cpu} (${info.cores} núcleos)`,
            `RAM: ${info.totalRamGB} GB (${info.freeRamGB} GB libres)`,
            'Proveedor: OpenRouter · modelo: anthropic/claude-sonnet-4',
            `Entradas: ${sel.length}`,
            'Claves, tokens, correos, teléfonos y nombre de usuario ocultos.',
            '─'.repeat(72),
            ...sel.flatMap((e) => [`${fecha(e.ts)}  ${e.level.toUpperCase().padEnd(5)}  ${e.source.padEnd(12)}  ${e.message}`, ...(e.detail ? [e.detail.replace(/^/gm, '    ')] : [])])
          ].join('\n')
        },
        openFolder: async () => {
          await espera(100)
        },
        add: (level, source, message, detail) => anadir(level, source, message, detail),
        onEntry: (cb) => nuevos.on(cb)
      }
    })(),
    // BLOQUE-MOCK-CUENTAS (lo amplía correo y calendario)
    accounts: (() => {
      type Cuenta = Awaited<ReturnType<ZenpasApi['accounts']['list']>>[number]
      // ejemplo: una cuenta de Gmail ya conectada con correo y calendario
      let cuentas: Cuenta[] = parametros.get('cuentas') === '0' ? [] : [{ id: 'a1b2c3d4e5f6', provider: 'google', email: 'usuario@example.com', services: ['correo', 'calendario'] }]
      const esperar = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
      return {
        list: async () => structuredClone(cuentas),
        connectOAuth: async (provider) => {
          await esperar(1500)
          const c: Cuenta = { id: Math.random().toString(16).slice(2, 14), provider, email: provider === 'google' ? 'trabajo@example.com' : 'johan@outlook.com', services: ['correo', 'calendario'] }
          cuentas = [...cuentas, c]
          return c
        },
        connectImap: async (i) => {
          await esperar(900)
          if (!i.password) throw new Error('El servidor IMAP rechazó el usuario o la contraseña.')
          const c: Cuenta = { id: Math.random().toString(16).slice(2, 14), provider: 'imap', email: i.email, services: i.caldavUrl ? ['correo', 'calendario'] : ['correo'] }
          cuentas = [...cuentas, c]
          return c
        },
        remove: async (id) => {
          cuentas = cuentas.filter((c) => c.id !== id)
        }
      }
    })(),
    // BLOQUE-MOCK-REMOTO (lo amplía el control remoto)
    remote: (() => {
      // vista previa: red local y bot activos, dos celulares vinculados y un QR real (generado con qrcode)
      settings = { ...settings, remote: { lanEnabled: true, port: 47820, telegramEnabled: true, telegramAllowedUsers: ['@johan', '583920117'] } }
      secretos.add('telegram-bot')
      type RemoteStatus = Awaited<ReturnType<ZenpasApi['remote']['status']>>
      const QR_EJEMPLO = 'data:image/png;base64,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'
      const oyentes = new Set<(s: RemoteStatus) => void>()
      const hace = (min: number): number => Date.now() - min * 60_000
      let estado: RemoteStatus = {
        lan: {
          running: true,
          urls: ['https://192.168.1.34:47820/'],
          devices: [
            { id: 'cel-1', name: 'Android (SM-S918B) · Chrome', pairedAt: hace(60 * 24 * 12), lastSeen: hace(3) },
            { id: 'cel-2', name: 'iPhone · Safari', pairedAt: hace(60 * 24 * 2), lastSeen: hace(60 * 26) }
          ]
        },
        telegram: { running: true, botName: '@zenpas_casa_bot' }
      }
      const avisar = (): void => oyentes.forEach((cb) => cb(structuredClone(estado)))
      return {
        status: async () => structuredClone(estado),
        pair: async () => ({ url: 'https://192.168.1.34:47820/?p=q7Hc2LxV0aRk9mWnT4bYs8eJdU1fGz3P', qr: QR_EJEMPLO, code: '482913', expiresAt: Date.now() + 272_000 }),
        revoke: async (id: string) => {
          estado = { ...estado, lan: { ...estado.lan, devices: estado.lan.devices.filter((d) => d.id !== id) } }
          avisar()
        },
        onStatus: (cb: (s: RemoteStatus) => void) => {
          oyentes.add(cb)
          return () => oyentes.delete(cb)
        }
      }
    })(),
    updates: { status: async () => ({ state: 'sin-novedades', version: '0.3.0' }), check: async () => ({ state: 'sin-novedades', version: '0.2.0' }), install: async () => {}, onStatus: () => () => {} },
    system: {
      info: async () => ({ ...info, freeRamGB: +(5.8 + Math.random()).toFixed(1) }),
      openExternal: async (url) => {
        window.open(url, '_blank', 'noopener')
      },
      onOrbState: (cb) => orbe.on(cb),
      setOrbState: (s) => orbe.emit(s)
    },
    window: {
      minimize: () => undefined,
      toggleMaximize: () => undefined,
      hide: () => undefined,
      setCompact: () => undefined,
      capturar: async () => null
    }
  }

  window.zenpas = api
  window.__forzarError = () =>
    eventos.emit({ type: 'error', conversationId: 'demo-error', error: 'OpenRouter respondió 401: la clave no es válida. Revísala en Ajustes › Cerebro.' })
}
