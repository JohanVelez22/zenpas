/**
 * Preparación del texto para leerlo en voz alta: fuera markdown, emojis, URLs y símbolos
 * que el sintetizador leería mal; y troceo por oraciones para empezar a hablar antes.
 */

import { restaurarTildes } from './tildes'

const EMOJI =
  /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u{FE0E}\u{FE0F}\u{200D}\u{20E3}\u{E0020}-\u{E007F}]/gu

/** Dominio legible de una URL ("https://www.github.com/x" → "github.com"). */
function dominio(url: string): string {
  try {
    const conEsquema = /^[a-z]+:\/\//i.test(url) ? url : `https://${url}`
    return new URL(conEsquema).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

export function limpiarTexto(texto: string): string {
  if (!texto) return ''
  let t = texto.replace(/\r\n?/g, '\n')

  // bloques de código: no se leen
  t = t.replace(/```[\s\S]*?(```|$)/g, '\nTe dejo el código en pantalla.\n')
  // etiquetas de razonamiento de algunos modelos
  t = t.replace(/<think>[\s\S]*?(<\/think>|$)/gi, ' ')
  // imágenes y enlaces markdown
  t = t.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
  t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  // URLs sueltas → dominio
  t = t.replace(/\b(?:https?:\/\/|www\.)[^\s<>()]+/gi, (url) => {
    const final = /[.,;:!?]+$/.exec(url)?.[0] ?? ''
    return dominio(url.slice(0, url.length - final.length)) + final
  })
  // HTML
  t = t.replace(/<\/?[a-z][^>]*>/gi, ' ')
  // código en línea
  t = t.replace(/`([^`]*)`/g, '$1')
  // tablas: separadores fuera, celdas separadas por comas
  t = t.replace(/^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$/gm, '')
  t = t.replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_m, celdas: string) => celdas.split('|').map((c) => c.trim()).filter(Boolean).join(', '))
  // encabezados, citas, viñetas
  t = t.replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '')
  t = t.replace(/^[ \t]*>+[ \t]?/gm, '')
  t = t.replace(/^[ \t]*[-*+•][ \t]+(\[[ xX]\][ \t]+)?/gm, '')
  t = t.replace(/^[ \t]*[-*_]{3,}[ \t]*$/gm, '')
  // énfasis
  t = t.replace(/(\*\*|__)(.+?)\1/g, '$2')
  t = t.replace(/(^|[^\w*])\*(?!\s)([^*\n]+?)\*(?!\w)/g, '$1$2')
  t = t.replace(/(^|[^\w])_(?!\s)([^_\n]+?)_(?!\w)/g, '$1$2')
  t = t.replace(/~~(.+?)~~/g, '$1')
  // emojis y símbolos decorativos
  t = t.replace(EMOJI, '')
  t = t.replace(/[→←↑↓⇒⇐➜➔▶►✓✔✗✘★☆•·]/g, ' ')
  t = t.replace(/\s&\s/g, ' y ')
  t = t.replace(/[*#|_~^`\\]+/g, ' ')
  // cada línea termina en pausa
  t = t
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .map((l) => (/[.!?…:;,]$/.test(l) ? l : `${l}.`))
    .join(' ')
  t = t.replace(/\s+([.,;:!?…])/g, '$1').replace(/([.!?])\1+/g, '$1').replace(/\s+/g, ' ').trim()
  // si solo quedó puntuación, no hay nada que leer
  return /[\p{L}\p{N}]/u.test(t) ? restaurarTildes(t) : ''
}

/** Corta un texto largo por comas o, si no, por palabras. */
function partirLargo(texto: string, max: number): string[] {
  if (texto.length <= max) return [texto]
  const partes: string[] = []
  let resto = texto
  while (resto.length > max) {
    let corte = resto.lastIndexOf(', ', max)
    if (corte < max * 0.4) corte = resto.lastIndexOf(' ', max)
    if (corte <= 0) corte = max
    partes.push(resto.slice(0, corte + 1).trim())
    resto = resto.slice(corte + 1).trim()
  }
  if (resto) partes.push(resto)
  return partes
}

const CUENTA = /^(?:¡\s*)?(?:cinco|cuatro|tres|dos|uno|bum|boom|pum)\s*[.!…]*$/iu

/**
 * Divide en oraciones de como mucho `max` caracteres; une fragmentos muy cortos
 * (< `min`) con el siguiente para no producir pausas raras.
 */
export function trocearOraciones(texto: string, max = 220, min = 25): string[] {
  const limpio = texto.replace(/\s+/g, ' ').trim()
  if (!limpio) return []
  // fin de oración: . ! ? … seguido de espacio (sin cortar números como 3.5 ni abreviaturas de una letra)
  const oraciones = limpio.split(/(?<=[.!?…])\s+(?=[¿¡"«(\p{Lu}\p{N}])/u)
  const resultado: string[] = []
  let acumulado = ''
  for (const o of oraciones.flatMap((x) => partirLargo(x, max))) {
    // cuenta regresiva («Cinco. Cuatro. … ¡Bum!»): cada número va solo, para que suene y se vea a la vez
    if (CUENTA.test(o)) {
      if (acumulado) resultado.push(acumulado)
      resultado.push(o)
      acumulado = ''
      continue
    }
    const candidato = acumulado ? `${acumulado} ${o}` : o
    if (acumulado && candidato.length > max) {
      resultado.push(acumulado)
      acumulado = o
    } else acumulado = candidato
    if (acumulado.length >= min) {
      resultado.push(acumulado)
      acumulado = ''
    }
  }
  if (acumulado) {
    const ultimo = resultado[resultado.length - 1]
    if (ultimo && ultimo.length + acumulado.length + 1 <= max) resultado[resultado.length - 1] = `${ultimo} ${acumulado}`
    else resultado.push(acumulado)
  }
  return resultado
}

/**
 * Agrupa oraciones para la síntesis en la nube: el primer trozo corto (empieza a sonar antes)
 * y el resto más largos (menos peticiones).
 */
export function agruparTrozos(oraciones: string[], primero = 160, resto = 600): string[] {
  const grupos: string[] = []
  let actual = ''
  for (const o of oraciones) {
    const limite = grupos.length === 0 ? primero : resto
    if (actual && actual.length + o.length + 1 > limite) {
      grupos.push(actual)
      actual = o
    } else actual = actual ? `${actual} ${o}` : o
    if (grupos.length === 0 && actual.length >= primero) {
      grupos.push(actual)
      actual = ''
    }
  }
  if (actual) grupos.push(actual)
  return grupos
}
