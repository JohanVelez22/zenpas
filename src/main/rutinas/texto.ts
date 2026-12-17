/**
 * Normalización y coincidencia difusa de frases de activación de rutinas.
 *
 * La idea: el usuario dice cosas como «buenos días, Zenpas», «activa el modo trabajo» o «modo trabajos»
 * (error del reconocedor de voz). Se quitan acentos y signos, se descartan las palabras de relleno
 * (verbos de activación, artículos, el nombre del asistente) y se compara con cada frase:
 *   - igualdad exacta → 1;
 *   - similitud de edición sobre la frase completa (tolera errores de transcripción);
 *   - la frase aparece entera dentro del texto → la puntuación baja con las palabras sobrantes.
 */

/** minúsculas, sin acentos ni signos, espacios simples */
export function normalizar(texto: string): string {
  return String(texto ?? '')
    .toLocaleLowerCase('es')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** Palabras que no aportan a la identificación de la rutina. */
const RELLENO = new Set([
  'activa',
  'activar',
  'activame',
  'actives',
  'inicia',
  'iniciar',
  'iniciame',
  'empieza',
  'empezar',
  'comienza',
  'comenzar',
  'ejecuta',
  'ejecutar',
  'ejecutame',
  'lanza',
  'lanzar',
  'corre',
  'pon',
  'ponme',
  'poner',
  'entra',
  'entrar',
  'cambia',
  'pasa',
  'rutina',
  'la',
  'el',
  'en',
  'al',
  'a',
  'por',
  'favor',
  'porfa',
  'porfavor',
  'oye',
  'hey',
  'ey',
  'ok',
  'okay',
  'vale',
  'venga',
  'zenpas',
  'jarvis',
  'please'
])

export function tokens(texto: string, extraRelleno: Iterable<string> = []): string[] {
  const relleno = new Set([...RELLENO, ...[...extraRelleno].flatMap((x) => normalizar(x).split(' ')).filter(Boolean)])
  const todos = normalizar(texto).split(' ').filter(Boolean)
  const utiles = todos.filter((t) => !relleno.has(t))
  // si todo era relleno (p. ej. una rutina llamada «Ponme»), se conserva el texto completo
  return utiles.length ? utiles : todos
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  if (!a.length) return b.length
  if (!b.length) return a.length
  let previa = Array.from({ length: b.length + 1 }, (_, i) => i)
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

/** similitud 0..1 basada en distancia de edición */
export function similitud(a: string, b: string): number {
  const max = Math.max(a.length, b.length)
  if (!max) return 1
  return 1 - levenshtein(a, b) / max
}

/** dos palabras «son la misma» admitiendo un error de transcripción en las largas */
function mismaPalabra(a: string, b: string): boolean {
  if (a === b) return true
  const len = Math.min(a.length, b.length)
  if (len < 4) return false
  const d = levenshtein(a, b)
  return d <= 1 || (len >= 8 && d <= 2)
}

/**
 * Puntuación 0..1 de cuánto se parece el texto dicho a una frase de activación.
 * `extraRelleno`: nombre del asistente y palabras de activación configuradas.
 */
export function puntuarFrase(texto: string, frase: string, extraRelleno: Iterable<string> = []): number {
  const extra = [...extraRelleno]
  const t = tokens(texto, extra)
  const f = tokens(frase, extra)
  if (!t.length || !f.length) return 0
  const tj = t.join(' ')
  const fj = f.join(' ')
  if (tj === fj) return 1
  let mejor = 0
  // frase completa con errores leves (solo si ambas tienen una longitud parecida)
  const sim = similitud(tj, fj)
  if (sim >= 0.8) mejor = sim * 0.98
  // la frase aparece entera dentro de lo dicho
  if (f.length <= t.length) {
    for (let i = 0; i + f.length <= t.length; i++) {
      if (f.every((p, k) => mismaPalabra(t[i + k]!, p))) {
        mejor = Math.max(mejor, 0.5 + 0.5 * (f.length / t.length))
        break
      }
    }
  }
  return Math.min(1, mejor)
}
