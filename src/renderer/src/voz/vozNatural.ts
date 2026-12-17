/**
 * Convierte el texto de una respuesta en algo que suene natural al leerlo en voz alta (español).
 *
 * Los motores de voz leen tal cual lo que reciben: «05:21» sonaba «cero cinco dos puntos veintiuno»,
 * «24 °C» como «veinticuatro grado ce», «3.490,52 COP» como cifras sueltas y siglas, y los emojis
 * por su nombre. Aquí se pasa todo a palabras: horas («las cinco y veintiuno de la mañana»), fechas,
 * monedas, unidades, porcentajes y números. El texto que se muestra en pantalla no cambia.
 */

const UNIDADES = ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte', 'veintiuno', 'veintidós', 'veintitrés', 'veinticuatro', 'veinticinco', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve']
const DECENAS = ['', '', 'veinte', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa']
const CENTENAS = ['', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos']
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

function menorDeMil(n: number): string {
  if (n < 30) return UNIDADES[n]!
  if (n < 100) {
    const d = Math.floor(n / 10)
    const u = n % 10
    return u ? `${DECENAS[d]} y ${UNIDADES[u]}` : DECENAS[d]!
  }
  if (n === 100) return 'cien'
  const c = Math.floor(n / 100)
  const r = n % 100
  return r ? `${CENTENAS[c]} ${menorDeMil(r)}` : CENTENAS[c]!
}

/** «uno» → «un» delante de un sustantivo o de «mil»/«millones» (veintiún mil, un millón) */
const apocopar = (s: string): string => s.replace(/veintiuno$/, 'veintiún').replace(/uno$/, 'un')

/** Entero no negativo a palabras (hasta billones). */
export function enteroALetras(n: number): string {
  if (!Number.isFinite(n)) return String(n)
  n = Math.floor(Math.abs(n))
  if (n < 1000) return menorDeMil(n)
  if (n < 1_000_000) {
    const miles = Math.floor(n / 1000)
    const r = n % 1000
    const m = miles === 1 ? 'mil' : `${apocopar(menorDeMil(miles))} mil`
    return r ? `${m} ${menorDeMil(r)}` : m
  }
  if (n < 1_000_000_000_000) {
    const mill = Math.floor(n / 1_000_000)
    const r = n % 1_000_000
    const m = mill === 1 ? 'un millón' : `${apocopar(enteroALetras(mill))} millones`
    return r ? `${m} ${enteroALetras(r)}` : m
  }
  const bill = Math.floor(n / 1_000_000_000_000)
  const r = n % 1_000_000_000_000
  const b = bill === 1 ? 'un billón' : `${apocopar(enteroALetras(bill))} billones`
  return r ? `${b} ${enteroALetras(r)}` : b
}

/** Número (con signo y decimales) a palabras: «-3,5» → «menos tres coma cinco». */
export function numeroALetras(entero: string, decimales = '', negativo = false): string {
  const n = Number(entero)
  let s = enteroALetras(n)
  if (decimales) {
    // «coma cincuenta y dos» (hasta 2 cifras); si son más, cifra a cifra
    const d = decimales.replace(/0+$/, '')
    if (d) s += ` coma ${d.length <= 2 && !d.startsWith('0') ? enteroALetras(Number(d)) : [...d].map((c) => UNIDADES[Number(c)]).join(' ')}`
  }
  return negativo ? `menos ${s}` : s
}

/** «3.490,52» / «3,490.52» / «3490.5» / «12 000» → { entero, decimales } (convención de Colombia primero). */
function partirNumero(t: string): { entero: string; decimales: string } {
  const s = t.replace(/[\s  ]/g, '')
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) {
    const [e, d = ''] = s.split(',')
    return { entero: e!.replace(/\./g, ''), decimales: d }
  }
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) {
    const [e, d = ''] = s.split('.')
    return { entero: e!.replace(/,/g, ''), decimales: d }
  }
  const m = /^(\d+)(?:[.,](\d+))?$/.exec(s)
  return m ? { entero: m[1]!, decimales: m[2] ?? '' } : { entero: s.replace(/\D/g, '') || '0', decimales: '' }
}

const NUM = String.raw`\d{1,3}(?:[.,   ]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?`

/** Importe de dinero: «tres mil cuatrocientos noventa con cincuenta y dos», «treinta y un» (delante de «pesos»). */
function hablarDinero(t: string, negativo = false): string {
  const { entero, centavos } = partesDinero(t, negativo)
  return centavos ? `${entero} con ${centavos}` : entero
}

function partesDinero(t: string, negativo = false): { entero: string; centavos: string } {
  const { entero, decimales } = partirNumero(t)
  const e = apocopar(enteroALetras(Number(entero)))
  const d = decimales.slice(0, 2).padEnd(2, '0')
  return { entero: negativo ? `menos ${e}` : e, centavos: decimales && Number(d) > 0 ? apocopar(enteroALetras(Number(d))) : '' }
}

/** «treinta y un pesos con cincuenta centavos»: la moneda va detrás de la parte entera */
function dineroConMoneda(n: string, negativo: boolean, moneda: string): string {
  const { entero, centavos } = partesDinero(n, negativo)
  return centavos ? `${entero} ${moneda} con ${centavos} ${/^libra/.test(moneda) ? 'peniques' : /^euro/.test(moneda) ? 'céntimos' : 'centavos'}` : `${entero} ${moneda}`
}

function hablarNumero(t: string, negativo = false): string {
  const { entero, decimales } = partirNumero(t)
  return numeroALetras(entero, decimales, negativo)
}

/** «5:21» → «las cinco y veintiuno de la mañana»; «17:00» → «las cinco de la tarde» */
export function horaALetras(h: number, m: number, conArticulo = true): string {
  const franja = h === 0 && m === 0 ? 'de la medianoche' : h < 5 ? 'de la madrugada' : h < 12 ? 'de la mañana' : h === 12 && m === 0 ? 'del mediodía' : h < 19 ? 'de la tarde' : 'de la noche'
  const h12 = h % 12 === 0 ? 12 : h % 12
  const art = conArticulo ? (h12 === 1 ? 'la ' : 'las ') : ''
  const horaTxt = h12 === 1 ? 'una' : enteroALetras(h12)
  let minTxt = ''
  if (m === 15) minTxt = ' y cuarto'
  else if (m === 30) minTxt = ' y media'
  else if (m > 0) minTxt = ` y ${enteroALetras(m)}`
  return `${art}${horaTxt}${minTxt} ${franja}`
}

const MONEDAS: Record<string, [string, string]> = {
  COP: ['peso colombiano', 'pesos colombianos'],
  USD: ['dólar', 'dólares'],
  EUR: ['euro', 'euros'],
  MXN: ['peso mexicano', 'pesos mexicanos'],
  ARS: ['peso argentino', 'pesos argentinos'],
  CLP: ['peso chileno', 'pesos chilenos'],
  PEN: ['sol', 'soles'],
  BRL: ['real', 'reales'],
  GBP: ['libra', 'libras'],
  JPY: ['yen', 'yenes'],
  BTC: ['bitcoin', 'bitcoins'],
  ETH: ['ether', 'ethers']
}

const UNIDADES_MEDIDA: [RegExp, string, string][] = [
  [/^°\s?C$|^ºC$|^℃$/i, 'grado', 'grados'],
  [/^°\s?F$/i, 'grado Fahrenheit', 'grados Fahrenheit'],
  [/^°$|^º$/, 'grado', 'grados'],
  [/^km\/h$/i, 'kilómetro por hora', 'kilómetros por hora'],
  [/^m\/s$/i, 'metro por segundo', 'metros por segundo'],
  [/^km$/i, 'kilómetro', 'kilómetros'],
  [/^mm$/i, 'milímetro', 'milímetros'],
  [/^cm$/i, 'centímetro', 'centímetros'],
  [/^m$/, 'metro', 'metros'],
  [/^kg$/i, 'kilo', 'kilos'],
  [/^g$/, 'gramo', 'gramos'],
  [/^GB$/, 'gigabyte', 'gigas'],
  [/^MB$/, 'megabyte', 'megas'],
  [/^TB$/, 'terabyte', 'teras'],
  [/^h$/, 'hora', 'horas'],
  [/^min$/i, 'minuto', 'minutos'],
  [/^s$/, 'segundo', 'segundos'],
  [/^ms$/, 'milisegundo', 'milisegundos'],
  [/^hPa$/i, 'hectopascal', 'hectopascales']
]

const esUno = (t: string): boolean => partirNumero(t).entero === '1' && !partirNumero(t).decimales

/** Texto ya sin Markdown (ver textoParaVoz) → texto natural para la voz. */
export function naturalizarParaVoz(texto: string): string {
  let s = texto

  // emojis y pictogramas (no se leen)
  s = s.replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}️‍]/gu, '')

  // fechas ISO: 2026-12-09 → 9 de diciembre de 2026
  s = s.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (t, a: string, me: string, d: string) => {
    const mes = MESES[Number(me) - 1]
    return mes ? `${Number(d) === 1 ? 'primero' : enteroALetras(Number(d))} de ${mes} de ${enteroALetras(Number(a))}` : t
  })
  // «9 de diciembre de 2026», «1 de enero»: día y año en palabras
  s = s.replace(new RegExp(String.raw`\b(\d{1,2}) de (${MESES.join('|')})(?: (?:de|del) (\d{4}))?`, 'gi'), (_t, d: string, mes: string, a?: string) => {
    const dia = Number(d) === 1 ? 'primero' : enteroALetras(Number(d))
    return `${dia} de ${mes}${a ? ` de ${enteroALetras(Number(a))}` : ''}`
  })

  // horas: «son las 05:21», «a las 17:00 h», «5:21 p. m.»
  s = s.replace(/\b(?:(son|es)\s+)?(?:(las|la|a las|a la)\s+)?([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?\s*(a\.?\s?m\.?|p\.?\s?m\.?|h\b|hrs?\b|(?:de la (?:mañana|tarde|noche|madrugada)|del mediodía|de la medianoche)\b)?/gi, (_t, verbo: string | undefined, art: string | undefined, hh: string, mm: string, sufijo: string | undefined) => {
    let h = Number(hh)
    const m = Number(mm)
    // «5:56 de la tarde»: la franja ya viene escrita, no se repite
    const franjaEscrita = sufijo && /^de/i.test(sufijo) ? sufijo.toLowerCase() : ''
    if (franjaEscrita && /tarde|noche/.test(franjaEscrita) && h < 12) h += 12
    if (sufijo && !franjaEscrita && /^p/i.test(sufijo) && h < 12) h += 12
    if (sufijo && !franjaEscrita && /^a/i.test(sufijo) && h === 12) h = 0
    const h12 = h % 12 === 0 ? 12 : h % 12
    const cuerpo = franjaEscrita ? horaALetras(h, m, false).replace(/ (de la|del) [\p{L}]+$/u, ` ${franjaEscrita}`) : horaALetras(h, m, false)
    const articulo = h12 === 1 ? 'la' : 'las'
    if (verbo && art?.startsWith('a ')) return `${verbo} a ${articulo} ${cuerpo}`
    if (verbo) {
      const v = h12 === 1 ? 'es' : 'son'
      return `${/^[A-Z]/.test(verbo) ? v[0]!.toUpperCase() + v.slice(1) : v} ${articulo} ${cuerpo}`
    }
    if (art) return `${art.startsWith('a ') ? 'a ' : ''}${articulo} ${cuerpo}`
    return `${articulo} ${cuerpo}`
  })

  // monedas con símbolo delante: $3.490,52 / US$ 10 / € 5
  s = s.replace(new RegExp(String.raw`(US\$|\$|€|£)\s?(-)?(${NUM})`, 'g'), (_t, sim: string, neg: string | undefined, n: string) => {
    const nombre = sim === '€' ? ['euro', 'euros'] : sim === '£' ? ['libra', 'libras'] : sim === 'US$' ? ['dólar', 'dólares'] : ['peso', 'pesos']
    return dineroConMoneda(n, !!neg, esUno(n) ? nombre[0]! : nombre[1]!)
  })
  // moneda escrita con palabras: «31,50 pesos», «21 dólares», «3.490,52 pesos colombianos»
  s = s.replace(
    new RegExp(String.raw`(-)?(${NUM})\s(pesos?|d[oó]lares|d[oó]lar|euros?|libras?)(\s(?:colombianos?|mexicanos?|argentinos?|chilenos?|estadounidenses?|americanos?|esterlinas?))?(?![\p{L}])`, 'gu'),
    (_t, neg: string | undefined, n: string, moneda: string, pais: string | undefined) => dineroConMoneda(n, !!neg, moneda + (pais ?? ''))
  )
  // códigos ISO: «3.490,52 COP», «1 USD»
  s = s.replace(new RegExp(String.raw`(-)?(${NUM})\s?(${Object.keys(MONEDAS).join('|')})\b`, 'g'), (_t, neg: string | undefined, n: string, cod: string) => {
    const [uno, varios] = MONEDAS[cod]!
    return dineroConMoneda(n, !!neg, esUno(n) ? uno : varios)
  })
  // códigos sueltos («el USD», «USD/COP»)
  s = s.replace(/\b([A-Z]{3})\/([A-Z]{3})\b/g, (t, a: string, b: string) => (MONEDAS[a] && MONEDAS[b] ? `${MONEDAS[a]![1]} a ${MONEDAS[b]![1]}` : t))
  s = s.replace(new RegExp(String.raw`\b(${Object.keys(MONEDAS).join('|')})\b`, 'g'), (_t, cod: string) => MONEDAS[cod]![1])
  s = s.replace(/\bTRM\b/g, 'tasa representativa del mercado')

  // porcentajes
  s = s.replace(new RegExp(String.raw`(-)?(${NUM})\s?%`, 'g'), (_t, neg: string | undefined, n: string) => `${hablarNumero(n, !!neg)} por ciento`)

  // unidades de medida
  s = s.replace(new RegExp(String.raw`(-|−)?(${NUM})\s?(°\s?[CF]|ºC|℃|°|º|km/h|m/s|km|mm|cm|kg|GB|MB|TB|hPa|min|ms|[mghs])(?![\p{L}\d])`, 'gu'), (t, neg: string | undefined, n: string, u: string) => {
    const regla = UNIDADES_MEDIDA.find(([r]) => r.test(u))
    if (!regla) return t
    return `${esUno(n) ? apocopar(hablarNumero(n, !!neg)) : hablarNumero(n, !!neg)} ${esUno(n) ? regla[1] : regla[2]}`
  })

  // rangos y operaciones sencillas: «2-3», «80000 * 0.15 = 12.000»
  s = s.replace(new RegExp(String.raw`(${NUM})\s?[-–]\s?(${NUM})`, 'g'), (_t, a: string, b: string) => `${hablarNumero(a)} a ${hablarNumero(b)}`)
  s = s.replace(/\s[*×]\s/g, ' por ').replace(/\s÷\s/g, ' entre ').replace(/\s\/\s/g, ' entre ').replace(/\s=\s/g, ' es igual a ').replace(/\s\+\s/g, ' más ')

  // ordinales comunes
  s = s.replace(/\b1(?:\.º|º|°|\.ª|ª)\s/g, (t) => (/ª/.test(t) ? 'primera ' : 'primero '))
  // números que quedan (con signo)
  s = s.replace(new RegExp(String.raw`(^|[\s(¿¡])(-|−)(${NUM})\b`, 'g'), (_t, pre: string, _neg: string, n: string) => `${pre}${hablarNumero(n, true)}`)
  s = s.replace(new RegExp(String.raw`(?<![\p{L}\d])(${NUM})(?![\p{L}\d])`, 'gu'), (_t, n: string) => hablarNumero(n))

  // símbolos que no se leen bien
  s = s
    .replace(/\s*[→⇒➜]\s*/g, ', ')
    .replace(/\s*&\s*/g, ' y ')
    .replace(/\s*@\s*/g, ' arroba ')
    .replace(/[#|•·…]+/g, (c) => (c.includes('…') ? '...' : ' '))
    .replace(/[«»"“”[\]{}<>_^~\\]/g, '')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim()
  return s
}
