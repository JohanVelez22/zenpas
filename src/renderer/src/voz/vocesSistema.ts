/**
 * Selección de la mejor voz del sistema (speechSynthesis). En Windows aparecen voces SAPI
 * ("Microsoft Sabina - Spanish (Mexico)") y voces neuronales "Online (Natural)"
 * ("Microsoft Dalia Online (Natural) - Spanish (Mexico)"), mucho mejores.
 */

/** Subconjunto de SpeechSynthesisVoice que necesitamos (facilita los tests). */
export interface VozSistema {
  name: string
  lang: string
  voiceURI: string
  localService: boolean
  default?: boolean
}

const PRIORIDAD_REGION: Record<string, number> = {
  'es-mx': 30,
  'es-co': 28,
  'es-us': 26,
  'es-419': 24,
  'es-es': 20
}

/** "es_MX" → "es-mx" */
export function normalizarIdioma(lang: string): string {
  return (lang || '').replace(/_/g, '-').toLowerCase()
}

/** Puntuación de una voz para el idioma pedido (−Infinity si no es de ese idioma). */
export function puntuarVoz(v: VozSistema, idioma = 'es'): number {
  const lang = normalizarIdioma(v.lang)
  const base = normalizarIdioma(idioma).split('-')[0] || 'es'
  if (lang !== base && !lang.startsWith(`${base}-`)) return -Infinity
  const nombre = v.name.toLowerCase()
  let p = 0
  if (nombre.includes('natural')) p += 100
  if (nombre.includes('online')) p += 60
  if (nombre.includes('neural')) p += 80
  if (nombre.includes('google')) p += 30
  if (nombre.includes('desktop')) p -= 10 // voces SAPI antiguas
  // región preferida: si piden una concreta (es-MX) va primero
  const pedido = normalizarIdioma(idioma)
  if (pedido.includes('-') && lang === pedido) p += 40
  p += PRIORIDAD_REGION[lang] ?? 10
  if (v.localService) p += 2
  return p
}

/**
 * Elige la voz: la preferida (por voiceURI o nombre exacto, o nombre parcial) si existe;
 * si no, la de mayor puntuación para el idioma; si no hay del idioma, la predeterminada.
 */
export function elegirVoz<T extends VozSistema>(voces: readonly T[], preferida: string, idioma = 'es'): T | null {
  if (!voces.length) return null
  const pref = preferida.trim().toLowerCase()
  if (pref) {
    const exacta = voces.find((v) => v.voiceURI.toLowerCase() === pref || v.name.toLowerCase() === pref)
    if (exacta) return exacta
    const parcial = voces.find((v) => v.name.toLowerCase().includes(pref))
    if (parcial) return parcial
  }
  let mejor: T | null = null
  let mejorP = -Infinity
  for (const v of voces) {
    const p = puntuarVoz(v, idioma)
    if (p > mejorP) {
      mejor = v
      mejorP = p
    }
  }
  if (mejor && mejorP > -Infinity) return mejor
  return voces.find((v) => v.default) ?? voces[0] ?? null
}

/** Lista para la interfaz, ordenada: primero las del idioma y mejores. */
export function listarVoces(voces: readonly VozSistema[], idioma = 'es'): { id: string; nombre: string; idioma: string }[] {
  return [...voces]
    .sort((a, b) => {
      const pa = puntuarVoz(a, idioma)
      const pb = puntuarVoz(b, idioma)
      if (pa !== pb) return pb === -Infinity ? -1 : pa === -Infinity ? 1 : pb - pa
      return a.name.localeCompare(b.name)
    })
    .map((v) => ({ id: v.voiceURI || v.name, nombre: v.name, idioma: v.lang }))
}
