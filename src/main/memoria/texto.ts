/** Normalización y tokenización de texto en español para la búsqueda léxica. */

const STOPWORDS = new Set(
  (
    'a al algo algun alguna algunas alguno algunos ante antes aqui asi aun cada como con contra cual cuales cuando ' +
    'de del desde donde dos el ella ellas ello ellos en entre era eran es esa esas ese eso esos esta estaba estado ' +
    'estan estar este esto estos fue fueron ha hace han has hasta hay la las le les lo los mas me mi mis mucho muy ' +
    'nada ni no nos nosotros o os otra otro para pero poco por porque que quien se sea ser si sin sobre su sus tal ' +
    'tambien te tener tengo ti tiene tienen todo todos tu tus un una unas uno unos usted ustedes y ya yo soy eres ' +
    'son estoy esta estas fui sido tan the and of to is are oye dime quiero puedes favor'
  ).split(/\s+/)
)

/** minúsculas, sin acentos (á→a, ü→u) pero conservando la ñ como n para tolerar teclados sin ñ */
export function normalizar(texto: string): string {
  return texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Raíz muy ligera: quita plurales y algunos sufijos frecuentes para que "gatos" encuentre "gato". */
export function raiz(palabra: string): string {
  let p = palabra
  if (p.length > 5 && p.endsWith('mente')) p = p.slice(0, -5)
  if (p.length > 4 && p.endsWith('es')) p = p.slice(0, -2)
  else if (p.length > 3 && p.endsWith('s')) p = p.slice(0, -1)
  if (p.length > 4 && /[aeo]$/.test(p)) p = p.slice(0, -1)
  return p
}

export function tokenizar(texto: string): string[] {
  return normalizar(texto)
    .split(' ')
    .filter((t) => t.length > 1 && !STOPWORDS.has(t))
    .map(raiz)
}
