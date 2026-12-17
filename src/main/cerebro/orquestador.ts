/**
 * Orquestador (agente): ejecuta un turno completo de conversación con bucle de herramientas,
 * streaming de tokens, fallback entre proveedores y reintento sin herramientas.
 */
import { randomUUID } from 'node:crypto'
import type { BrainEvent, ChatMessage, MemoryItem, OrbState, Settings, ToolCall, ToolDefinition, ToolResult } from '@shared/types'
import type { ConversationStore, MemoryStore, ToolRegistry } from '../contratos'
import { buildSystemPrompt, esPreguntaModelo, estimateTokens, respuestaModelo, sanitizeHistory, trimHistory } from './contexto'
import { isAbortError, ProviderError, userMessage } from './errores'
import { seleccionarHerramientas } from './seleccionHerramientas'
import { esAutodestruccion, fraseAutodestruccion, limpiarOrden, musicaNoSono, ordenRapida, pideAccion, respuestaOrden, separarGuardado } from './ordenesRapidas'
import { aprenderDe, esSoloDeclaracion } from './aprendizaje'
import { extraerLlamadasTexto, FiltroLlamadas, FiltroPensamiento, FiltroRol, limpiarEcos } from './llamadasTexto'
import type { ChatProvider, ChatResponse } from './tipos'
import { limitesEspera, type LimitesEspera, type MotivoCambio } from './alternativas'

/** pasos máximos de herramientas por turno; después se fuerza una respuesta final sin herramientas */
/** resultado de una herramienta que no se ejecutó porque el usuario no dio permiso */
export function esDenegacion(contenido: string): boolean {
  return /^El usuario no autorizó/i.test(contenido.trim())
}

export const MAX_TOOL_STEPS = 8
/** longitud máxima del resultado que se envía a la interfaz en 'tool-end' */
const UI_RESULT_CHARS = 2000

export interface AgentDeps {
  tools: ToolRegistry
  memory: MemoryStore
  conversations: ConversationStore
  getSettings(): Settings
  /** cambia ajustes desde el cerebro (p. ej. el nombre aprendido con «me llamo…») */
  updateSettings?(patch: Partial<Settings>): void
  setOrb(s: OrbState): void
  emit(e: BrainEvent): void
  /** proveedor activo según los ajustes */
  activeProvider(): ChatProvider
  /**
   * Siguiente proveedor disponible que no esté en `tried` (o null), elegido según el motivo:
   * con «lento» se prefiere la nube con clave; con «caido» o «error», lo local.
   */
  nextFallback(tried: ReadonlySet<string>, motivo?: MotivoCambio, actual?: ChatProvider): Promise<ChatProvider | null>
  /** recuerda que un modelo se colgó o tardó demasiado (los próximos turnos empiezan con otro) */
  marcarLento?(id: string): void
  /** ¿se colgó hace poco? */
  esLento?(id: string): boolean
  /** tiempos del vigilante de respuesta (por defecto, según sea local o en la nube) */
  limites?(provider: ChatProvider): LimitesEspera
  /**
   * Intenta recuperar un proveedor caído (p. ej. arrancar `ollama serve`).
   * Devuelve true si merece la pena reintentar con el mismo proveedor.
   */
  recover?(provider: ChatProvider, error: ProviderError): Promise<boolean>
  /** modelos que han rechazado herramientas (clave proveedor:modelo); compartido entre turnos */
  noToolsModels: Set<string>
  /** apps conocidas instaladas en el equipo (van al prompt para que sepa qué puede abrir) */
  appsInstaladas?(): readonly string[]
}

export interface TurnOptions {
  conversationId: string
  userText: string
  signal: AbortSignal
}

/** errores de un proveedor por los que vale la pena probar otro modelo (además de los de conexión) */
const RECUPERABLES = new Set(['auth', 'payment', 'not-found', 'config', 'unknown'])

interface Vigilante {
  signal: AbortSignal
  /** el modelo dio señales de vida (texto o razonamiento) */
  senal(): void
  /** se cortó por tardar demasiado */
  readonly vencido: boolean
  /** modelo con el que seguir (elegido al vencer) */
  readonly alternativa: ChatProvider | null
  readonly esperaMs: number
  error(): ProviderError
}

/**
 * Vigila una petición al modelo. Al vencer el plazo busca una alternativa: si la hay, corta la
 * petición; si no, deja que siga (mejor una respuesta lenta que ninguna) y vuelve a mirar más tarde.
 */
export function vigilar(
  provider: ChatProvider,
  signal: AbortSignal,
  buscar: (motivo: MotivoCambio) => Promise<ChatProvider | null>,
  limites: LimitesEspera = limitesEspera(provider.config)
): Vigilante & { parar(): void } {
  const ctrl = new AbortController()
  const alAbortar = (): void => ctrl.abort(signal.reason)
  if (signal.aborted) ctrl.abort(signal.reason)
  else signal.addEventListener('abort', alAbortar, { once: true })
  let vencido = false
  let alternativa: ChatProvider | null = null
  let hablo = false
  let esperaMs = 0
  let inicio = Date.now()
  /** cuenta las señales de vida: si llega una mientras se busca alternativa, no se corta */
  let marca = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const armar = (ms: number): void => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (ctrl.signal.aborted) return
      esperaMs = Date.now() - inicio
      const marcaAlVencer = marca
      void buscar('lento').then((alt) => {
        if (ctrl.signal.aborted || vencido) return
        // si mientras se buscaba el modelo volvió a dar señales, senal() ya rearmó el plazo
        if (marca !== marcaAlVencer) return
        if (alt || hablo) {
          vencido = true
          alternativa = alt
          ctrl.abort()
        } else {
          armar(ms) // no hay alternativa: se sigue esperando
        }
      })
    }, ms)
  }
  armar(limites.primeraRespuestaMs)
  const parar = (): void => {
    clearTimeout(timer)
    signal.removeEventListener('abort', alAbortar)
  }
  ctrl.signal.addEventListener('abort', parar, { once: true })
  return {
    signal: ctrl.signal,
    senal: () => {
      if (vencido) return
      hablo = true
      marca++
      inicio = Date.now()
      armar(limites.silencioMs)
    },
    get vencido() {
      return vencido
    },
    get alternativa() {
      return alternativa
    },
    get esperaMs() {
      return esperaMs
    },
    error: () => new ProviderError('timeout', `${provider.config.name} tardó demasiado en responder.`),
    parar
  }
}

/** veces que se puede usar la misma herramienta en un turno (con argumentos distintos) */
const MAX_MISMA_HERRAMIENTA = 3
/**
 * Consultas de un solo dato: con su resultado ya se puede responder. Caso real (Qwen3 4B): tras
 * hora_fecha() pedía otra vez hora_fecha({zona:'America/Bogota'}); tras precio_divisa, otra con
 * argumentos inventados. Solo se repiten si el usuario pide varias cosas a la vez.
 */
const CONSULTAS = new Set(['hora_fecha', 'precio_divisa', 'calcular', 'clima', 'convertir_unidades'])
/**
 * Acciones que, hechas con éxito, no se repiten en el mismo turno aunque el modelo cambie los
 * argumentos (caso real: renombró «nota.txt» y volvió a pedir renombrar «nota» → «No encontré…»).
 */
const UNA_VEZ = new Set(['renombrar_archivo', 'eliminar_archivo', 'reproducir_musica', 'mover_archivo', 'escribir_en_aplicacion', 'guardar_en_aplicacion'])
/** tras poner música, el modelo a veces «reanuda» otra app (caso real: YouTube sonando y reanudó Spotify) */
const NO_TRAS: Record<string, string> = { control_multimedia: 'reproducir_musica' }
/**
 * Acciones que, hechas con éxito, ya son la respuesta: se dice su resultado y el turno termina sin otra
 * vuelta del modelo (caso real: tras poner música volvía a llamar a control_multimedia y tardaba 24-75 s;
 * tras escribir en Word quiso abrir Word otra vez).
 */
const TERMINALES = new Set(['reproducir_musica', 'escribir_en_aplicacion', 'guardar_en_aplicacion'])
/** frase hablada a partir del resultado de una acción terminal */
export function respuestaTerminal(content: string): string {
  return content
    .replace(/\s*\(NO está sonando[^)]*\)\s*$/, '')
    .replace(/\s*\(\d+ caracteres\)/, '')
    .trim()
}
/** «[Ya abrí la calculadora.]» → «Ya abrí la calculadora.» (solo si TODO el texto va entre corchetes) */
export function quitarCorchetes(texto: string): string {
  const m = /^(\s*)\[([^[\]]+)\](\s*)$/.exec(texto)
  return m ? `${m[1]}${m[2]!.trim()}${m[3]}` : texto
}
export function pideVariasConsultas(texto: string): boolean {
  const t = texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
  return /\b(y|e|o|vs|versus|tambien|ademas|cada)\b|,|;/.test(t)
}

/** identidad de una llamada: nombre + argumentos normalizados (claves ordenadas, texto en minúsculas) */
export function claveLlamada(c: Pick<ToolCall, 'name' | 'arguments'>): string {
  const norm = (v: unknown): unknown => {
    if (typeof v === 'string') return v.trim().toLowerCase()
    if (Array.isArray(v)) return v.map(norm)
    if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, norm((v as Record<string, unknown>)[k])]))
    return v
  }
  return `${c.name}:${JSON.stringify(norm(c.arguments ?? {}))}`
}

function toolsTokenCost(tools: ToolDefinition[]): number {
  return tools.reduce((n, t) => n + estimateTokens(t.name + t.description + JSON.stringify(t.parameters ?? {})) + 10, 0)
}

async function safeExecute(deps: AgentDeps, call: ToolCall, conversationId: string, signal: AbortSignal): Promise<ToolResult> {
  try {
    // Nota: ToolContext.confirm devuelve true a propósito. La confirmación real (según el nivel de riesgo
    // y el ajuste confirmFrom) la hace el ToolRegistry internamente con la función confirm que recibe
    // en createToolSystem; el cerebro no debe pedirla dos veces.
    return await deps.tools.execute(call, { conversationId, confirm: async () => true, signal })
  } catch (e) {
    if (isAbortError(e) || signal.aborted) return { ok: false, content: 'Acción cancelada por el usuario.' }
    return { ok: false, content: `Error al ejecutar ${call.name}: ${userMessage(e)}` }
  }
}

/** Respuestas en las que el modelo dice que no puede actuar (típico de modelos pequeños o «de código»). */
const NEGATIVA =
  /\b(no (tengo|cuento con|dispongo de) (la |las |el )?(capacidad|capacidades|acceso|forma|manera|posibilidad)|no (puedo|me es posible|soy capaz de) (acceder|abrir|interactuar|navegar|buscar|realizar|hacer|ejecutar|controlar|reproducir|enviar|usar|entrar)|como (un )?(asistente|modelo) (de (texto|escritura|lenguaje|programaci[oó]n|c[oó]digo)|basado en texto)|soy (solo )?un modelo de lenguaje|i (can't|cannot|am unable to|don't have (the ability|access)))/i

/** hay al menos una frase completa (o bastante texto) para decidir si es una negativa */
const fraseCompleta = (t: string): boolean => t.length >= 200 || (t.trim().length >= 25 && /[.!?…]\s|\n/.test(t))

export function esNegativa(texto: string): boolean {
  return NEGATIVA.test(texto.normalize('NFC'))
}

/**
 * Respuestas que dicen haber hecho algo («Abriendo Word...», «Guardé el documento…», «Listo, ya está»).
 * Caso real: el respaldo qwen2.5-coder contestó eso sin llamar a ninguna herramienta y Word nunca se abrió.
 */
const AFIRMA_ACCION =
  /^\W*(?:(?:¡?listo|hecho|perfecto|claro|de acuerdo|vale|entendido)[,.!]*\s+)?(?:ya\s+)?(?:abriendo|abro|abr[ií]|abierto|guard(?:é|e|ando|ado)|escrib(?:í|o|iendo)|cre(?:é|ando|ado)|envi(?:é|ando|ado)|reproduc(?:iendo|ida)|pausad[oa]|paus(?:é|ando)|pon(?:iendo|go)|subiendo|bajando|he\s+(?:abierto|guardado|escrito|creado|enviado|puesto|pausado|subido|bajado|cerrado|borrado|movido)|lo\s+(?:he|tienes)|(?:ya\s+)?est[aá]\s+(?:abierto|guardado|hecho|listo))/i

/**
 * También en medio de la frase o en futuro: caso real (qwen3.5 4B, PC de Johan), «¡Claro! Ahora abro Word
 * y escribo eso para ti. Queda listo.» sin ninguna llamada. Solo se mira cuando se pidió una acción y no
 * hubo herramientas, así que un falso positivo cuesta un reintento, no una mentira.
 */
const AFIRMA_EN_FRASE =
  /\b(?:(?:ahora|ya|enseguida|en seguida|de una)\s+)?(?:abro|escribo|guardo|creo|env[ií]o|pongo|reproduzco|pauso|cierro|borro|elimino)\s+(?:el|la|los|las|un|una|eso|esto|word|excel|spotify|bloc|tu|tus|ese|esa|lo|la\s+)?|\bhe\s+(?:escrito|abierto|guardado|creado|puesto|enviado|borrado|cerrado)\b|\bvoy\s+a\s+(?:abrir|escribir|guardar|crear|enviar|poner|reproducir|pausar|cerrar|borrar)\b|\bqueda(?:r[aá])?\s+(?:listo|lista|guardad[oa]|abiert[oa]|hecho)\b|\b(?:ya\s+)?(?:est[aá]|qued[oó])\s+(?:listo|lista|guardad[oa]|abiert[oa]|escrit[oa])\b/i

export function afirmaAccion(texto: string): boolean {
  const t = texto.normalize('NFC').trim()
  return AFIRMA_ACCION.test(t) || AFIRMA_EN_FRASE.test(t.slice(0, 240))
}

/** se dijo que no lo hizo de verdad: nunca se da por hecho algo que no se ejecutó */
const SIN_HACER = 'No llegué a hacerlo: el modelo respondió sin usar la herramienta. ¿Lo intento de nuevo?'

/**
 * Ejecuta un turno: el mensaje del usuario ya debe estar guardado en la conversación.
 * Nunca lanza: los errores se emiten como evento 'error'.
 */
export async function runTurn(deps: AgentDeps, opts: TurnOptions): Promise<void> {
  const { conversationId, signal } = opts
  const messageId = randomUUID()
  let settings = deps.getSettings()
  deps.emit({ type: 'start', conversationId, messageId })
  deps.setOrb('pensando')

  let fullText = ''
  let stepText = ''
  /** separador pendiente entre el texto de pasos sucesivos (solo si el nuevo paso muestra algo) */
  let separar = false
  /** con modelos locales, el texto de un paso con herramientas se retiene hasta saber si es una negativa */
  let retener = false
  let textoRetenido = ''
  let negativaVista = false
  /** el usuario pidió hacer algo (no solo preguntar): «Abriendo Word...» sin herramienta no vale */
  const accionPedida = pideAccion(opts.userText)
  const emitText = (t: string): void => {
    if (!t) return
    if (retener) {
      textoRetenido += t
      // la negativa suele estar en la primera frase: en cuanto hay una frase completa que no lo es,
      // se suelta el texto y sigue en streaming (así la voz puede empezar a hablar ya)
      if (negativaVista || !fraseCompleta(textoRetenido)) return
      if (esNegativa(textoRetenido) || (accionPedida && afirmaAccion(textoRetenido))) {
        negativaVista = true
        return
      }
      retener = false
      t = textoRetenido
      textoRetenido = ''
    }
    if (separar && t.trim()) {
      separar = false
      fullText += '\n\n'
      deps.emit({ type: 'token', conversationId, messageId, text: '\n\n' })
    }
    stepText += t
    fullText += t
    deps.emit({ type: 'token', conversationId, messageId, text: t })
  }

  const finish = (content: string, storedContent: string): void => {
    const msg: ChatMessage = { id: messageId, role: 'assistant', content: storedContent, createdAt: Date.now() }
    if (storedContent) deps.conversations.append(conversationId, msg)
    deps.emit({ type: 'end', conversationId, message: { ...msg, content } })
    deps.setOrb('reposo')
  }

  try {
    let memories: MemoryItem[] = []
    // «me gusta el rock» es un dato, no una orden: ese turno va sin herramientas
    // el informe de una rutina sin pasos «pedir» solo se resume: antes, al fallar «abrir vscode»,
    // el modelo abrió el Bloc de notas por su cuenta
    const soloDeclaracion = esSoloDeclaracion(opts.userText) || (/^Ejecuté la rutina «/.test(opts.userText) && !opts.userText.includes('Instrucciones de la rutina:'))
    /** solo pregunta: tras una ronda de herramientas, responde (no encadena acciones que nadie pidió) */
    const soloPregunta = !pideAccion(opts.userText)
    if (settings.memoryEnabled) {
      // aprendizaje automático: datos personales evidentes del mensaje → memoria
      if (settings.autoLearn !== false)
        for (const dato of aprenderDe(opts.userText, deps.memory)) {
          console.info(`[zenpas] Aprendí: ${dato}`)
          // «me llamo Johan» manda sobre el nombre de los ajustes: así le llama desde ya
          const nombre = /^El usuario se llama (.+)\.$/.exec(dato)?.[1]
          if (nombre && deps.updateSettings && nombre !== settings.userName) {
            try {
              deps.updateSettings({ userName: nombre })
              settings = deps.getSettings()
            } catch (e) {
              console.warn('[zenpas] no se pudo guardar el nombre aprendido', e)
            }
          }
        }
      try {
        memories = deps.memory.relevant(opts.userText, 6)
      } catch (e) {
        console.warn('[zenpas] memoria no disponible', e)
      }
    }
    let allTools: ToolDefinition[] = []
    try {
      allTools = deps.tools.list().filter((t) => t.enabled !== false)
    } catch (e) {
      console.warn('[zenpas] herramientas no disponibles', e)
    }

    // huevo de pascua: «autodestrúyete» → animación de explosión y vuelta a la vida
    if (esAutodestruccion(opts.userText)) {
      console.info('[zenpas] secuencia de autodestrucción (efecto)')
      deps.emit({ type: 'efecto', conversationId, efecto: 'autodestruccion' })
      const texto = fraseAutodestruccion()
      emitText(texto)
      return finish(fullText, texto)
    }
    // «¿qué modelo usas?»: se responde con el dato real, sin herramientas (antes leía la pantalla primero)
    if (esPreguntaModelo(limpiarOrden(opts.userText))) {
      const texto = respuestaModelo(deps.activeProvider().config)
      emitText(texto)
      return finish(fullText, texto)
    }
    // órdenes rápidas («sube el volumen», «pausa», «¿qué hora es?»): sin esperar al modelo
    const rapida = ordenRapida(opts.userText)
    if (rapida && allTools.some((t) => t.name === rapida.herramienta)) {
      const call: ToolCall = { id: randomUUID(), name: rapida.herramienta, arguments: rapida.argumentos }
      console.info(`[zenpas] orden rápida: ${call.name} ${JSON.stringify(call.arguments)}`)
      deps.conversations.append(conversationId, { id: randomUUID(), role: 'assistant', content: '', createdAt: Date.now(), toolCalls: [call] })
      deps.setOrb('ejecutando')
      deps.emit({ type: 'tool-start', conversationId, call })
      const result = await safeExecute(deps, call, conversationId, signal)
      // el efecto llega cuando la canción ya arranca (no mientras se busca)
      if (rapida.efecto && result.ok && !musicaNoSono(String(result.content ?? '')) && !signal.aborted) deps.emit({ type: 'efecto', conversationId, efecto: rapida.efecto })
      const content = typeof result.content === 'string' ? result.content : JSON.stringify(result.content)
      deps.emit({ type: 'tool-end', conversationId, callId: call.id, ok: result.ok, result: content.slice(0, UI_RESULT_CHARS) })
      deps.conversations.append(conversationId, { id: randomUUID(), role: 'tool', content: content || 'Hecho.', createdAt: Date.now(), toolCallId: call.id, name: call.name })
      if (signal.aborted) return finish(fullText, '')
      const texto = respuestaOrden(rapida, opts.userText, { ok: result.ok, content })
      emitText(texto)
      return finish(fullText, texto)
    }

    let provider = deps.activeProvider()
    const tried = new Set<string>([provider.config.id])
    if (deps.esLento?.(provider.config.id)) {
      // se colgó hace poco: este turno empieza directamente con la alternativa
      const alt = await deps.nextFallback(tried, 'lento', provider).catch(() => null)
      if (alt) {
        console.info(`[zenpas] ${provider.config.name} se colgó hace poco; uso ${alt.config.name}`)
        tried.add(alt.config.id)
        provider = alt
      }
    }
    const recovered = new Set<string>()
    let step = 0
    let toolsUsed = false
    /** ya se reintentó una vez tras una negativa («no puedo acceder a YouTube») */
    let reintentoNegativa = false
    let recordatorio: string | null = null
    /** llamadas ya ejecutadas en este turno (nombre + argumentos) → resultado */
    const ejecutadas = new Map<string, string>()
    const vecesPorHerramienta = new Map<string, number>()
    /** el modelo repite llamadas ya hechas: el siguiente paso va sin herramientas para que responda */
    let forzarRespuesta = false
    /** ya se reintentó una vez tras una respuesta vacía */
    let reintentoVacio = false
    /** consultas (hora, divisa, cálculo…) que ya dieron resultado en este turno */
    const consultasResueltas = new Set<string>()
    const exitosas = new Set<string>()
    /** «la hora en Madrid y en Tokio», «dólar, euro»: ahí sí se repite la consulta */
    const pideVarias = pideVariasConsultas(opts.userText)
    const soltarRetenido = (): void => {
      retener = false
      const t = textoRetenido
      textoRetenido = ''
      emitText(t)
    }

    while (step <= MAX_TOOL_STEPS) {
      if (signal.aborted) return finish(fullText, stepText)
      const key = `${provider.config.id}:${provider.config.model}`
      const stored = deps.conversations.get(conversationId)?.messages ?? []
      // modelos locales: solo las herramientas que vienen al caso (el contexto es pequeño)
      const herramientasTurno = soloDeclaracion
        ? []
        : provider.maxHerramientas
          ? seleccionarHerramientas(allTools, opts.userText, { max: provider.maxHerramientas, historial: stored })
          : allTools
      const quedanPasos = step < MAX_TOOL_STEPS
      const puedeActuar = quedanPasos && !forzarRespuesta && herramientasTurno.length > 0
      // herramientas nativas (tool_calls) o, si el modelo no las admite, descritas en el prompt
      const modoTexto = puedeActuar && deps.noToolsModels.has(key)
      const tools = puedeActuar && !modoTexto ? herramientasTurno : []
      const system = buildSystemPrompt({ settings, memories, tools, herramientasTexto: modoTexto ? herramientasTurno : undefined, motor: provider.config, appsInstaladas: deps.appsInstaladas?.() })
      const budget = Math.max(800, provider.historyBudget - estimateTokens(system) - toolsTokenCost(tools))
      const history = trimHistory(sanitizeHistory(stored), budget)
      if (recordatorio) history.push({ id: randomUUID(), role: 'user', content: recordatorio, createdAt: Date.now() })
      // modelos locales con herramientas en el primer paso: se retiene el texto por si se niega
      retener = Boolean(provider.maxHerramientas) && puedeActuar && !toolsUsed
      textoRetenido = ''
      negativaVista = false

      // separador visual entre el texto de pasos sucesivos
      separar = Boolean(fullText) && !/\s$/.test(fullText)
      stepText = ''

      // el filtro retiene lo que parezca una llamada escrita como texto para que no llegue a la interfaz
      const filtro = new FiltroLlamadas(emitText)
      // y antes, el razonamiento <think>…</think> de modelos como DeepSeek-R1 o Qwen3
      // y la etiqueta de rol «assistant» que a veces se cuela al principio
      const rol = new FiltroRol((t) => filtro.push(t))
      const pensamiento = new FiltroPensamiento((t) => rol.push(t))
      let rawStep = ''
      const onToken = (t: string): void => {
        rawStep += t
        pensamiento.push(t)
      }
      const terminarFiltros = (): string => {
        pensamiento.terminar()
        rol.terminar()
        return filtro.terminar()
      }

      // Vigilante: si el modelo no da señales a tiempo (o se queda callado a mitad) y hay otro modelo
      // disponible, se corta y se sigue con ese. Si no hay alternativa, se sigue esperando.
      const vigilante = vigilar(provider, signal, (motivo) => deps.nextFallback(tried, motivo, provider).catch(() => null), deps.limites?.(provider))
      // tiempos en el Registro: dicen si tarda en cargar el modelo o en generar
      const t0 = Date.now()
      let primeraMs = -1
      const onTokenVigilado = (t: string): void => {
        if (primeraMs < 0) primeraMs = Date.now() - t0
        vigilante.senal()
        onToken(t)
      }

      let res: ChatResponse
      try {
        res = await provider.chat({ system, messages: history, tools, signal: vigilante.signal, onToken: onTokenVigilado })
        if (vigilante.vencido && !signal.aborted) throw vigilante.error()
        const totalMs = Date.now() - t0
        if (totalMs > 800) {
          const primera = primeraMs >= 0 ? `primera palabra ${(primeraMs / 1000).toFixed(1)} s, ` : ''
          console.info(
            `[zenpas] ${provider.config.name}${provider.config.model ? ` (${provider.config.model})` : ''}: ${primera}total ${(totalMs / 1000).toFixed(1)} s, ${tools.length} herramientas, ${res.toolCalls.length} llamadas`
          )
        }
      } catch (err0) {
        const err = vigilante.vencido && !signal.aborted ? vigilante.error() : err0
        emitText(terminarFiltros())
        soltarRetenido()
        if (signal.aborted || isAbortError(err)) return finish(fullText, stepText)
        const e = err instanceof ProviderError ? err : new ProviderError('unknown', userMessage(err), { cause: err })
        if (vigilante.vencido) {
          deps.marcarLento?.(provider.config.id)
          // se calló a mitad de la respuesta: se queda lo que ya dijo
          if (stepText.trim()) {
            console.warn(`[zenpas] ${provider.config.name} dejó de responder a mitad; se corta la respuesta`)
            return finish(fullText, stepText)
          }
          const next = vigilante.alternativa
          if (next && !tried.has(next.config.id)) {
            console.warn(`[zenpas] ${provider.config.name} tardó más de ${Math.round(vigilante.esperaMs / 1000)} s; sigo con ${next.config.name}`)
            tried.add(next.config.id)
            emitText(`(${provider.config.name} está tardando demasiado; sigo con ${next.config.name}.)\n\n`)
            stepText = ''
            provider = next
            continue
          }
        }
        // 1) el modelo no admite herramientas → mismo paso sin herramientas
        if (e.code === 'tools-unsupported' && tools.length) {
          deps.noToolsModels.add(key)
          continue
        }
        const nothingYet = stepText.trim() === ''
        if (e.isConnectivity && nothingYet) {
          // 2) intentar recuperar el mismo proveedor (p. ej. arrancar Ollama)
          if (deps.recover && !recovered.has(provider.config.id)) {
            recovered.add(provider.config.id)
            if (await deps.recover(provider, e).catch(() => false)) continue
          }
          // 3) pasar al siguiente proveedor disponible
          const motivo: MotivoCambio = e.code === 'network' ? 'caido' : e.code === 'timeout' ? 'lento' : 'error'
          const next = await deps.nextFallback(tried, motivo, provider).catch(() => null)
          if (next) {
            tried.add(next.config.id)
            emitText(`(${provider.config.name} no está disponible ahora mismo; respondo con ${next.config.name}.)\n\n`)
            stepText = ''
            provider = next
            continue
          }
        } else if (nothingYet && RECUPERABLES.has(e.code)) {
          // 4) el modelo falla (sin memoria de vídeo, clave caducada, sin créditos…): probar otro
          const next = await deps.nextFallback(tried, 'error', provider).catch(() => null)
          if (next) {
            console.warn(`[zenpas] ${provider.config.name} falló (${e.code}: ${e.message}); sigo con ${next.config.name}`)
            tried.add(next.config.id)
            emitText(`(${provider.config.name} ha fallado; respondo con ${next.config.name}.)\n\n`)
            stepText = ''
            provider = next
            continue
          }
        }
        throw e
      }

      // proveedores que no hacen streaming: pasamos el texto completo por el filtro de una vez
      if (res.text && !rawStep.trim()) onToken(res.text)
      const retenido = terminarFiltros()
      if (res.stopReason === 'abort' || signal.aborted) {
        emitText(retenido)
        soltarRetenido()
        return finish(fullText, stepText)
      }

      let toolCalls = res.toolCalls
      if (!toolCalls.length && retenido) {
        // ¿el modelo escribió la llamada como texto? ({"name": …}, <tool_call>…, [TOOL_CALLS]…)
        // se aceptan llamadas a cualquier herramienta existente, aunque no se ofreciera en este turno
        const ext = extraerLlamadasTexto(retenido, allTools)
        if (ext && quedanPasos && allTools.length && !forzarRespuesta && (herramientasTurno.length > 0 || !provider.maxHerramientas)) {
          toolCalls = ext.llamadas
          emitText(limpiarEcos(ext.texto))
        } else if (ext) {
          // no se pueden ejecutar más herramientas en este turno: nunca mostramos el JSON
          const resto = limpiarEcos(ext.texto).trim()
          emitText(resto || (stepText.trim() ? '' : 'No he podido completar la acción en este turno. ¿Quieres que lo intente de nuevo?'))
        } else {
          emitText(limpiarEcos(retenido))
        }
      } else if (retenido) {
        // llamadas nativas y, además, la misma llamada escrita como JSON en el texto (caso real al
        // borrar un archivo): el JSON nunca se muestra
        const ext = extraerLlamadasTexto(retenido, allTools)
        emitText(limpiarEcos(ext ? ext.texto : retenido))
      }

      const fingida = accionPedida && afirmaAccion(textoRetenido)
      if (retener && !toolCalls.length && fingida && reintentoNegativa) {
        // segundo intento y sigue sin usar herramientas: se dice la verdad en vez de «Abriendo Word...»
        console.warn(`[zenpas] el modelo volvió a responder sin herramientas («${textoRetenido.trim().slice(0, 60)}»); aviso de que no se hizo`)
        retener = false
        textoRetenido = ''
        emitText(SIN_HACER)
        return finish(fullText, fullText)
      }
      if (retener && !toolCalls.length && (esNegativa(textoRetenido) || fingida) && !reintentoNegativa) {
        // el modelo dice que no puede, pero tenía la herramienta: se descarta y se reintenta una vez
        console.warn(`[zenpas] el modelo se negó teniendo herramientas (${herramientasTurno.map((t) => t.name).join(', ')}); se reintenta`)
        reintentoNegativa = true
        retener = false
        textoRetenido = ''
        stepText = ''
        recordatorio =
          `(Recordatorio del sistema: sí puedes hacerlo. Tienes estas herramientas reales en el equipo del usuario: ` +
          `${herramientasTurno.map((t) => t.name).join(', ')}. Llama ahora a la adecuada para cumplir mi petición anterior; no respondas que no puedes.)`
        continue
      }
      soltarRetenido()
      recordatorio = null

      if (toolCalls.length && quedanPasos && allTools.length && !forzarRespuesta) {
        // Algunos modelos locales vuelven a pedir la misma herramienta una y otra vez aunque ya tengan el
        // resultado (caso real: hora_fecha 4 veces, precio_divisa 8, abrir_aplicacion repetida con su
        // confirmación). Una llamada repetida no se ejecuta de nuevo: se le recuerda el resultado y el
        // siguiente paso va sin herramientas para que responda.
        const nuevas = toolCalls.filter(
          (c) =>
            !ejecutadas.has(claveLlamada(c)) &&
            (vecesPorHerramienta.get(c.name) ?? 0) < MAX_MISMA_HERRAMIENTA &&
            !(consultasResueltas.has(c.name) && !pideVarias) &&
            !(UNA_VEZ.has(c.name) && exitosas.has(c.name) && !pideVarias) &&
            !(NO_TRAS[c.name] && exitosas.has(NO_TRAS[c.name]!))
        )
        if (!nuevas.length) {
          const previos = [
            ...new Set(
              toolCalls
                .map((c) => ejecutadas.get(claveLlamada(c)) ?? [...ejecutadas.entries()].filter(([k]) => k.startsWith(`${c.name}:`)).pop()?.[1])
                .filter((r): r is string => Boolean(r))
            )
          ]
          console.warn(`[zenpas] el modelo repitió ${toolCalls.map((c) => c.name).join(', ')}; se le pide que responda con el resultado`)
          // con un único resultado corto, se responde con él directamente: los modelos pequeños leían en voz
          // alta el «(Recordatorio del sistema: …)»
          if (previos.length === 1 && previos[0]!.length <= 240 && !stepText.trim() && toolCalls.every((c) => UNA_VEZ.has(c.name) || TERMINALES.has(c.name) || c.name === 'abrir_aplicacion')) {
            const texto = respuestaTerminal(previos[0]!)
            emitText(texto)
            soltarRetenido()
            return finish(fullText, texto)
          }
          forzarRespuesta = true
          stepText = ''
          recordatorio =
            '(Recordatorio del sistema: esa acción ya se hizo' +
            (previos.length ? ` y su resultado fue: ${previos.join(' | ').slice(0, 1200)}` : '') +
            '. No la repitas ni llames a más herramientas: responde ahora al usuario en una o dos frases con ese resultado.)'
          step++
          continue
        }
        toolCalls = nuevas
        // con una acción terminal en el paso, lo demás sobra (caso real: dictado + crear_nota que nadie pidió)
        if (!pideVarias && toolCalls.some((c) => TERMINALES.has(c.name)) && toolCalls.some((c) => !TERMINALES.has(c.name))) {
          console.warn(`[zenpas] se omiten ${toolCalls.filter((c) => !TERMINALES.has(c.name)).map((c) => c.name).join(', ')}: van con una acción que ya es la respuesta`)
          toolCalls = toolCalls.filter((c) => TERMINALES.has(c.name))
        }
        // guardar el dictado solo si lo pidió (caso real: «escribe en el bloc de notas: idea…» se guardó sola
        // como «idea proyecto.txt» y luego «guárdalo como ideas» ya no encontraba la pestaña)
        if (!/\b(?:guard|salv|archiv)/i.test(limpiarOrden(opts.userText)))
          toolCalls = toolCalls.map((c) =>
            c.name === 'escribir_en_aplicacion' && c.arguments && ('guardar_como' in c.arguments || 'carpeta' in c.arguments)
              ? { ...c, arguments: Object.fromEntries(Object.entries(c.arguments).filter(([k]) => k !== 'guardar_como' && k !== 'carpeta')) }
              : c
          )
        // «escribe en el bloc de notas: idea para el proyecto» → se escribe tal cual lo dictó (el modelo lo
        // convertía en un texto de 500 caracteres)
        // (sin la cola «, y guárdalo como X en Y», que va a guardar_como/carpeta)
        const dictadoBruto = /\b(?:escrib\w*|anot\w*|apunt\w*)\b[^:\n]{0,60}:\s*([\s\S]{1,2000})$/i.exec(opts.userText.trim())?.[1]?.trim()
        const sep = dictadoBruto ? separarGuardado(dictadoBruto) : null
        const dictado = sep?.texto
        if (sep && dictado && !/\b(?:redact|carta|lista de|resum|mejor|ampl)/i.test(limpiarOrden(opts.userText)))
          toolCalls = toolCalls.map((c) =>
            c.name === 'escribir_en_aplicacion'
              ? {
                  ...c,
                  arguments: {
                    ...c.arguments,
                    texto: dictado.charAt(0).toUpperCase() + dictado.slice(1),
                    ...(sep.guardar_como ? { guardar_como: sep.guardar_como } : {}),
                    ...(sep.carpeta ? { carpeta: sep.carpeta } : {})
                  }
                }
              : c
          )
        toolsUsed = true
        if (soloPregunta && !pideVarias) forzarRespuesta = true
        const assistantMsg: ChatMessage = {
          id: randomUUID(),
          role: 'assistant',
          content: stepText.trim(),
          createdAt: Date.now(),
          toolCalls
        }
        deps.conversations.append(conversationId, assistantMsg)
        deps.setOrb('ejecutando')
        let ejecutadasPaso = 0
        let denegadasPaso = 0
        for (const call of toolCalls) {
          if (signal.aborted) break
          if ((UNA_VEZ.has(call.name) && exitosas.has(call.name) && !pideVarias) || (NO_TRAS[call.name] && exitosas.has(NO_TRAS[call.name]!))) {
            // mismo paso: p. ej. reproducir_musica + control_multimedia juntos → la segunda no se ejecuta
            console.warn(`[zenpas] se omite ${call.name}: ya se hizo lo pedido en este turno`)
            deps.conversations.append(conversationId, { id: randomUUID(), role: 'tool', content: 'No hizo falta: lo pedido ya está hecho.', createdAt: Date.now(), toolCallId: call.id, name: call.name })
            continue
          }
          deps.emit({ type: 'tool-start', conversationId, call })
          const result = await safeExecute(deps, call, conversationId, signal)
          const content = typeof result.content === 'string' ? result.content : JSON.stringify(result.content)
          ejecutadasPaso++
          if (!result.ok && esDenegacion(content)) denegadasPaso++
          else ejecutadas.set(claveLlamada(call), content.slice(0, 600))
          if (result.ok && CONSULTAS.has(call.name)) consultasResueltas.add(call.name)
          if (result.ok) exitosas.add(call.name)
          vecesPorHerramienta.set(call.name, (vecesPorHerramienta.get(call.name) ?? 0) + 1)
          deps.emit({ type: 'tool-end', conversationId, callId: call.id, ok: result.ok, result: content.length > UI_RESULT_CHARS ? content.slice(0, UI_RESULT_CHARS) + '…' : content })
          deps.conversations.append(conversationId, {
            id: randomUUID(),
            role: 'tool',
            content: result.ok ? content || 'Hecho.' : content || 'La herramienta falló sin dar detalles.',
            createdAt: Date.now(),
            toolCallId: call.id,
            name: call.name
          })
        }
        if (signal.aborted) return finish(fullText, '')
        // acción terminal hecha: su resultado es la respuesta
        if (!pideVarias && ejecutadasPaso > 0 && toolCalls.every((c) => TERMINALES.has(c.name) && exitosas.has(c.name))) {
          const ultimo = [...ejecutadas.entries()].filter(([k]) => toolCalls.some((c) => k.startsWith(`${c.name}:`))).pop()?.[1] ?? ''
          const texto = respuestaTerminal(ultimo) || 'Hecho.'
          emitText(texto)
          soltarRetenido()
          return finish(fullText, texto)
        }
        // no diste permiso (o caducó): se responde con una frase fija. Los modelos locales leían en voz
        // alta la nota interna («El usuario no autorizó esta acción esta vez. No la repitas…»)
        if (ejecutadasPaso > 0 && denegadasPaso === ejecutadasPaso) {
          const texto = 'De acuerdo, no lo hago.'
          emitText(texto)
          soltarRetenido()
          return finish(fullText, texto)
        }
        deps.setOrb('pensando')
        step++
        continue
      }

      // respuesta final
      let finalText = stepText
      // los modelos pequeños imitan las marcas del historial («[Usé …]») y responden «[Ya abrí la calculadora.]»
      const sinCorchetes = quitarCorchetes(finalText)
      if (sinCorchetes !== finalText && fullText.endsWith(finalText)) {
        fullText = fullText.slice(0, fullText.length - finalText.length) + sinCorchetes
        finalText = sinCorchetes
      }
      // respuesta vacía sin haber hecho nada (caso real: «abre la calculadora» tras una confirmación
      // caducada): se reintenta una vez recordándole que el usuario lo pide de nuevo
      if (!finalText.trim() && !toolsUsed && !reintentoVacio && quedanPasos) {
        reintentoVacio = true
        console.warn('[zenpas] el modelo no respondió nada; se reintenta una vez')
        recordatorio =
          '(Recordatorio del sistema: no respondiste nada. Atiende ahora mi último mensaje: si pide una acción, ' +
          'llama a la herramienta adecuada aunque antes se haya denegado, porque la pido de nuevo; si no, responde en una o dos frases.)'
        step++
        continue
      }
      if (!finalText.trim() && !toolsUsed) {
        finalText = 'No he obtenido respuesta del modelo. ¿Puedes repetirlo?'
        emitText(finalText)
      } else if (!finalText.trim() && toolsUsed) {
        // sin texto tras usar herramientas: mejor el último resultado que un «Hecho.» vacío
        const ultimo = [...ejecutadas.values()].pop()?.trim()
        finalText = ultimo && ultimo.length <= 300 ? ultimo : 'Hecho.'
        emitText(finalText)
      }
      if (res.stopReason === 'length') {
        const note = ' (respuesta cortada por el límite de longitud)'
        emitText(note)
        finalText += note
      }
      return finish(fullText, finalText)
    }
    // no debería alcanzarse: el último paso va sin herramientas
    return finish(fullText, stepText)
  } catch (err) {
    if (signal.aborted || isAbortError(err)) return finish(fullText, stepText)
    const message = userMessage(err)
    if (stepText.trim()) {
      deps.conversations.append(conversationId, { id: messageId, role: 'assistant', content: stepText, createdAt: Date.now() })
    }
    deps.emit({ type: 'error', conversationId, error: message })
    deps.setOrb('error')
  }
}
