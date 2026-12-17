/**
 * Aprendizaje automático: saca datos personales evidentes de lo que dice el usuario
 * («me llamo…», «vivo en…», «me gusta…», «mi hermana se llama…») y los guarda en la
 * memoria a largo plazo sin depender de que el modelo llame a `recordar`.
 *
 * Solo frases afirmativas en primera persona; preguntas, hipótesis («si me llamara…»)
 * y órdenes se ignoran. Los datos únicos (nombre, ciudad, trabajo, cumpleaños…) se
 * reemplazan al cambiar; los gustos se acumulan.
 */
import type { MemoryStore } from '../contratos'
import { normalizar } from '../memoria/texto'

export interface DatoAprendido {
  /** hecho en tercera persona, listo para la memoria */
  texto: string
  /** si existe un recuerdo que empieza así, se reemplaza (datos únicos) */
  reemplaza?: string
}

/** quita el final que ya no es parte del dato («en Bogotá y quiero…» → «Bogotá») */
function recortarValor(v: string, maxPalabras = 6): string | null {
  let t = v
    .split(/[.,;:!?¿¡()\n]| y (?:tu|t[uú]|quiero|necesito|dime|ahora|me |te |vivo|trabajo|tengo|soy|estudio|estoy|mi |nac[ií])| pero | porque | aunque | entonces /i)[0]!
    .trim()
    .replace(/["«»]/g, '')
  t = t.replace(/\s+(por favor|gracias|zenpas)$/i, '').trim()
  if (t.length < 2 || t.length > 60) return null
  if (t.split(/\s+/).length > maxPalabras) return null
  return t
}

const capitalizar = (s: string): string => s.replace(/(^|\s)(\p{Ll})/gu, (_, a: string, b: string) => a + b.toUpperCase())

const PARENTESCOS =
  'esposa|esposo|novia|novio|pareja|hija|hijo|hermana|hermano|mama|mamá|madre|papa|papá|padre|abuela|abuelo|tia|tía|tio|tío|prima|primo|sobrina|sobrino|perro|perra|gato|gata|mascota|jefe|jefa|mejor amigo|mejor amiga|amigo|amiga|empresa|novia'

const NO_NOMBRES = /^(que|como|cual|el|la|los|las|un|una|asi|así|bien|mal|nada|algo)$/i

/** Extrae los datos aprendibles de un mensaje del usuario. */
export function extraerDatos(mensaje: string): DatoAprendido[] {
  const original = String(mensaje ?? '').replace(/\s+/g, ' ').trim()
  if (original.length < 6 || original.length > 400) return []
  // preguntas e hipótesis no son afirmaciones sobre el usuario
  if (/[?¿]/.test(original)) return []
  if (/^(si|cuando|imagina|supon|supón|que tal si|y si)\b/i.test(original)) return []
  // «recuerda que…» lo gestiona el modelo con la herramienta recordar
  if (/^(zenpas,?\s*)?(recuerda|apunta|anota|olvida)\b/i.test(original)) return []

  const datos: DatoAprendido[] = []
  const t = original.replace(/^(oye|ey|hey|hola)?\s*,?\s*(zenpas)?\s*,?\s*/i, '')

  let m: RegExpMatchArray | null
  if ((m = t.match(/\b(?:me llamo|mi nombre es)\s+(.+)/i))) {
    // un nombre nunca lleva « y …»: «Johan y vivo en Bogotá» → «Johan»
    const v = recortarValor(m[1]!.split(/\s+y\s+/i)[0]!, 4)
    if (v && !NO_NOMBRES.test(v)) datos.push({ texto: `El usuario se llama ${capitalizar(v)}.`, reemplaza: 'El usuario se llama' })
  }
  // solo «llámame X» / «puedes llamarme X»: «dime una adivinanza» no es un apodo (caso real)
  if ((m = t.match(/\b(?:llamame|llámame|puedes llamarme|quiero que me llames|prefiero que me llames)\s+(.+)/i)) && !/^(un|una|unos|unas|la|el|los|las|lo|que|algo|por|cuando|si)$/i.test(m[1]!.split(/\s+/)[0]!)) {
    const v = recortarValor(m[1]!.split(/\s+y\s+/i)[0]!, 3)
    if (v && !NO_NOMBRES.test(v)) datos.push({ texto: `El usuario prefiere que le llamen ${capitalizar(v)}.`, reemplaza: 'El usuario prefiere que le llamen' })
  }
  const rel = new RegExp(`\\bmi (${PARENTESCOS}) se llama\\s+(.+)`, 'i')
  if ((m = t.match(rel))) {
    const quien = m[1]!.toLowerCase()
    const v = recortarValor(m[2]!.split(/\s+y\s+(?![A-ZÁÉÍÓÚÑ])/)[0]!, 4)
    if (v && !NO_NOMBRES.test(v)) {
      const sujeto = /^(perro|perra|gato|gata|mascota)$/.test(quien) ? `La mascota (${quien}) del usuario` : `${/a$|madre|mam[aá]/.test(quien) ? 'La' : 'El'} ${quien} del usuario`
      datos.push({ texto: `${sujeto} se llama ${capitalizar(v)}.`, reemplaza: `${sujeto} se llama` })
    }
  }
  if ((m = t.match(/\b(?:vivo|resido) en\s+(.+)/i))) {
    const v = recortarValor(m[1]!, 5)
    if (v) datos.push({ texto: `El usuario vive en ${v}.`, reemplaza: 'El usuario vive en' })
  }
  if ((m = t.match(/\btrabajo (en|como|de)\s+(.+)/i))) {
    const v = recortarValor(m[2]!, 6)
    if (v) datos.push({ texto: `El usuario trabaja ${m[1]!.toLowerCase()} ${v}.`, reemplaza: `El usuario trabaja ${m[1]!.toLowerCase()}` })
  }
  if ((m = t.match(/\b(?:estudio|estoy estudiando)\s+(.+)/i))) {
    const v = recortarValor(m[1]!, 6)
    if (v) datos.push({ texto: `El usuario estudia ${v}.`, reemplaza: 'El usuario estudia' })
  }
  if ((m = t.match(/\bmi cumplea[nñ]os es (?:el )?(.+)/i)) || (m = t.match(/\bcumplo a[nñ]os (?:el )?(.+)/i))) {
    const v = recortarValor(m[1]!, 6)
    if (v) datos.push({ texto: `El cumpleaños del usuario es el ${v}.`, reemplaza: 'El cumpleaños del usuario es' })
  }
  if ((m = t.match(/\btengo (\d{1,3}) a[nñ]os\b/i))) {
    const n = Number(m[1])
    if (n >= 5 && n <= 110) datos.push({ texto: `El usuario tiene ${n} años (dato de ${new Date().getFullYear()}).`, reemplaza: 'El usuario tiene' })
  }
  if ((m = t.match(/\bmi (color|comida|musica|música|canci[oó]n|pel[ií]cula|serie|equipo|deporte|libro|banda|cantante|artista) favorit[oa] es\s+(.+)/i))) {
    const que = m[1]!.toLowerCase()
    const v = recortarValor(m[2]!, 6)
    if (v) datos.push({ texto: `Su ${que} favorit${/[aá]$|ci[oó]n|cula|serie|comida|m[uú]sica/.test(que) ? 'a' : 'o'} es ${v}.`, reemplaza: `Su ${que} favorit` })
  }
  // gustos: se acumulan
  if ((m = t.match(/\b(no )?me (gusta|gustan|encanta|encantan|fascina|fascinan)\s+(.+)/i))) {
    const v = recortarValor(m[3]!, 6)
    if (v && !/^(que|cuando|como|si)\b/i.test(v)) {
      const verbo = m[2]!.toLowerCase()
      datos.push({ texto: m[1] ? `Al usuario no le ${verbo} ${v}.` : `Al usuario le ${verbo} ${v}.` })
    }
  }
  if ((m = t.match(/\b(?:odio|detesto)\s+(.+)/i))) {
    const v = recortarValor(m[1]!, 6)
    if (v) datos.push({ texto: `Al usuario no le gusta ${v}.` })
  }
  if ((m = t.match(/\bprefiero\s+(.+)/i))) {
    const v = recortarValor(m[1]!, 8)
    if (v && !/^(que no|no)\b/i.test(v)) datos.push({ texto: `El usuario prefiere ${v}.` })
  }
  if ((m = t.match(/\bsoy (alergic[oa]|intolerante|vegano|vegana|vegetariano|vegetariana|diabetic[oa]|zurd[oa])\b(.*)/i))) {
    const extra = recortarValor(m[2]!.trim() || ' ', 5)
    datos.push({ texto: `El usuario es ${m[1]!.toLowerCase()}${extra ? ' ' + extra : ''}.` })
  }
  return datos
}

/** palabras que indican que, además de contar algo, el usuario pide una acción */
const PETICION =
  /\b(pon|ponme|pone|reproduce|toca|abre|abreme|cierra|busca|buscame|manda|mandale|envia|enviale|escribe|escribele|crea|dime|muestra|muestrame|sube|baja|apaga|enciende|llama|recuerdame|recomienda|recomiendame|sugiere|quiero que|puedes|podrias|necesito|ayudame|haz|hazme|calcula|traduce|lee|programa|activa|desactiva|silencia|pausa|reanuda)\b/

/**
 * true si el mensaje solo cuenta algo personal («me gusta el rock») y no pide nada:
 * ese turno se responde sin herramientas, para que no se ponga música ni se abra nada.
 */
export function esSoloDeclaracion(mensaje: string): boolean {
  const t = normalizar(String(mensaje ?? ''))
  if (!t || /[?¿]/.test(String(mensaje))) return false
  return extraerDatos(mensaje).length > 0 && !PETICION.test(t)
}

/**
 * Guarda en memoria lo aprendido del mensaje. Devuelve los textos nuevos o cambiados.
 * Nunca lanza: si la memoria falla, simplemente no aprende.
 */
export function aprenderDe(mensaje: string, memoria: Pick<MemoryStore, 'list' | 'add' | 'remove'>): string[] {
  const aprendidos: string[] = []
  try {
    const datos = extraerDatos(mensaje)
    if (!datos.length) return []
    const existentes = memoria.list()
    for (const d of datos) {
      const norm = normalizar(d.texto)
      if (existentes.some((i) => normalizar(i.text) === norm)) continue
      if (d.reemplaza) {
        const pref = normalizar(d.reemplaza)
        for (const viejo of existentes.filter((i) => normalizar(i.text).startsWith(pref))) memoria.remove(viejo.id)
      }
      memoria.add(d.texto, ['aprendido'])
      aprendidos.push(d.texto)
    }
  } catch (e) {
    console.warn('[zenpas] no se pudo aprender del mensaje', e)
  }
  return aprendidos
}
