/**
 * Arreglos de lo que Whisper oye mal en órdenes cortas, y qué órdenes son inofensivas.
 *
 * Casos reales (PC de Johan, con «Back in Black» sonando): «pausa Iron Man» → «Boussa, Iron Man»,
 * «Bousa Iron Man», «Bowser Iron Man», «pausalones»; «minimízate» → «minimí satis», «Mini Misa»;
 * «autodestrúyete» → «Autos, trúdientes».
 *
 * Inofensivas: pausar, reanudar, saltar canción, volumen, silencio. Con la huella de voz activa y la
 * música alta, la voz se mezcla con la canción y la huella rechazaba hasta «pausa»: estas órdenes se
 * aceptan aunque la huella no reconozca la voz (lo peor que puede pasar es que se pare la música).
 */

/** minúsculas, sin tildes ni signos */
function plano(texto: string): string {
  return texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[¿?¡!.,;:«»"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const ARREGLOS: [RegExp, string][] = [
  // «pausa» mal oído al principio de la frase
  [/^(?:b|p)ou?s+a\b|^bowser\b|^pausa\w+\b|^posa\b|^bausa\b|^pause\b/, 'pausa'],
  [/^mini ?m[ií] ?(?:satis|sate|zate)\b|^mini misa\b|^minimisate\b/, 'minimizate'],
  [/^autos? ?tru\w*\b|^auto destru\w*\b/, 'autodestruyete']
]

/** Corrige al principio de una orden lo que Whisper suele oír mal (texto ya sin la palabra de activación). */
export function corregirOrdenOida(texto: string): string {
  const p = plano(texto)
  for (const [re, bien] of ARREGLOS) if (re.test(p)) return p.replace(re, bien)
  return texto
}

const SALUDO = /^(?:(?:oye|hey|ey|ok|zenpas|sempas|sampas|senpas|sampass|por favor)\s+)+/
const MUSICA = String.raw`(?:musica|cancion|video|tema|reproduccion|spotify|youtube|(?:modo )?(?:i|ai|ay)ron ?man|back in black|ac ?dc)`
const OBJETO = String.raw`(?: (?:la|el|esa|esta|ese|este|mi))?(?: ${MUSICA})?(?: (?:de|del|en) ${MUSICA})?`
const INOFENSIVA = new RegExp(
  String.raw`^(?:` +
    String.raw`(?:pausa|pausar|pausala|pausalo|pon pausa|para|parala|paralo|deten|detenla|detente|stop|reanuda|reanudar|continua|play|dale play|quita la pausa)${OBJETO}` +
    String.raw`|(?:siguiente|la siguiente|anterior|la anterior)(?: cancion)?|(?:pasa|salta|otra|cambia)(?: la)? cancion` +
    String.raw`|(?:sube|subele|baja|bajale)(?: el| un poco el| un poco)? (?:volumen|sonido)(?: (?:un poco|mas|al? \d{1,3}(?: ?%| por ?ciento)?))?` +
    String.raw`|silencio|silencia|mute|quita el sonido` +
    String.raw`)(?: por favor| porfa| gracias)?$`
)

/** ¿Es una orden de música o volumen que puede pasar aunque la huella de voz no reconozca al hablante? */
export function esOrdenInofensiva(texto: string): boolean {
  const p = plano(corregirOrdenOida(plano(texto).replace(SALUDO, ''))).replace(SALUDO, '')
  return p.length > 0 && p.length <= 60 && INOFENSIVA.test(p)
}
