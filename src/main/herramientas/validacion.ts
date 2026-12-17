/**
 * Validador sencillo de argumentos contra JSON Schema (subconjunto práctico).
 *
 * Soporta: type (string, number, integer, boolean, array, object, null y listas de tipos), enum, const,
 * required, properties, items, minimum/maximum, minLength/maxLength, minItems/maxItems, pattern y default.
 * Las palabras clave que no entiende (anyOf, $ref, format…) se ignoran: es preferible dejar pasar a la
 * herramienta (que valida por su cuenta) antes que rechazar llamadas correctas de servidores MCP.
 *
 * Los modelos pequeños a menudo envían "50" en lugar de 50 o "true" en lugar de true: se convierten
 * cuando la conversión es inequívoca. Las propiedades desconocidas se descartan.
 */

export interface ResultadoValidacion {
  ok: boolean
  valor: Record<string, unknown>
  errores: string[]
}

type Esquema = Record<string, unknown>

const MAX_PROFUNDIDAD = 8

function tipoDe(v: unknown): string {
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'array'
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number'
  return typeof v
}

function convertir(v: unknown, tipo: string): unknown {
  if (typeof v === 'string') {
    // «50 %» o «50%» (volumen, brillo): el porcentaje ya es el número que se pide
    const s = v.trim().replace(/\s*%$/, '')
    if ((tipo === 'number' || tipo === 'integer') && s !== '' && /^-?\d+([.,]\d+)?$/.test(s)) {
      const n = Number(s.replace(',', '.'))
      if (tipo === 'integer' && !Number.isInteger(n)) return v
      return n
    }
    if (tipo === 'boolean') {
      const l = s.toLowerCase()
      if (['true', 'si', 'sí', '1', 'verdadero'].includes(l)) return true
      if (['false', 'no', '0', 'falso'].includes(l)) return false
    }
    if ((tipo === 'array' || tipo === 'object') && /^[[{]/.test(s)) {
      try {
        return JSON.parse(s)
      } catch {
        return v
      }
    }
  }
  if (tipo === 'string' && (typeof v === 'number' || typeof v === 'boolean')) return String(v)
  if (tipo === 'array' && v !== undefined && v !== null && !Array.isArray(v) && typeof v !== 'object') return [v]
  return v
}

function encaja(v: unknown, tipo: string): boolean {
  const t = tipoDe(v)
  if (tipo === 'number') return t === 'number' || t === 'integer'
  return t === tipo
}

function validarValor(v: unknown, esquema: Esquema, ruta: string, errores: string[], prof: number): unknown {
  if (prof > MAX_PROFUNDIDAD) {
    errores.push(`${ruta}: estructura demasiado anidada`)
    return v
  }
  const tipos = Array.isArray(esquema['type']) ? (esquema['type'] as string[]) : typeof esquema['type'] === 'string' ? [esquema['type'] as string] : []
  let valor = v
  if (tipos.length) {
    if (!tipos.some((t) => encaja(valor, t))) {
      for (const t of tipos) {
        const c = convertir(valor, t)
        if (encaja(c, t)) {
          valor = c
          break
        }
      }
    }
    if (!tipos.some((t) => encaja(valor, t))) {
      errores.push(`${ruta}: se esperaba ${tipos.join(' o ')} y llegó ${tipoDe(v)}`)
      return valor
    }
  }
  if (typeof valor === 'number' && !Number.isFinite(valor)) errores.push(`${ruta}: número no válido`)
  if (Array.isArray(esquema['enum'])) {
    const opciones = esquema['enum'] as unknown[]
    if (!opciones.some((o) => o === valor)) {
      // tolerancia: mayúsculas/acentos distintos en enums de texto
      const norm = (x: unknown): string => String(x).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      const encontrada = typeof valor === 'string' ? opciones.find((o) => typeof o === 'string' && norm(o) === norm(valor)) : undefined
      if (encontrada !== undefined) valor = encontrada
      else errores.push(`${ruta}: debe ser uno de ${opciones.map((o) => JSON.stringify(o)).join(', ')}`)
    }
  }
  if ('const' in esquema && esquema['const'] !== valor) errores.push(`${ruta}: debe ser ${JSON.stringify(esquema['const'])}`)
  if (typeof valor === 'number') {
    if (typeof esquema['minimum'] === 'number' && valor < esquema['minimum']) errores.push(`${ruta}: mínimo ${esquema['minimum']}`)
    if (typeof esquema['maximum'] === 'number' && valor > esquema['maximum']) errores.push(`${ruta}: máximo ${esquema['maximum']}`)
  }
  if (typeof valor === 'string') {
    if (typeof esquema['minLength'] === 'number' && valor.length < esquema['minLength']) errores.push(`${ruta}: demasiado corto (mínimo ${esquema['minLength']} caracteres)`)
    if (typeof esquema['maxLength'] === 'number' && valor.length > esquema['maxLength']) errores.push(`${ruta}: demasiado largo (máximo ${esquema['maxLength']} caracteres)`)
    if (typeof esquema['pattern'] === 'string') {
      try {
        if (!new RegExp(esquema['pattern'], 'u').test(valor)) errores.push(`${ruta}: formato no válido`)
      } catch {
        /* patrón inválido en el esquema: se ignora */
      }
    }
  }
  if (Array.isArray(valor)) {
    if (typeof esquema['minItems'] === 'number' && valor.length < esquema['minItems']) errores.push(`${ruta}: al menos ${esquema['minItems']} elementos`)
    if (typeof esquema['maxItems'] === 'number' && valor.length > esquema['maxItems']) errores.push(`${ruta}: como mucho ${esquema['maxItems']} elementos`)
    const items = esquema['items']
    if (items && typeof items === 'object' && !Array.isArray(items))
      valor = valor.map((x, i) => validarValor(x, items as Esquema, `${ruta}[${i}]`, errores, prof + 1))
  }
  if (tipoDe(valor) === 'object' && esquema['properties'] && typeof esquema['properties'] === 'object') {
    valor = validarObjeto(valor as Record<string, unknown>, esquema, ruta, errores, prof + 1)
  }
  return valor
}

function validarObjeto(obj: Record<string, unknown>, esquema: Esquema, ruta: string, errores: string[], prof: number): Record<string, unknown> {
  const props = (esquema['properties'] ?? {}) as Record<string, Esquema>
  const requeridos = Array.isArray(esquema['required']) ? (esquema['required'] as string[]) : []
  const permiteExtra = esquema['additionalProperties'] !== false && Object.keys(props).length === 0
  const out: Record<string, unknown> = {}
  for (const [k, sub] of Object.entries(props)) {
    const nombre = ruta ? `${ruta}.${k}` : k
    let v = Object.prototype.hasOwnProperty.call(obj, k) ? obj[k] : undefined
    if ((v === undefined || v === null || v === '') && sub && typeof sub === 'object' && 'default' in sub) v = structuredClone(sub['default'])
    if (v === undefined || (v === null && !(Array.isArray(sub?.['type']) && (sub['type'] as string[]).includes('null')) && sub?.['type'] !== 'null')) {
      if (requeridos.includes(k)) errores.push(`${nombre}: es obligatorio`)
      continue
    }
    out[k] = sub && typeof sub === 'object' ? validarValor(v, sub, nombre, errores, prof) : v
  }
  for (const k of requeridos) if (!(k in props) && !(k in obj)) errores.push(`${ruta ? ruta + '.' : ''}${k}: es obligatorio`)
  if (permiteExtra) {
    for (const [k, v] of Object.entries(obj)) if (!(k in out)) out[k] = v
  }
  return out
}

/** Valida y normaliza los argumentos de una llamada a herramienta. */
export function validarArgumentos(esquema: { properties?: Record<string, unknown>; required?: string[] } | undefined, args: unknown): ResultadoValidacion {
  const errores: string[] = []
  let entrada: unknown = args ?? {}
  if (typeof entrada === 'string') {
    try {
      entrada = entrada.trim() ? JSON.parse(entrada) : {}
    } catch {
      return { ok: false, valor: {}, errores: ['los argumentos no son un JSON válido'] }
    }
  }
  if (tipoDe(entrada) !== 'object') return { ok: false, valor: {}, errores: ['los argumentos deben ser un objeto'] }
  const valor = validarObjeto(entrada as Record<string, unknown>, { properties: esquema?.properties ?? {}, required: esquema?.required ?? [] }, '', errores, 0)
  return { ok: errores.length === 0, valor, errores }
}

/** Sin tildes, minúsculas y con «_» en vez de espacios o guiones: «Aplicación» → «aplicacion». */
function claveNormal(k: string): string {
  return k.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/[-\s]+/g, '_')
}

/**
 * Algunos modelos escriben el nombre del argumento con tilde («aplicación») o en mayúsculas.
 * Si la clave no existe en el esquema pero coincide normalizada con una propiedad, se renombra.
 */
export function alinearClaves(esquema: unknown, args: unknown): unknown {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return args
  const props = (esquema as { properties?: Record<string, unknown> } | undefined)?.properties
  if (!props || typeof props !== 'object') return args
  const nombres = Object.keys(props)
  let cambiado = false
  const salida: Record<string, unknown> = {}
  for (const [k, valor] of Object.entries(args as Record<string, unknown>)) {
    if (k in props) {
      salida[k] = valor
      continue
    }
    const destino = nombres.find((n) => claveNormal(n) === claveNormal(k))
    if (destino && !(destino in (args as Record<string, unknown>))) {
      salida[destino] = valor
      cambiado = true
    } else salida[k] = valor
  }
  return cambiado ? salida : args
}
