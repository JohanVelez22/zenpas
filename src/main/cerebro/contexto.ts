/**
 * Construcción del contexto: prompt de sistema, saneado del historial y recorte por presupuesto de tokens.
 */
import type { ChatMessage, MemoryItem, ProviderConfig, Settings, ToolDefinition } from '@shared/types'
import { catalogoHerramientasTexto } from './llamadasTexto'

/** Estimación rápida de tokens (~3.5 caracteres por token en español + coste fijo por mensaje). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.5)
}

export function estimateMessageTokens(m: ChatMessage): number {
  let n = 6 + estimateTokens(m.content)
  for (const c of m.toolCalls ?? []) n += 8 + estimateTokens(c.name) + estimateTokens(JSON.stringify(c.arguments ?? {}))
  return n
}

/** tamaño máximo de un resultado de herramienta dentro del historial */
export const MAX_TOOL_RESULT_CHARS = 8000

/**
 * Deja el historial en un estado válido para cualquier API:
 * - quita mensajes de sistema guardados (el sistema se construye en cada turno);
 * - cada llamada a herramienta tiene su resultado (si falta, p. ej. por una cancelación, se añade uno sintético);
 * - se descartan resultados huérfanos (sin la llamada correspondiente);
 * - los resultados enormes se truncan.
 */
export function sanitizeHistory(messages: ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = []
  const pending = new Map<string, string>() // id de llamada → nombre
  const flushPending = (at: number): void => {
    for (const [id, name] of pending) {
      out.push({ id: `sintetico_${id}`, role: 'tool', content: 'La acción se canceló antes de terminar.', createdAt: at, toolCallId: id, name })
    }
    pending.clear()
  }
  for (const m of messages) {
    if (m.role === 'system') continue
    if (m.role === 'tool') {
      if (!m.toolCallId || !pending.has(m.toolCallId)) continue
      pending.delete(m.toolCallId)
      const content = m.content.length > MAX_TOOL_RESULT_CHARS ? `${m.content.slice(0, MAX_TOOL_RESULT_CHARS)}\n…(resultado truncado)` : m.content
      out.push(content === m.content ? m : { ...m, content })
      continue
    }
    flushPending(m.createdAt)
    if (m.role === 'assistant') {
      if (!m.content && !m.toolCalls?.length) continue
      for (const c of m.toolCalls ?? []) pending.set(c.id, c.name)
    }
    out.push(m)
  }
  flushPending(Date.now())
  return out
}

/**
 * Recorta el historial desde el principio hasta que quepa en `budget` tokens.
 * Mantiene siempre el último mensaje del usuario (truncado si hace falta) y nunca deja
 * resultados de herramientas sin su llamada ni empieza por un mensaje del asistente.
 */
export function trimHistory(messages: ChatMessage[], budget: number): ChatMessage[] {
  if (!messages.length) return []
  // agrupamos: un asistente con llamadas + sus resultados forman un bloque indivisible
  const groups: ChatMessage[][] = []
  for (const m of messages) {
    const last = groups[groups.length - 1]
    if (m.role === 'tool' && last) last.push(m)
    else groups.push([m])
  }
  const kept: ChatMessage[][] = []
  let used = 0
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i]!
    const cost = g.reduce((n, m) => n + estimateMessageTokens(m), 0)
    if (used + cost > budget && kept.length) break
    if (used + cost > budget) {
      // el grupo más reciente no cabe ni solo: truncamos su contenido
      const maxChars = Math.max(200, Math.floor(budget * 3.5) - 50)
      kept.unshift(g.map((m) => (m.content.length > maxChars ? { ...m, content: '…' + m.content.slice(-maxChars) } : m)))
      used = budget
      break
    }
    kept.unshift(g)
    used += cost
  }
  let flat = kept.flat()
  // la conversación debe empezar por el usuario
  const firstUser = flat.findIndex((m) => m.role === 'user')
  if (firstUser > 0) flat = flat.slice(firstUser)
  else if (firstUser === -1) {
    // no quedó ningún mensaje de usuario: recuperamos el último disponible
    const lastUser = [...messages].reverse().find((m) => m.role === 'user')
    if (lastUser) flat = [lastUser, ...flat.filter((m) => m.createdAt >= lastUser.createdAt && m.id !== lastUser.id)]
  }
  return flat
}

export interface SystemPromptInput {
  settings: Pick<Settings, 'assistantName' | 'userName' | 'personality' | 'language' | 'memoryEnabled'>
  memories: MemoryItem[]
  tools: ToolDefinition[]
  /** herramientas que se describen en el prompt para modelos sin tool calling nativo */
  herramientasTexto?: ToolDefinition[]
  now?: Date
  /** zona horaria IANA (por defecto la del sistema) */
  timeZone?: string
  /** el proveedor y el modelo que responden ahora (para contestar «¿qué modelo eres?» con la verdad) */
  motor?: Pick<ProviderConfig, 'kind' | 'name' | 'model'>
  /** apps conocidas instaladas en el equipo (para saber qué abrir) */
  appsInstaladas?: readonly string[]
}

/**
 * Nombre legible del modelo. Para un .gguf local: «hf_unsloth_Qwen3-4B-Instruct-2507-Q4_K_M.gguf»
 * → «Qwen3 4B Instruct 2507» (sin carpeta, prefijo de descarga ni cuantización); el id tal cual en el resto.
 */
export function nombreModelo(m: Pick<ProviderConfig, 'kind' | 'model'>): string {
  if (m.kind !== 'local') return m.model.trim()
  return (m.model.split(/[\\/]/).pop() ?? '')
    .replace(/\.gguf$/i, '')
    .replace(/^hf[_-][^_]+_/i, '')
    .replace(/[-_.](?:UD-)?(?:I?Q\d\w*|F16|BF16|F32)$/i, '')
    .replace(/[-_]+/g, ' ')
    .trim()
}

/** frase del prompt con el motor real, para que no diga que es otro modelo */
export function fraseMotor(m: Pick<ProviderConfig, 'kind' | 'name' | 'model'>): string {
  const modelo = nombreModelo(m)
  const donde = m.kind === 'local' || m.kind === 'ollama' || m.kind === 'lmstudio' ? 'que corre en este mismo equipo' : 'en la nube'
  const que = modelo ? `el modelo «${modelo}» a través de ${m.name}, ${donde}` : `un modelo de ${m.name} elegido automáticamente, ${donde}`
  return `Tu cerebro (el modelo de IA que genera tus respuestas en esta conversación) es ${que}. Si te preguntan qué modelo, qué IA o qué cerebro usas, responde directamente con eso, sin usar herramientas; no digas que eres ChatGPT, GPT, Claude, Gemini, Llama, Qwen ni ningún otro modelo distinto, ni inventes versiones.`
}

/** «¿Qué modelo de IA usas?», «¿cuál es tu cerebro?» (sin tildes, minúsculas, sin signos) */
export function esPreguntaModelo(t: string): boolean {
  return /^(?:y )?(?:que|cual|cuales) (?:modelo|modelos|ia|inteligencia artificial|cerebro|llm|motor)(?: de (?:ia|inteligencia artificial|lenguaje))? (?:usas|eres|tienes|utilizas|estas usando|te mueve|usa zenpas|es el tuyo)$|^(?:y )?(?:que|cual) es tu (?:modelo|cerebro|ia|motor)(?: de (?:ia|inteligencia artificial|lenguaje))?$|^(?:con )?que (?:modelo|ia) (?:funcionas|trabajas)$/.test(t)
}

/** respuesta directa (sin herramientas ni modelo) a «¿qué modelo usas?» */
export function respuestaModelo(m: Pick<ProviderConfig, 'kind' | 'name' | 'model'>): string {
  const modelo = nombreModelo(m)
  const donde = m.kind === 'local' || m.kind === 'ollama' || m.kind === 'lmstudio' ? 'aquí mismo, en tu equipo' : 'en la nube'
  return modelo ? `Ahora mismo pienso con ${modelo}, a través de ${m.name}, ${donde}.` : `Uso un modelo de ${m.name} elegido automáticamente, ${donde}.`
}

/** «jueves 10, viernes 11, …» (los 7 días siguientes): los modelos pequeños calculaban mal «el viernes» */
export function proximosDias(now: Date, timeZone?: string): string {
  const dias: string[] = []
  for (let i = 1; i <= 7; i++) {
    const d = new Date(now.getTime() + i * 86_400_000)
    try {
      dias.push(new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', timeZone }).format(d).replace(',', ''))
    } catch {
      dias.push(new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric' }).format(d).replace(',', ''))
    }
  }
  return dias.join(', ')
}

/** Solo la fecha (sin hora): así el prompt de sistema no cambia cada minuto e invalida la caché. */
export function formatLocalDate(now: Date, locale = 'es-ES', timeZone?: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone }).format(now)
  } catch {
    return now.toLocaleDateString()
  }
}

export function formatLocalDateTime(now: Date, locale = 'es-ES', timeZone?: string): string {
  try {
    return new Intl.DateTimeFormat(locale, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone
    }).format(now)
  } catch {
    return now.toLocaleString()
  }
}

export function buildSystemPrompt(input: SystemPromptInput): string {
  const { settings, memories, tools } = input
  const now = input.now ?? new Date()
  const tz = input.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const parts: string[] = []
  parts.push(settings.personality.trim())
  if (settings.assistantName && !settings.personality.includes(settings.assistantName)) {
    parts.push(`Tu nombre es ${settings.assistantName}.`)
  }
  if (input.motor) parts.push(fraseMotor(input.motor))
  if (settings.userName.trim()) parts.push(`El usuario se llama ${settings.userName.trim()}; dirígete a él por su nombre cuando sea natural.`)
  const lang = settings.language?.startsWith('es') || !settings.language ? 'español' : settings.language
  // solo la fecha: si el prompt de sistema incluyera la hora, cambiaría cada minuto y el motor local
  // tendría que reevaluar todo el prompt (decenas de segundos en CPU) en cada orden
  parts.push(
    `Fecha local: ${formatLocalDate(now, settings.language?.startsWith('es') ? 'es-ES' : settings.language || 'es-ES', tz)} (${tz}).` +
      (tools.length ? ' Para saber la hora exacta usa la herramienta hora_fecha.' : '') +
      ` Próximos días: ${proximosDias(now, tz)}. Usa estas fechas si hablas de «el viernes», «mañana» o «la próxima semana».`
  )
  parts.push(`Responde siempre en ${lang}, salvo que el usuario pida otro idioma. Evita tablas, markdown, emojis y listas largas: tus respuestas se leen en voz alta. Habla como una persona, con frases cortas y cálidas: «Son las cinco y veintinueve de la tarde», «En Bogotá hace catorce grados y está nublado». Di la hora con los minutos exactos, sin redondear: no digas «y cuarto» ni «y media» si no lo son. Da solo el dato que pidieron (si piden la hora, no leas la fecha completa). Cuando el usuario solo quiera charlar o te cuente algo suyo, conversa como un amigo atento: muestra interés, comenta con naturalidad y, de vez en cuando, haz una pregunta corta de seguimiento; no termines con fórmulas vacías como «¡Listo!» o «¿En qué más puedo ayudarte?». Varía tu forma de hablar para no sonar repetitivo: no empieces las respuestas con muletillas («Claro», «Perfecto», «Por supuesto», «Entendido», «Listo») y nunca uses la misma apertura o el mismo cierre dos veces seguidas; ve directo a lo que importa. Casi nunca cierres con una pregunta («¿Qué te parece?», «¿Te interesa…?»): termina con el dato o la acción hecha, y pregunta solo si te falta algo para poder hacer lo que te piden.`)

  if (settings.memoryEnabled && memories.length) {
    parts.push('Lo que recuerdas del usuario (úsalo solo si viene al caso):\n' + memories.map((m) => `- ${m.text}`).join('\n'))
  }

  if (tools.length) {
    parts.push(
      'Tienes herramientas para actuar en el equipo del usuario. Úsalas cuando te pida hacer algo (abrir programas, buscar, ' +
        'gestionar archivos, etc.) en lugar de explicar cómo hacerlo. Nunca digas que no puedes hacer algo que tus herramientas permiten ' +
        '(por ejemplo, buscar en YouTube o en internet). No inventes resultados: espera la respuesta de la herramienta. ' +
        'Si una acción requiere confirmación, el sistema se la pedirá al usuario por ti. Después de actuar, resume lo que hiciste en una frase. ' +
        'Para saludar o conversar no uses herramientas: responde directamente.'
    )
    if (input.appsInstaladas?.length) {
      parts.push(
        `Aplicaciones instaladas en este equipo que puedes abrir con abrir_aplicacion: ${input.appsInstaladas.join(', ')}. ` +
          'Para cualquier otra, abrir_aplicacion la busca igual, y aplicaciones_instaladas da la lista completa.'
      )
    }
  } else if (input.herramientasTexto?.length) {
    parts.push(catalogoHerramientasTexto(input.herramientasTexto))
  }
  return parts.filter(Boolean).join('\n\n')
}

/** Título automático: primeras palabras del primer mensaje. */
export function autoTitle(text: string, maxWords = 7, maxChars = 48): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean) return 'Nueva conversación'
  const all = clean.split(' ')
  const words = all.slice(0, maxWords).join(' ')
  let title = words.length > maxChars ? words.slice(0, maxChars).replace(/\s+\S*$/, '') : words
  if (!title) title = clean.slice(0, maxChars)
  const truncated = all.length > maxWords || words.length > maxChars
  if (truncated) title = title.replace(/[\s.,;:]+$/, '')
  const t = title.charAt(0).toUpperCase() + title.slice(1)
  return truncated ? `${t}…` : t
}
