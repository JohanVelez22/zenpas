/**
 * Normalización de números de teléfono a formato internacional E.164 (+573001234567).
 *
 * No pretende ser libphonenumber: cubre bien los países hispanohablantes y los más habituales con una
 * tabla de longitudes nacionales, y para el resto aplica reglas genéricas de E.164 (8 a 15 dígitos).
 *
 * Reglas:
 * - Se aceptan espacios, guiones, puntos, barras y paréntesis como separadores. Cualquier letra se rechaza.
 * - "+57 300…" y "0057 300…" son internacionales y se respetan tal cual.
 * - Sin prefijo se usa el país por defecto (ajuste `defaultCountryCode`, p. ej. "57"). Si el número ya
 *   empieza por ese código y la longitud restante es la de un número nacional, se entiende que el
 *   usuario lo escribió con el código pero sin "+" ("573001234567").
 * - Se quita el prefijo troncal nacional "0" (p. ej. "0 11 1234 5678" en Argentina), salvo en Italia,
 *   donde el 0 forma parte del número.
 */

/** Longitudes válidas del número nacional (sin código de país) por código de país */
const LONGITUD_NACIONAL: Record<string, number[]> = {
  '1': [10], // EE. UU., Canadá, República Dominicana, Puerto Rico…
  '34': [9], // España
  '51': [8, 9], // Perú (fijos de Lima 8 con área, móviles 9)
  '52': [10], // México
  '53': [8], // Cuba
  '54': [10, 11], // Argentina (11 con el 9 de móviles)
  '55': [10, 11], // Brasil
  '56': [9], // Chile
  '57': [10], // Colombia (móviles 3xx y fijos 60x desde 2021)
  '58': [10], // Venezuela
  '502': [8], // Guatemala
  '503': [8], // El Salvador
  '504': [8], // Honduras
  '505': [8], // Nicaragua
  '506': [8], // Costa Rica
  '507': [7, 8], // Panamá
  '591': [8], // Bolivia
  '593': [8, 9], // Ecuador
  '595': [9], // Paraguay
  '598': [8], // Uruguay
  '33': [9], // Francia
  '44': [10], // Reino Unido
  '49': [6, 7, 8, 9, 10, 11], // Alemania
  '39': [6, 7, 8, 9, 10, 11], // Italia
  '351': [9] // Portugal
}

/** Códigos de país conocidos (para separar el prefijo al mostrar el número) */
const CODIGOS_CONOCIDOS = Object.keys(LONGITUD_NACIONAL).sort((a, b) => b.length - a.length)

/** Caracteres permitidos en un teléfono escrito por una persona */
const PERMITIDOS = /^[+\d\s\-().\/]+$/

export class ErrorTelefono extends Error {
  constructor(mensaje: string) {
    super(mensaje)
    this.name = 'ErrorTelefono'
  }
}

/** Deja solo los dígitos de un código de país ("+57" → "57"). Devuelve '' si no es válido. */
export function limpiarCodigoPais(codigo: string | undefined | null): string {
  const d = String(codigo ?? '').replace(/\D/g, '')
  return /^[1-9]\d{0,2}$/.test(d) ? d : ''
}

/** ¿El texto parece un número de teléfono (y no un nombre)? */
export function pareceTelefono(texto: string): boolean {
  const t = String(texto ?? '').trim()
  if (!t || !PERMITIDOS.test(t)) return false
  return t.replace(/\D/g, '').length >= 7
}

/**
 * Convierte un teléfono escrito libremente en E.164 (+<código><número>).
 * Lanza ErrorTelefono con un mensaje en español si no es válido.
 */
export function normalizarTelefono(entrada: string, codigoPaisPorDefecto?: string): string {
  const original = String(entrada ?? '').trim()
  if (!original) throw new ErrorTelefono('El teléfono está vacío.')
  if (!PERMITIDOS.test(original)) throw new ErrorTelefono(`«${original.slice(0, 40)}» no es un teléfono válido: solo puede tener números, espacios, guiones, paréntesis y un + inicial.`)
  if (original.indexOf('+') > 0 || (original.match(/\+/g)?.length ?? 0) > 1) throw new ErrorTelefono('El signo + solo puede ir al principio del teléfono.')

  let digitos = original.replace(/\D/g, '')
  let internacional = original.startsWith('+')
  if (!internacional && digitos.startsWith('00')) {
    internacional = true
    digitos = digitos.slice(2)
  }

  if (internacional) return validarE164(digitos)

  const cc = limpiarCodigoPais(codigoPaisPorDefecto)
  if (!cc) throw new ErrorTelefono('El número no tiene prefijo de país y no hay un país por defecto configurado. Escríbelo con + y el código de país (p. ej. +57).')

  // prefijo troncal nacional ("0"), salvo en Italia donde forma parte del número
  if (cc !== '39') digitos = digitos.replace(/^0+/, '')
  const longitudes = LONGITUD_NACIONAL[cc]

  // ¿ya venía con el código de país pero sin "+"?
  if (digitos.startsWith(cc)) {
    const resto = digitos.length - cc.length
    const encajaComoInternacional = longitudes ? longitudes.includes(resto) && !longitudes.includes(digitos.length) : resto >= 7 && digitos.length >= 10
    if (encajaComoInternacional) return validarE164(digitos)
  }
  if (longitudes && !longitudes.includes(digitos.length)) {
    const esperadas = longitudes.length === 1 ? `${longitudes[0]} dígitos` : `entre ${Math.min(...longitudes)} y ${Math.max(...longitudes)} dígitos`
    throw new ErrorTelefono(
      `El número ${original} no parece válido para +${cc} (se esperaban ${esperadas} sin el prefijo). Si es de otro país, escríbelo con + y su código.`
    )
  }
  return validarE164(cc + digitos)
}

function validarE164(digitos: string): string {
  if (!/^[1-9]\d{7,14}$/.test(digitos)) throw new ErrorTelefono('El teléfono debe tener entre 8 y 15 dígitos incluyendo el código de país.')
  return `+${digitos}`
}

/** Versión que no lanza: devuelve null si no es válido. */
export function intentarNormalizarTelefono(entrada: string, codigoPaisPorDefecto?: string): string | null {
  try {
    return normalizarTelefono(entrada, codigoPaisPorDefecto)
  } catch {
    return null
  }
}

/** Dígitos sin "+" (formato que piden whatsapp://send y tg://resolve) */
export function digitosTelefono(e164: string): string {
  return String(e164 ?? '').replace(/\D/g, '')
}

/** Formato legible para mostrar: "+57 300 123 4567". */
export function formatearTelefono(e164: string): string {
  const d = digitosTelefono(e164)
  if (!d) return String(e164 ?? '')
  const cc = CODIGOS_CONOCIDOS.find((c) => d.startsWith(c) && (LONGITUD_NACIONAL[c] ?? []).includes(d.length - c.length))
  if (!cc) return `+${d}`
  const n = d.slice(cc.length)
  let grupos: string[]
  if (n.length === 10) grupos = [n.slice(0, 3), n.slice(3, 6), n.slice(6)]
  else if (n.length === 9) grupos = [n.slice(0, 3), n.slice(3, 6), n.slice(6)]
  else if (n.length === 8) grupos = [n.slice(0, 4), n.slice(4)]
  else grupos = n.match(/.{1,3}/g) ?? [n]
  return `+${cc} ${grupos.join(' ')}`
}
