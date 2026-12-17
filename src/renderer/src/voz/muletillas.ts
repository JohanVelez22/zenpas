/**
 * Evita que la voz suene repetitiva: si la respuesta empieza (o termina) con la misma muletilla que
 * una de las últimas respuestas («Claro.», «¡Perfecto!», «¿Algo más?»…), se omite al leerla. El
 * texto del chat no cambia; solo lo que se dice en voz alta.
 */

const APERTURAS = [
  'claro que si', 'claro', 'por supuesto', 'perfecto', 'listo', 'entendido', 'de acuerdo', 'vale', 'genial',
  'muy bien', 'excelente', 'okey', 'ok', 'hecho', 'con gusto', 'sin problema', 'por supuesto que si', 'enseguida',
  'buena pregunta', 'ah', 'bueno', 'bien'
]
const CIERRES = [
  'algo mas', 'en que mas puedo ayudarte', 'necesitas algo mas', 'quieres algo mas', 'te ayudo con algo mas',
  'hay algo mas en lo que pueda ayudarte', 'puedo ayudarte en algo mas', 'en que mas te ayudo'
]

const normalizar = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[¡!¿?.,;:…]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

const ordenadas = [...APERTURAS].sort((a, b) => b.length - a.length)

/** Muletilla con la que empieza el texto y su longitud en el original (o null). */
function apertura(texto: string): { clave: string; largo: number } | null {
  // «¡Claro!», «Claro,», «Claro que sí.», «Perfecto, Johan.» (el nombre va con la muletilla)
  const m = /^\s*¡?\s*([\p{L} ]{1,24}?)\s*[!.,…]+\s*/u.exec(texto)
  if (!m) return null
  const clave = normalizar(m[1]!)
  if (!ordenadas.includes(clave)) return null
  return { clave, largo: m[0].length }
}

function cierre(texto: string): { clave: string; desde: number } | null {
  const m = /(?:^|[.!?…]\s+)(¿[^¿?]{3,60}\?)\s*$/u.exec(texto)
  if (!m) return null
  const clave = normalizar(m[1]!)
  if (!CIERRES.includes(clave)) return null
  return { clave, desde: texto.lastIndexOf(m[1]!) }
}

export class VariadorMuletillas {
  private recientes: string[] = []
  constructor(private readonly memoria = 4) {}

  /**
   * Devuelve el texto a leer, sin la muletilla si se repite; recuerda las usadas. `inicio` = el texto
   * es el comienzo de la respuesta (en la voz en flujo solo el primer trozo lo es).
   */
  variar(texto: string, inicio = true): string {
    let t = texto
    const usadas: string[] = []
    const a = inicio ? apertura(t) : null
    if (a) {
      const resto = t.slice(a.largo)
      // otra muletilla pegada («¡Claro! ¡Perfecto!»): fuera siempre
      const b = apertura(resto)
      const sinDoble = b ? resto.slice(b.largo) : resto
      if (/[\p{L}\p{N}]/u.test(sinDoble)) {
        if (this.recientes.includes(a.clave)) t = mayuscula(sinDoble)
        else {
          t = t.slice(0, a.largo) + sinDoble
          usadas.push(a.clave)
        }
      }
    }
    const c = cierre(t)
    if (c && /[\p{L}\p{N}]/u.test(t.slice(0, c.desde))) {
      if (this.recientes.includes(c.clave)) t = t.slice(0, c.desde).trimEnd()
      else usadas.push(c.clave)
    }
    if (usadas.length) this.recientes = [...usadas, ...this.recientes].slice(0, this.memoria)
    return t
  }
}

const mayuscula = (s: string): string => s.replace(/^(\s*[¡¿«"]?)(\p{Ll})/u, (_m, p: string, l: string) => p + l.toUpperCase())
