/** Prefijos de país y normalización de teléfonos para los contactos. */

export interface Pais {
  /** prefijo sin «+», p. ej. 57 */
  codigo: string
  nombre: string
}

/** Países hispanohablantes (y +1 compartido), ordenados por nombre. Colombia es el predeterminado. */
export const PAISES: Pais[] = [
  { codigo: '54', nombre: 'Argentina' },
  { codigo: '591', nombre: 'Bolivia' },
  { codigo: '56', nombre: 'Chile' },
  { codigo: '57', nombre: 'Colombia' },
  { codigo: '506', nombre: 'Costa Rica' },
  { codigo: '53', nombre: 'Cuba' },
  { codigo: '593', nombre: 'Ecuador' },
  { codigo: '503', nombre: 'El Salvador' },
  { codigo: '34', nombre: 'España' },
  { codigo: '1', nombre: 'EE. UU., P. Rico y R. Dominicana' },
  { codigo: '502', nombre: 'Guatemala' },
  { codigo: '240', nombre: 'Guinea Ecuatorial' },
  { codigo: '504', nombre: 'Honduras' },
  { codigo: '52', nombre: 'México' },
  { codigo: '505', nombre: 'Nicaragua' },
  { codigo: '507', nombre: 'Panamá' },
  { codigo: '595', nombre: 'Paraguay' },
  { codigo: '51', nombre: 'Perú' },
  { codigo: '598', nombre: 'Uruguay' },
  { codigo: '58', nombre: 'Venezuela' }
]

export const PREFIJO_PREDETERMINADO = '57'

export function nombrePais(codigo: string): string {
  return PAISES.find((p) => p.codigo === codigo)?.nombre ?? `+${codigo}`
}

/** Opciones para un <Selector>: «Colombia (+57)». Incluye el código actual aunque no esté en la lista. */
export function opcionesPaises(actual?: string): { valor: string; texto: string }[] {
  const lista = PAISES.map((p) => ({ valor: p.codigo, texto: `${p.nombre} (+${p.codigo})` }))
  if (actual && !PAISES.some((p) => p.codigo === actual)) lista.unshift({ valor: actual, texto: `Otro (+${actual})` })
  return lista
}

const soloDigitos = (s: string): string => s.replace(/\D+/g, '')

/**
 * Convierte lo que escribe el usuario en formato internacional sin espacios (+573001234567).
 * - «+34 600 11 22 33» o «0034…» se respetan.
 * - Un número local («300 123 4567») recibe el prefijo por defecto.
 * Devuelve '' si no hay dígitos.
 */
export function normalizarTelefono(entrada: string, prefijo: string = PREFIJO_PREDETERMINADO): string {
  const t = entrada.trim()
  if (!t) return ''
  if (t.startsWith('+')) {
    const d = soloDigitos(t)
    return d ? `+${d}` : ''
  }
  let d = soloDigitos(t)
  if (!d) return ''
  if (d.startsWith('00')) return `+${d.slice(2)}`
  const p = soloDigitos(prefijo) || PREFIJO_PREDETERMINADO
  // si ya empieza por el prefijo y es largo, el usuario lo escribió sin «+»
  if (d.startsWith(p) && d.length >= p.length + 9) return `+${d}`
  d = d.replace(/^0+/, '')
  return `+${p}${d}`
}

/** Separa un teléfono internacional en prefijo conocido y número local (para el formulario). */
export function separarTelefono(telefono: string | undefined, prefijoPorDefecto: string = PREFIJO_PREDETERMINADO): { prefijo: string; numero: string } {
  const t = (telefono ?? '').trim()
  if (!t.startsWith('+')) return { prefijo: prefijoPorDefecto, numero: t }
  const d = soloDigitos(t)
  // prefijo conocido más largo que encaje (593 antes que 59…)
  const candidatos = PAISES.map((p) => p.codigo).sort((a, b) => b.length - a.length)
  const preferido = prefijoPorDefecto && d.startsWith(prefijoPorDefecto) ? prefijoPorDefecto : candidatos.find((c) => d.startsWith(c))
  if (!preferido) return { prefijo: prefijoPorDefecto, numero: t }
  return { prefijo: preferido, numero: d.slice(preferido.length) }
}

/** «+573001234567» → «+57 300 123 4567» (agrupación sencilla para leerlo mejor). */
export function formatoTelefono(telefono: string | undefined): string {
  if (!telefono) return ''
  const { prefijo, numero } = separarTelefono(telefono, '')
  if (!telefono.startsWith('+') || !prefijo) return telefono
  const n = numero
  const grupos = n.length === 10 ? [n.slice(0, 3), n.slice(3, 6), n.slice(6)] : n.length === 9 ? [n.slice(0, 3), n.slice(3, 6), n.slice(6)] : n.match(/.{1,3}/g) ?? [n]
  return `+${prefijo} ${grupos.join(' ')}`
}

/** Iniciales para el avatar: «Carlos Trabajo» → «CT», «Mamá» → «MA». */
export function iniciales(nombre: string): string {
  const partes = nombre.trim().split(/\s+/).filter(Boolean)
  if (!partes.length) return '?'
  if (partes.length === 1) return partes[0].slice(0, 2).toLocaleUpperCase('es')
  return (partes[0][0] + partes[1][0]).toLocaleUpperCase('es')
}
