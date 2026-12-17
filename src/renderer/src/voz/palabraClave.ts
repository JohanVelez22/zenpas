/**
 * Detección difusa de la palabra de activación sobre texto transcrito por Whisper.
 *
 * Whisper no conoce la palabra "Zenpas" y la escribe de muchas formas ("Zen pass", "Sem pas",
 * "Senpas", "Zempas"...). Para tolerarlo:
 *  1. se normaliza el texto (minúsculas, sin acentos ni puntuación);
 *  2. se calcula una clave fonética aproximada del español (z/c→s, v→b, mp→np, letras dobles...);
 *  3. se comparan ventanas de 1 a N+2 tokens unidos con la clave de cada palabra de activación
 *     mediante distancia de Levenshtein, con tolerancia proporcional a la longitud;
 *  4. solo se acepta la palabra al principio de la frase (tras muletillas como "oye", "hey")
 *     o al final ("abre Spotify, Zenpas").
 *
 * Todo es lógica pura y determinista.
 */

/** Muletillas que pueden ir antes o después de la palabra de activación sin ser un comando. */
const RELLENO = new Set([
  'oye', 'oiga', 'hey', 'ey', 'ei', 'eh', 'ah', 'oh', 'hola', 'ok', 'okay', 'oka', 'vale', 'bueno',
  'este', 'a', 'y', 'pues', 'hi', 'hello', 'porfa', 'por', 'favor', 'gracias', 'buenas', 'buenos', 'dias'
])

/** Formas conocidas en que Whisper (es) transcribe "Zenpas" (se comparan por clave fonética). */
const VARIANTES_CONOCIDAS: Record<string, string[]> = {
  senpas: [
    'zen pass', 'zenpass', 'zen pas', 'sem pas', 'sem pass', 'sempas', 'senpas', 'sen pas', 'sen pass',
    'zempas', 'zem pas', 'zen paz', 'sen paz', 'zenpaz', 'xenpas', 'xen pass', 'cenpas', 'zenpa',
    'zen pa', 'sin pas', 'zampas', 'zen bass', 'sen bass', 'send pass', 'zen pads',
    'same pas', 'same pass', 'sane pas', 'sampas', 'sam pas', 'sem paz', 'zen pace', 'same paz'
  ]
}

/**
 * Formas en que Whisper se come el primer sonido («¿En paz me escuchas?» por «Zenpas, ¿me
 * escuchas?»). «En paz» es una expresión corriente del español, así que solo cuentan si cumplen
 * TODO esto (ver `admiteDebil`):
 *  - coincidencia exacta (sin tolerancia) y al principio de la frase, con nada delante o solo una
 *    llamada («oye», «hey»); al final no («déjame en paz», «vete en paz», «descansa en paz»);
 *  - no seguida de palabras que continúan la expresión («en paz descanse», «en paz y armonía»,
 *    «en paz con…», «en paz estamos»);
 *  - nunca en modo estricto (interrupción mientras habla el asistente).
 * Si se dice sola («En paz.») solo suena y escucha: una activación falsa cuesta un pitido.
 */
const VARIANTES_DEBILES: Record<string, string[]> = {
  // «si en paz» / «sí, en paz»: Whisper base partiendo «Zenpas» (visto en el PC de Johan)
  senpas: ['en paz', 'en pas', 'en pass', 'enpas', 'empas', 'em paz', 'si en paz', 'si en pas', 'sien pas']
}

/**
 * Formas que solo cuentan tras una llamada («ey», «hey», «oye»): solas son palabras corrientes.
 * «Ey, Zenpas» → «Ei, simple.» con Whisper base.
 */
const VARIANTES_CON_LLAMADA: Record<string, string[]> = {
  senpas: ['simple', 'sinple', 'semple']
}

/** Lo único que puede ir delante de una variante débil. */
const LLAMADA = new Set(['oye', 'oiga', 'hey', 'ey', 'ei', 'eh', 'hola', 'ok', 'okay'])

/** Palabras que continúan «en paz…» como expresión (no es la palabra de activación). */
const CONTINUAN_EN_PAZ = new Set([
  'descanse', 'descansen', 'descansa', 'descansar', 'descanso', 'descansaba', 'y', 'e', 'o', 'con', 'contigo', 'conmigo',
  'consigo', 'estamos', 'estoy', 'esta', 'estan', 'estaba', 'estabamos', 'este', 'estes', 'vivir', 'vive', 'viven',
  'vivimos', 'vivo', 'quedamos', 'quedo', 'queda', 'quedan', 'quedate', 'quedense', 'de', 'del', 'que', 'para', 'por',
  'la', 'el', 'los', 'las', 'mundial', 'interior', 'total', 'sea', 'sean', 'se', 'nos', 'les', 'le', 'lo', 'a', 'al',
  'en', 'es', 'son', 'fue', 'era', 'eramos', 'hay', 'pues', 'ya', 'tambien', 'ahora', 'otra', 'otro', 'mas', 'sin'
])

/**
 * Palabras muy frecuentes del español. Una coincidencia APROXIMADA (no una variante conocida)
 * formada solo por ellas es una frase normal que suena parecido: «sin más», «ten paz»,
 * «que en paz descanse», «sí, en paz», «sin pan».
 */
const PALABRAS_COMUNES = new Set([
  'que', 'ten', 'tan', 'tal', 'sin', 'si', 'mas', 'pan', 'paz', 'en', 'son', 'con', 'un', 'una', 'es', 'esa', 'ese', 'eso',
  'se', 'me', 'te', 'le', 'la', 'el', 'lo', 'los', 'las', 'de', 'del', 'ya', 'yo', 'tu', 'su', 'mi', 'va', 'van', 'ha', 'han',
  'he', 'hay', 'muy', 'pues', 'por', 'para', 'y', 'o', 'a', 'e', 'u', 'sea', 'ser', 'ves', 'vez', 'voy', 'bien', 'mal',
  'buen', 'dan', 'dar', 'das', 'pon', 'pase', 'paso', 'pasa', 'pasas', 'tres', 'seis', 'cien', 'sean', 'sus',
  'menos', 'tampoco', 'tambien', 'aun', 'asi', 'sino', 'nos', 'les', 'al', 'ni', 'no'
])

/**
 * Transcripciones de una o pocas palabras que Whisper produce con ruido o con un carraspeo
 * («y», «¿Qué?», «¡Vamos!», «¡Mira!»). Nunca son una orden: no se envían al cerebro.
 */
const RUIDO_SUELTO = new Set([
  'y', 'e', 'o', 'a', 'u', 'i', 'eh', 'ah', 'oh', 'uh', 'um', 'mm', 'mmm', 'hm', 'hmm', 'mhm', 'ajam', 'que', 'vamos', 'mira',
  'ya', 'pues', 'este', 'ay', 'uy', 'ey', 'ei', 'shh', 'sh', 'bah', 'buah', 'ja', 'jaja', 'jajaja', 'je', 'ejem'
])

/** true si el texto solo contiene palabras sueltas típicas del ruido («¿Qué?», «¡Vamos!», «y»). */
export function esRuidoSuelto(texto: string): boolean {
  const tokens = normalizarTexto(limpiarTranscripcion(texto)).split(' ').filter(Boolean)
  return tokens.length > 0 && tokens.length <= 3 && tokens.every((t) => RUIDO_SUELTO.has(t))
}

/** minúsculas, sin acentos/diacríticos, sin puntuación, espacios simples */
export function normalizarTexto(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Clave fonética aproximada del español (sin espacios). Agrupa grafías que suenan igual
 * y errores típicos de transcripción.
 */
export function claveFonetica(texto: string): string {
  let s = normalizarTexto(texto).replace(/\s+/g, '')
  s = s
    .replace(/sh/g, 's')
    .replace(/ph/g, 'f')
    .replace(/ch/g, 'ç') // marcador temporal para que la h no desaparezca
    .replace(/qu(?=[ei])/g, 'k')
    .replace(/c(?=[ei])/g, 's')
    .replace(/c/g, 'k')
    .replace(/q/g, 'k')
    .replace(/[zx]/g, 's')
    .replace(/v/g, 'b')
    .replace(/w/g, 'u')
    .replace(/ll/g, 'y')
    .replace(/g(?=[ei])/g, 'j')
    .replace(/h/g, '')
    .replace(/ç/g, 'ch')
    .replace(/m(?=[pb])/g, 'n')
    .replace(/y$/g, 'i')
  // colapsar letras repetidas (pass → pas)
  s = s.replace(/(.)\1+/g, '$1')
  return s
}

/** Distancia de edición de Levenshtein. */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  if (!a.length) return b.length
  if (!b.length) return a.length
  let previa = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const actual = [i]
    for (let j = 1; j <= b.length; j++) {
      const coste = a[i - 1] === b[j - 1] ? 0 : 1
      actual[j] = Math.min(previa[j]! + 1, actual[j - 1]! + 1, previa[j - 1]! + coste)
    }
    previa = actual
  }
  return previa[b.length]!
}

interface Token {
  original: string
  norm: string
  inicio: number
  fin: number
}

function tokenizar(texto: string): Token[] {
  const tokens: Token[] = []
  for (const m of texto.matchAll(/[\p{L}\p{N}]+/gu)) {
    const norm = normalizarTexto(m[0])
    if (!norm) continue
    tokens.push({ original: m[0], norm, inicio: m.index!, fin: m.index! + m[0].length })
  }
  return tokens
}

/** Distancia máxima tolerada para una clave de la longitud dada. */
function toleranciaPara(longitud: number, estricto: boolean): number {
  if (estricto) return longitud >= 9 ? 1 : 0
  if (longitud <= 4) return 0
  if (longitud <= 8) return 1
  return 2
}

export type ResultadoClave =
  | { detectada: false }
  | {
      detectada: true
      /** palabra de activación configurada que coincidió */
      palabra: string
      /** texto restante sin la palabra de activación ('' si solo se dijo la palabra) */
      comando: string
      /** 0..1 */
      confianza: number
    }

export interface OpcionesClave {
  /** tolerancia mínima (para la interrupción mientras habla el asistente) */
  estricto?: boolean
}

interface Candidato {
  palabra: string
  i: number
  j: number // exclusivo
  distancia: number
  confianza: number
  alInicio: boolean
}

/**
 * Busca una palabra de activación al principio (tras muletillas) o al final de la frase.
 */
export function buscarPalabraClave(texto: string, palabras: string[], opciones: OpcionesClave = {}): ResultadoClave {
  const estricto = opciones.estricto ?? false
  const tokens = tokenizar(texto)
  if (!tokens.length) return { detectada: false }

  // índices de inicio admitidos: 0 y los que solo tienen muletillas delante (máx. 3)
  const iniciosValidos: number[] = []
  for (let i = 0; i < Math.min(tokens.length, 4); i++) {
    iniciosValidos.push(i)
    if (!RELLENO.has(tokens[i]!.norm)) break
  }
  // índices de fin (exclusivo) admitidos: el final y los que solo tienen muletillas detrás
  const finesValidos: number[] = []
  for (let j = tokens.length; j > Math.max(0, tokens.length - 4); j--) {
    finesValidos.push(j)
    if (!RELLENO.has(tokens[j - 1]!.norm)) break
  }

  let mejor: Candidato | null = null
  const considerar = (c: Candidato): void => {
    if (
      !mejor ||
      c.distancia < mejor.distancia ||
      (c.distancia === mejor.distancia && c.j - c.i > mejor.j - mejor.i) ||
      (c.distancia === mejor.distancia && c.j - c.i === mejor.j - mejor.i && c.alInicio && !mejor.alInicio)
    )
      mejor = c
  }

  for (const palabra of palabras) {
    const clave = claveFonetica(palabra)
    if (!clave) continue
    const variantes = new Set([clave, ...(VARIANTES_CONOCIDAS[clave] ?? []).map(claveFonetica)])
    const debiles = estricto ? new Set<string>() : new Set((VARIANTES_DEBILES[clave] ?? []).map(claveFonetica))
    const conLlamada = estricto ? new Set<string>() : new Set((VARIANTES_CON_LLAMADA[clave] ?? []).map(claveFonetica))
    const nTokens = Math.max(1, normalizarTexto(palabra).split(' ').length)
    const maxVentana = nTokens + 2
    const tolerancia = toleranciaPara(clave.length, estricto)

    const evaluar = (i: number, j: number, alInicio: boolean): void => {
      if (i < 0 || j > tokens.length || j <= i) return
      const k = claveFonetica(tokens.slice(i, j).map((t) => t.norm).join(''))
      if (!k) return
      if (debiles.has(k)) {
        // «Sí, en paz» (con pausa escrita) es una respuesta corriente; «si en paz» de un tirón, Zenpas partido
        const pausaDentro = tokens.slice(i + 1, j).some((t, n) => /[,.;:?¿!¡…]/.test(texto.slice(tokens[i + n]!.fin, t.inicio)))
        if (alInicio && !pausaDentro && admiteDebil(texto, tokens, i, j)) considerar({ palabra, i, j, distancia: 0, confianza: 0.8, alInicio })
        return
      }
      if (conLlamada.has(k)) {
        if (alInicio && i > 0 && tokens.slice(0, i).every((t) => LLAMADA.has(t.norm)) && admiteDebil(texto, tokens, i, j))
          considerar({ palabra, i, j, distancia: 0, confianza: 0.75, alInicio })
        return
      }
      let distancia = Infinity
      for (const v of variantes) distancia = Math.min(distancia, levenshtein(k, v))
      if (distancia > tolerancia) return
      // con errores, no se admite perder o añadir el primer sonido (evita "en paz" ≈ "zenpas");
      // sí sustituirlo ("yarvis" ≈ "jarvis")
      if (distancia > 0 && !variantes.has(k) && k[0] !== clave[0] && k.length !== clave.length) return
      // aproximada y hecha solo de palabras corrientes: es una frase normal («sin más», «ten paz»)
      if (distancia > 0 && !variantes.has(k) && j - i >= 2 && tokens.slice(i, j).every((t) => PALABRAS_COMUNES.has(t.norm))) return
      const confianza = 1 - distancia / Math.max(k.length, clave.length)
      considerar({ palabra, i, j, distancia, confianza, alInicio })
    }

    for (const i of iniciosValidos)
      for (let largo = 1; largo <= maxVentana; largo++) evaluar(i, i + largo, true)
    for (const j of finesValidos)
      for (let largo = 1; largo <= maxVentana; largo++) evaluar(j - largo, j, false)
  }

  if (!mejor) return { detectada: false }
  const m = mejor as Candidato
  const comando = m.alInicio ? textoTras(texto, tokens, m.j) : textoAntes(texto, tokens, m.i)
  return { detectada: true, palabra: m.palabra, comando, confianza: +m.confianza.toFixed(3) }
}

/** ¿Vale la variante débil («en paz») que ocupa los tokens [i, j)? Ver VARIANTES_DEBILES. */
/** pronombres que siguen a «en paz» en frases corrientes («en paz te dejo», «en paz me dejas») */
const PRONOMBRES_EN_PAZ = new Set(['te', 'me', 'nos', 'os'])
/** verbos con los que «Zenpas, ¿me escuchas?» se transcribe sin pausa como «en paz me escuchas» */
const VERBOS_LLAMADA = new Set(['escuchas', 'oyes', 'ayudas', 'puedes', 'dices', 'escuchaste', 'oiste'])

function admiteDebil(texto: string, tokens: Token[], i: number, j: number): boolean {
  for (let k = 0; k < i; k++) if (!LLAMADA.has(tokens[k]!.norm)) return false
  const sig = tokens[j]
  if (!sig) return true
  // con una pausa escrita («En paz, ¿qué hora es?») lo que sigue es la orden, no la expresión
  if (/[,.;:?¿!¡…]/.test(texto.slice(tokens[j - 1]!.fin, sig.inicio))) return true
  if (CONTINUAN_EN_PAZ.has(sig.norm)) return false
  if (PRONOMBRES_EN_PAZ.has(sig.norm)) return VERBOS_LLAMADA.has(tokens[j + 1]?.norm ?? '')
  return true
}

const PUNTUACION_BORDE = /^[\s,.;:!¡?¿…\-–—"'«»()]+|[\s,;:\-–—"'«»(]+$/g

function quitarRellenoInicial(texto: string): string {
  let t = texto
  for (;;) {
    const m = /^([\p{L}\p{N}]+)[\s,.;:!¡¿]*/u.exec(t)
    if (!m || !RELLENO.has(normalizarTexto(m[1]!)) || m[1]!.length === t.trim().length) break
    // solo quitar muletillas "de llamada", no artículos que empiecen el comando
    if (!['oye', 'oiga', 'hey', 'ey', 'ei', 'eh', 'ok', 'okay', 'oka', 'vale', 'bueno', 'este', 'pues'].includes(normalizarTexto(m[1]!))) break
    t = t.slice(m[0].length)
  }
  return t
}

function limpiarComando(texto: string): string {
  let c = texto.replace(PUNTUACION_BORDE, '').trim()
  c = quitarRellenoInicial(c).replace(PUNTUACION_BORDE, '').trim()
  if (!c) return ''
  const tokens = normalizarTexto(c).split(' ').filter(Boolean)
  if (tokens.every((t) => RELLENO.has(t))) return ''
  // restituir signos de apertura si la frase es interrogativa/exclamativa
  if (c.endsWith('?') && !c.startsWith('¿')) c = '¿' + c
  if (c.endsWith('!') && !c.startsWith('¡')) c = '¡' + c
  // mayúscula en la primera letra (tras ¿ o ¡ si los hay)
  return c.replace(/\p{L}/u, (l) => l.toUpperCase())
}

function textoTras(texto: string, tokens: Token[], j: number): string {
  if (j >= tokens.length) return ''
  return limpiarComando(texto.slice(tokens[j - 1]!.fin))
}

function textoAntes(texto: string, tokens: Token[], i: number): string {
  if (i <= 0) return ''
  // conservar el signo final de la frase si estaba tras la palabra ("¿qué hora es, Zenpas?")
  const finalFrase = /[?!]\s*$/.exec(texto)?.[0]?.trim() ?? ''
  let antes = texto.slice(0, tokens[i]!.inicio).replace(/[\s,;:\-–—]+$/g, '')
  // quitar muletillas justo antes de la palabra ("abre Spotify, oye Zenpas")
  for (;;) {
    const m = /[\s,]*([\p{L}\p{N}]+)[\s,]*$/u.exec(antes)
    if (!m || !['oye', 'oiga', 'hey', 'ey', 'ok', 'okay'].includes(normalizarTexto(m[1]!))) break
    antes = antes.slice(0, m.index)
  }
  if (finalFrase && !/[?!]$/.test(antes)) antes += finalFrase
  return limpiarComando(antes)
}

/* ───────────────────────── Filtros de transcripción ───────────────────────── */

/** Alucinaciones típicas de Whisper con silencio o ruido (normalizadas). */
const ALUCINACIONES = [
  'subtitulos realizados por la comunidad de amara org',
  'subtitulos por la comunidad de amara org',
  'subtitulado por la comunidad de amara org',
  'gracias por ver el video',
  'gracias por ver',
  'gracias por ver el video y nos vemos en el proximo',
  'suscribete',
  'suscribete al canal',
  'no olvides suscribirte',
  'thank you for watching',
  'thanks for watching',
  'musica',
  'aplausos',
  'risas'
]

/** Quita anotaciones entre corchetes/paréntesis ([MÚSICA], (risas), [BLANK_AUDIO]) y espacios. */
export function limpiarTranscripcion(texto: string): string {
  return texto
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|♪+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** true si la transcripción es vacía, ruido o una alucinación conocida de Whisper. */
export function esTranscripcionVacia(texto: string): boolean {
  const limpio = limpiarTranscripcion(texto)
  const norm = normalizarTexto(limpio)
  if (!norm) return true
  if (ALUCINACIONES.includes(norm)) return true
  if (norm.includes('amara org')) return true
  const tokens = norm.split(' ')
  // repeticiones degeneradas ("la la la la la")
  if (tokens.length >= 4 && new Set(tokens).size === 1) return true
  return false
}

/* ───────────────────────── Decisión ───────────────────────── */

export type ContextoFrase = 'reposo' | 'escuchando' | 'hablando'

export type DecisionFrase =
  /** entregar el comando al cerebro */
  | { accion: 'comando'; texto: string }
  /** solo se dijo la palabra: sonar y escuchar la siguiente frase */
  | { accion: 'activar' }
  /** el usuario interrumpe al asistente (con comando opcional) */
  | { accion: 'interrumpir'; texto?: string }
  /** `ruido`: la transcripción eran palabras sueltas del ruido («¿Qué?», «y»), no una frase */
  | { accion: 'ignorar'; ruido?: boolean }

export interface OpcionesDecision {
  contexto: ContextoFrase
  palabras: string[]
  palabraActivacion: boolean
}

/** Decide qué hacer con una frase transcrita según el contexto actual. */
export function decidirFrase(texto: string, op: OpcionesDecision): DecisionFrase {
  const limpio = limpiarTranscripcion(texto)
  if (esTranscripcionVacia(limpio)) return { accion: 'ignorar' }

  // un comando que solo es ruido («Zenpas, ¿qué?») no se entrega: cuenta como la palabra sola
  const conComando = (comando: string): string => (comando && !esRuidoSuelto(comando) ? comando : '')

  if (op.contexto === 'escuchando') {
    // el usuario puede repetir el nombre al empezar: se quita
    const r = op.palabras.length ? buscarPalabraClave(limpio, op.palabras) : ({ detectada: false } as const)
    if (r.detectada) {
      const c = conComando(r.comando)
      return c ? { accion: 'comando', texto: c } : { accion: 'activar' }
    }
    if (esRuidoSuelto(limpio)) return { accion: 'ignorar', ruido: true }
    return { accion: 'comando', texto: limpiarComando(limpio) || limpio }
  }

  if (!op.palabraActivacion || !op.palabras.length) return { accion: 'ignorar' }

  if (op.contexto === 'hablando') {
    const r = buscarPalabraClave(limpio, op.palabras, { estricto: true })
    if (!r.detectada) return { accion: 'ignorar' }
    const c = conComando(r.comando)
    return c ? { accion: 'interrumpir', texto: c } : { accion: 'interrumpir' }
  }

  const r = buscarPalabraClave(limpio, op.palabras)
  if (!r.detectada) return { accion: 'ignorar' }
  const c = conComando(r.comando)
  return c ? { accion: 'comando', texto: c } : { accion: 'activar' }
}
