/**
 * Sincronía de la autodestrucción con la voz: de cada trozo que empieza a sonar se sacan los
 * «hitos» (cinco… uno, ¡bum!, y lo que se dice después: el rearmado) y cuándo suenan dentro del
 * trozo, a partir de su duración, de la palabra que marca la voz del sistema o, si no se sabe nada,
 * de una estimación por caracteres.
 */
import type { FraseVoz } from '../voz/locutor'

export type Hito = 5 | 4 | 3 | 2 | 1 | 'bum' | 'rearme'

const NUMEROS: Record<string, 5 | 4 | 3 | 2 | 1> = { cinco: 5, cuatro: 4, tres: 3, dos: 2, uno: 1 }
/** milisegundos por carácter si no se conoce la duración (voz a ritmo normal) */
const MS_POR_CARACTER = 62
/** palabras con las que Zenpas anuncia que vuelve (tras el «¡bum!») */
const REARME = /\b(reinici\w*|restaur\w*|rearm\w*|reactiv\w*|tranquil\w*|broma|sigo aqui|volvi\w*)/
/** palabras con las que anuncia la destrucción: ahí todavía no se rearma */
const DESTRUCCION = /\b(destruid\w*|fallo|colaps\w*|perdid\w*)/

const normalizar = (t: string): string =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')

export function hitosEnFrase(f: FraseVoz, yaExploto: boolean): { hito: Hito; retrasoMs: number }[] {
  const t = normalizar(f.texto)
  if (!t.trim()) return []
  const re = /\b(cinco|cuatro|tres|dos|uno|bum|boom|pum)\b/g
  const encontrados: { hito: Hito; pos: number }[] = []
  for (let m = re.exec(t); m; m = re.exec(t)) {
    const w = m[1]!
    encontrados.push({ hito: w in NUMEROS ? NUMEROS[w]! : 'bum', pos: m.index })
  }
  const bum = encontrados.find((e) => e.hito === 'bum')
  // el rearmado llega con la frase que lo anuncia («reiniciando», «sistemas restaurados», «era broma»…);
  // mientras se dice «sistema destruido» la pantalla sigue destruida
  const rearmeEn = (desde: number): number | undefined => {
    const resto = t.slice(desde)
    const r = REARME.exec(resto)
    if (r) {
      // desde el principio de la frase que lo anuncia («Sistemas restaurados» → en «Sistemas»)
      const antes = resto.slice(0, r.index)
      const corte = Math.max(antes.lastIndexOf('.'), antes.lastIndexOf('!'), antes.lastIndexOf('?'), antes.lastIndexOf('…'))
      const letra = /[a-zñ]/.exec(antes.slice(corte + 1))
      return desde + (letra ? corte + 1 + letra.index : r.index)
    }
    if (DESTRUCCION.test(resto)) return undefined
    const letra = /[a-zñ]/.exec(resto)
    return letra ? desde + letra.index : undefined
  }
  if (bum) {
    const pos = rearmeEn(bum.pos + 4)
    if (pos !== undefined) encontrados.push({ hito: 'rearme', pos })
  } else if (yaExploto && !encontrados.length) {
    const pos = rearmeEn(0)
    if (pos !== undefined) encontrados.push({ hito: 'rearme', pos })
  }

  const largo = t.length
  const retraso = (pos: number): number => (f.duracionMs ? (pos / largo) * f.duracionMs : pos * MS_POR_CARACTER)
  if (f.indice !== undefined) {
    // voz del sistema: suena la palabra en `indice`; solo cuenta ese hito, al momento
    const aqui = encontrados.find((e) => e.hito !== 'rearme' && Math.abs(e.pos - f.indice!) <= 1)
    if (aqui) return [{ hito: aqui.hito, retrasoMs: 0 }]
    // la palabra que anuncia el rearmado (o la primera de la frase siguiente, si no hay ninguna)
    const rearme = encontrados.find((e) => e.hito === 'rearme')
    if (!yaExploto || !rearme) return []
    const marcada = REARME.test(t) ? Math.abs(rearme.pos - f.indice) <= 1 : f.indice === 0
    return marcada ? [{ hito: 'rearme', retrasoMs: 0 }] : []
  }
  return encontrados.sort((a, b) => a.pos - b.pos).map((e) => ({ hito: e.hito, retrasoMs: Math.round(retraso(e.pos)) }))
}
