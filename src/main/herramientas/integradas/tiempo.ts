/** Hora, cálculos, clima y recordatorios/temporizadores persistentes. */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { crearDebounce, escribirJsonAtomico, leerJson } from '../../memoria/persistencia'
import { calcular, ErrorCalculo, formatearNumero } from '../calculadora'
import { fallo, ok, type DependenciasIntegradas, type Entorno, type Herramienta } from '../tipos'

/* ───────────────────────── Recordatorios ───────────────────────── */

export interface Recordatorio {
  id: string
  tipo: 'recordatorio' | 'temporizador'
  mensaje: string
  vence: number
  creado: number
}

/** setTimeout no admite más de ~24,8 días */
const MAX_TIMEOUT = 2_147_000_000
const MAX_RECORDATORIOS = 200

export interface Planificador {
  agregar(r: Omit<Recordatorio, 'id' | 'creado'>): Recordatorio
  cancelar(id: string): boolean
  listar(): Recordatorio[]
  iniciar(): void
  detener(): void
}

export function crearPlanificador(dataDir: string, entorno: Pick<Entorno, 'ahora' | 'electron'>): Planificador {
  const archivo = join(dataDir, 'recordatorios.json')
  let lista: Recordatorio[] = (leerJson<Recordatorio[]>(archivo, []) ?? []).filter(
    (r) => r && typeof r.id === 'string' && typeof r.vence === 'number' && typeof r.mensaje === 'string'
  )
  const guardar = crearDebounce(() => escribirJsonAtomico(archivo, lista), 200)
  let timer: ReturnType<typeof setTimeout> | null = null
  let activo = false

  const disparar = (r: Recordatorio, atrasado: boolean): void => {
    const titulo = r.tipo === 'temporizador' ? 'Zenpas · Temporizador terminado' : 'Zenpas · Recordatorio'
    try {
      entorno.electron.notificar(titulo, atrasado ? `${r.mensaje} (pendiente desde ${new Date(r.vence).toLocaleString('es-ES')})` : r.mensaje)
    } catch (e) {
      console.warn('[zenpas] no se pudo mostrar la notificación', e)
    }
  }

  const revisar = (): void => {
    timer = null
    if (!activo) return
    const t = entorno.ahora()
    const vencidos = lista.filter((r) => r.vence <= t + 250)
    if (vencidos.length) {
      lista = lista.filter((r) => r.vence > t + 250)
      guardar.ejecutarYa()
      for (const r of vencidos) disparar(r, t - r.vence > 60_000)
    }
    programar()
  }

  const programar = (): void => {
    if (timer) clearTimeout(timer)
    timer = null
    if (!activo || !lista.length) return
    const proximo = Math.min(...lista.map((r) => r.vence))
    const espera = Math.max(0, Math.min(MAX_TIMEOUT, proximo - entorno.ahora()))
    timer = setTimeout(revisar, espera)
    timer.unref?.()
  }

  return {
    agregar(r) {
      if (lista.length >= MAX_RECORDATORIOS) throw new Error('Hay demasiados recordatorios pendientes; cancela alguno primero.')
      const nuevo: Recordatorio = { ...r, mensaje: r.mensaje.slice(0, 300), id: randomUUID().slice(0, 8), creado: entorno.ahora() }
      lista.push(nuevo)
      guardar.ejecutarYa()
      programar()
      return nuevo
    },
    cancelar(id) {
      const antes = lista.length
      lista = lista.filter((r) => r.id !== id)
      if (lista.length === antes) return false
      guardar.ejecutarYa()
      programar()
      return true
    },
    listar: () => [...lista].sort((a, b) => a.vence - b.vence),
    iniciar() {
      activo = true
      revisar() // dispara los que vencieron con la app cerrada
    },
    detener() {
      activo = false
      if (timer) clearTimeout(timer)
      timer = null
      guardar.ejecutarYa()
    }
  }
}

/** Interpreta "2026-12-05T18:30", "18:30" (hoy o mañana) o "2026-12-05 18:30" en hora local. */
export function interpretarFechaHora(texto: string, ahora: number): number | null {
  const s = texto.trim()
  // "18:30", "18.30", "18h30", "18:30:00" (los modelos pequeños suelen añadir segundos), "5 pm", "5:30 p. m.", "17h"
  const soloHora = /^(\d{1,2})(?:[:.h](\d{2})(?::\d{2})?)?\s*(a\.?\s?m\.?|p\.?\s?m\.?|h)?$/i.exec(s)
  if (soloHora && (soloHora[2] !== undefined || soloHora[3] !== undefined)) {
    let hora = Number(soloHora[1])
    const minutos = Number(soloHora[2] ?? 0)
    const sufijo = (soloHora[3] ?? '').toLowerCase().replace(/[.\s]/g, '')
    if (sufijo === 'am' || sufijo === 'pm') {
      if (hora < 1 || hora > 12) return null
      hora = (hora % 12) + (sufijo === 'pm' ? 12 : 0)
    }
    if (hora > 23 || minutos > 59) return null
    const d = new Date(ahora)
    d.setHours(hora, minutos, 0, 0)
    if (d.getTime() <= ahora) d.setDate(d.getDate() + 1)
    return d.getTime()
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s)
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 9), Number(m[5] ?? 0), Number(m[6] ?? 0))
    return Number.isNaN(d.getTime()) ? null : d.getTime()
  }
  // otros formatos completos (con año), p. ej. ISO con zona: «2026-12-24T09:00:00-05:00». Sin año, Date.parse
  // inventa fechas («5» → 1 de mayo de 2001) y el usuario recibiría «Esa hora ya ha pasado».
  if (!/\d{4}/.test(s)) return null
  const d = Date.parse(s)
  return Number.isNaN(d) ? null : d
}

function describirEspera(ms: number): string {
  const min = Math.round(ms / 60_000)
  if (ms < 60_000) return `${Math.round(ms / 1000)} segundos`
  if (min < 60) return `${min} minuto${min === 1 ? '' : 's'}`
  const h = Math.floor(min / 60)
  const resto = min % 60
  return `${h} hora${h === 1 ? '' : 's'}${resto ? ` y ${resto} minutos` : ''}`
}

/* ───────────────────────── Zonas horarias ───────────────────────── */

/** Ciudades y países que se piden a menudo → zona IANA (los modelos pequeños pasan «Madrid», no «Europe/Madrid») */
const ZONAS: Record<string, string> = {
  colombia: 'America/Bogota', bogota: 'America/Bogota', medellin: 'America/Bogota', cali: 'America/Bogota', barranquilla: 'America/Bogota', cartagena: 'America/Bogota',
  espana: 'Europe/Madrid', madrid: 'Europe/Madrid', barcelona: 'Europe/Madrid', valencia: 'Europe/Madrid', sevilla: 'Europe/Madrid',
  mexico: 'America/Mexico_City', 'ciudad de mexico': 'America/Mexico_City', cdmx: 'America/Mexico_City', guadalajara: 'America/Mexico_City', monterrey: 'America/Monterrey', cancun: 'America/Cancun',
  argentina: 'America/Argentina/Buenos_Aires', 'buenos aires': 'America/Argentina/Buenos_Aires',
  chile: 'America/Santiago', santiago: 'America/Santiago', peru: 'America/Lima', lima: 'America/Lima',
  ecuador: 'America/Guayaquil', quito: 'America/Guayaquil', guayaquil: 'America/Guayaquil',
  venezuela: 'America/Caracas', caracas: 'America/Caracas', panama: 'America/Panama', 'costa rica': 'America/Costa_Rica',
  bolivia: 'America/La_Paz', 'la paz': 'America/La_Paz', paraguay: 'America/Asuncion', uruguay: 'America/Montevideo', montevideo: 'America/Montevideo',
  cuba: 'America/Havana', 'la habana': 'America/Havana', 'republica dominicana': 'America/Santo_Domingo', 'santo domingo': 'America/Santo_Domingo',
  'puerto rico': 'America/Puerto_Rico', guatemala: 'America/Guatemala', 'el salvador': 'America/El_Salvador', honduras: 'America/Tegucigalpa', nicaragua: 'America/Managua',
  brasil: 'America/Sao_Paulo', 'sao paulo': 'America/Sao_Paulo', 'rio de janeiro': 'America/Sao_Paulo',
  'nueva york': 'America/New_York', 'new york': 'America/New_York', miami: 'America/New_York', orlando: 'America/New_York', washington: 'America/New_York',
  chicago: 'America/Chicago', houston: 'America/Chicago', 'los angeles': 'America/Los_Angeles', 'san francisco': 'America/Los_Angeles', 'las vegas': 'America/Los_Angeles',
  canada: 'America/Toronto', toronto: 'America/Toronto', vancouver: 'America/Vancouver',
  londres: 'Europe/London', 'reino unido': 'Europe/London', inglaterra: 'Europe/London', paris: 'Europe/Paris', francia: 'Europe/Paris',
  berlin: 'Europe/Berlin', alemania: 'Europe/Berlin', roma: 'Europe/Rome', italia: 'Europe/Rome', lisboa: 'Europe/Lisbon', portugal: 'Europe/Lisbon',
  amsterdam: 'Europe/Amsterdam', moscu: 'Europe/Moscow', rusia: 'Europe/Moscow', dubai: 'Asia/Dubai',
  tokio: 'Asia/Tokyo', japon: 'Asia/Tokyo', pekin: 'Asia/Shanghai', china: 'Asia/Shanghai', shanghai: 'Asia/Shanghai', seul: 'Asia/Seoul', corea: 'Asia/Seoul',
  india: 'Asia/Kolkata', sidney: 'Australia/Sydney', sydney: 'Australia/Sydney', australia: 'Australia/Sydney',
  // en inglés: los modelos a veces traducen el lugar («Japan/Tokyo»)
  japan: 'Asia/Tokyo', tokyo: 'Asia/Tokyo', spain: 'Europe/Madrid', germany: 'Europe/Berlin', france: 'Europe/Paris', italy: 'Europe/Rome',
  england: 'Europe/London', london: 'Europe/London', brazil: 'America/Sao_Paulo', korea: 'Asia/Seoul', 'south korea': 'Asia/Seoul', beijing: 'Asia/Shanghai',
  'mexico city': 'America/Mexico_City', 'united states': 'America/New_York', usa: 'America/New_York'
}

/** Acepta una zona IANA o el nombre de una ciudad/país conocido; null si no se reconoce. */
export function resolverZona(texto: string): string | null {
  const s = texto.trim()
  if (!s) return null
  const clave = s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[,.].*$/, '')
    .replace(/^(en|de)\s+/, '')
    .replace(/\s+/g, ' ')
    .trim()
  const probar = (c: string): string | null => {
    try {
      return new Intl.DateTimeFormat('es-CO', { timeZone: c }).resolvedOptions().timeZone
    } catch {
      return null
    }
  }
  if (Object.hasOwn(ZONAS, clave)) return probar(ZONAS[clave]!)
  const directa = probar(s)
  if (directa) return directa
  // «Japan/Tokyo», «Tokyo, Japan», «Japón - Tokio»: se prueba cada parte (caso real: el 4B mandó «Japan/Tokyo»)
  for (const parte of clave.split(/\s*[/,-]\s*/).filter(Boolean).reverse()) {
    if (Object.hasOwn(ZONAS, parte)) return probar(ZONAS[parte]!)
    const iana = Object.values(ZONAS).find((z) => z.toLowerCase().endsWith('/' + parte.replace(/\s+/g, '_')))
    if (iana) return probar(iana)
  }
  return null
}

/* ───────────────────────── Clima ───────────────────────── */

const CODIGOS_TIEMPO: Record<number, string> = {
  0: 'despejado', 1: 'mayormente despejado', 2: 'parcialmente nublado', 3: 'nublado', 45: 'niebla', 48: 'niebla con escarcha',
  51: 'llovizna ligera', 53: 'llovizna', 55: 'llovizna intensa', 56: 'llovizna helada', 57: 'llovizna helada intensa',
  61: 'lluvia ligera', 63: 'lluvia', 65: 'lluvia fuerte', 66: 'lluvia helada', 67: 'lluvia helada fuerte',
  71: 'nevada ligera', 73: 'nieve', 75: 'nevada fuerte', 77: 'granizo fino', 80: 'chubascos ligeros', 81: 'chubascos',
  82: 'chubascos violentos', 85: 'chubascos de nieve', 86: 'chubascos de nieve fuertes', 95: 'tormenta',
  96: 'tormenta con granizo', 99: 'tormenta fuerte con granizo'
}

async function obtenerJson(entorno: Entorno, url: string, signal: AbortSignal): Promise<any> {
  const r = await entorno.fetch(url, { signal, headers: { 'User-Agent': 'Zenpas/0.1 (asistente de escritorio)' } })
  if (!r.ok) throw new Error(`El servicio respondió ${r.status}.`)
  return r.json()
}

/** Nombres de monedas que dicen los usuarios (y copian los modelos pequeños) → código ISO 4217 */
const MONEDAS: Record<string, string> = {
  dolar: 'USD', dolares: 'USD', 'dolar estadounidense': 'USD', 'dolares estadounidenses': 'USD', 'dolar americano': 'USD', 'us$': 'USD',
  euro: 'EUR', euros: 'EUR', '€': 'EUR',
  peso: 'COP', pesos: 'COP', 'peso colombiano': 'COP', 'pesos colombianos': 'COP',
  'peso mexicano': 'MXN', 'pesos mexicanos': 'MXN', 'peso argentino': 'ARS', 'pesos argentinos': 'ARS', 'peso chileno': 'CLP', 'pesos chilenos': 'CLP',
  libra: 'GBP', libras: 'GBP', 'libra esterlina': 'GBP', 'libras esterlinas': 'GBP', yen: 'JPY', yenes: 'JPY',
  real: 'BRL', reales: 'BRL', sol: 'PEN', soles: 'PEN', bolivar: 'VES', bolivares: 'VES', yuan: 'CNY', yuanes: 'CNY', 'franco suizo': 'CHF', 'dolar canadiense': 'CAD'
}

/** Convierte «dólar», «usd», «Pesos colombianos» o «USD» en un código ISO de 3 letras (o null). */
export function codigoMoneda(texto: string): string | null {
  const s = texto
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
  if (Object.hasOwn(MONEDAS, s)) return MONEDAS[s]!
  if (s === '$') return 'USD'
  return /^[a-z]{3}$/.test(s) ? s.toUpperCase() : null
}

/** «Son las 5:56 de la mañana del miércoles 9 de diciembre de 2026.» */
export function horaHumana(fecha: Date, timeZone?: string, formato: '12h' | '24h' = '12h'): string {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat('es-ES', { timeZone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(fecha)
      .map((p) => [p.type, p.value])
  ) as Record<string, string>
  const h = Number(partes['hour']) % 24
  const m = partes['minute'] ?? '00'
  const h12 = h % 12 === 0 ? 12 : h % 12
  const franja = h === 0 && m === '00' ? 'de la medianoche' : h < 5 ? 'de la madrugada' : h < 12 ? 'de la mañana' : h === 12 && m === '00' ? 'del mediodía' : h < 19 ? 'de la tarde' : 'de la noche'
  const hora = formato === '24h' ? `${h === 1 ? 'Es la' : 'Son las'} ${h}:${m}` : `${h12 === 1 ? 'Es la' : 'Son las'} ${h12}:${m} ${franja}`
  return `${hora} del ${partes['weekday']} ${partes['day']} de ${partes['month']} de ${partes['year']}.`
}

/** importe con 2 decimales como máximo y separador de miles: 3.912,45 */
function dinero(n: number): string {
  return n.toLocaleString('es-CO', { maximumFractionDigits: n >= 1 ? 2 : 6 })
}

/* ───────────────────────── Herramientas ───────────────────────── */

export function herramientasTiempo({ entorno, settings }: DependenciasIntegradas, planificador: Planificador): Herramienta[] {
  return [
    {
      name: 'formato_hora',
      description: 'Cambia cómo se muestra y se dice la hora: en 12 horas (3:15 p. m.) o en 24 horas (15:15). Úsala cuando el usuario pida cambiar el formato de la hora.',
      parameters: { type: 'object', properties: { formato: { type: 'string', enum: ['12h', '24h'] } }, required: ['formato'] },
      risk: 'seguro',
      source: 'integrada',
      async run(args) {
        const f = String(args['formato'] ?? '').replace(/\s|horas?/gi, '')
        const formato = f === '24h' || f === '24' ? '24h' : f === '12h' || f === '12' ? '12h' : null
        if (!formato) return fallo('Indica 12h o 24h.')
        if (!settings) return fallo('No puedo cambiar los ajustes ahora.')
        settings.update({ timeFormat: formato })
        const ejemplo = horaHumana(new Date(entorno.ahora()), undefined, formato)
        return ok(`Ahora la hora va en formato de ${formato === '24h' ? '24' : '12'} horas. ${ejemplo}`)
      }
    },
    {
      name: 'hora_fecha',
      description:
        'Devuelve la fecha y la hora actuales del usuario. Sin argumentos da la hora local (lo normal). Solo si el usuario pregunta por OTRO lugar, indica "zona" con esa ciudad, país o zona IANA.',
      parameters: { type: 'object', properties: { zona: { type: 'string', description: 'Solo si el usuario nombra otro lugar: ciudad, país o zona IANA. Omítelo para la hora local.', maxLength: 60 } } },
      risk: 'seguro',
      source: 'integrada',
      async run(args) {
        // los modelos pequeños rellenan «zona» aunque no haga falta («local», «no especificado»): si no
        // es un lugar reconocible se da la hora local en vez de fallar (y que el modelo se invente una)
        const pedida = String(args['zona'] ?? '').trim()
        const zona = pedida ? resolverZona(pedida) : null
        // frase como la diría una persona («Son las 5:56 de la mañana…»): el modelo suele repetirla tal cual
        const texto = horaHumana(new Date(entorno.ahora()), zona ?? undefined, settings?.get().timeFormat ?? '12h')
        if (pedida && !zona) return ok(`Hora local: ${texto} (No reconocí el lugar «${pedida}»; si preguntaban por otro sitio, pide una ciudad conocida.)`, { timestamp: entorno.ahora() })
        return ok(zona ? `En ${pedida}: ${texto}` : texto, { timestamp: entorno.ahora() })
      }
    },
    {
      name: 'calcular',
      description:
        'Calcula una expresión matemática de forma exacta: + - * / % ^ !, paréntesis, sqrt, sin, cos, tan, log, ln, abs, round, min, max, pi, e. Usa punto para decimales. Ej.: "(15*3.5)+sqrt(16)". Solo para operaciones con números: el precio del dólar o de otra moneda se consulta con precio_divisa.',
      parameters: { type: 'object', properties: { expresion: { type: 'string', minLength: 1, maxLength: 500 } }, required: ['expresion'] },
      risk: 'seguro',
      source: 'integrada',
      async run(args) {
        try {
          const r = calcular(String(args['expresion']))
          return ok(`${String(args['expresion'])} = ${formatearNumero(r)}`, { resultado: r })
        } catch (e) {
          if (e instanceof ErrorCalculo) return fallo(`No pude calcularlo: ${e.message}`)
          throw e
        }
      }
    },
    {
      name: 'clima',
      description: 'Consulta el tiempo actual y la previsión de 3 días para una ciudad (Open-Meteo, sin clave).',
      parameters: {
        type: 'object',
        properties: {
          ciudad: { type: 'string', description: 'Ciudad, opcionalmente con país: "Bogotá", "Valencia, España"', minLength: 2, maxLength: 100 }
        },
        required: ['ciudad']
      },
      risk: 'seguro',
      source: 'integrada',
      timeoutMs: 20_000,
      async run(args, { signal }) {
        const [nombre, pais] = String(args['ciudad']).split(',').map((s) => s.trim())
        const geo = await obtenerJson(
          entorno,
          `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(nombre!)}&count=10&language=es&format=json`,
          signal
        )
        let lugares: any[] = Array.isArray(geo?.results) ? geo.results : []
        if (pais) {
          const p = pais.toLowerCase()
          const filtrados = lugares.filter((l) => String(l.country ?? '').toLowerCase().includes(p) || String(l.country_code ?? '').toLowerCase() === p || String(l.admin1 ?? '').toLowerCase().includes(p))
          if (filtrados.length) lugares = filtrados
        }
        const lugar = lugares[0]
        if (!lugar) return fallo(`No encontré la ciudad «${String(args['ciudad'])}».`)
        const datos = await obtenerJson(
          entorno,
          `https://api.open-meteo.com/v1/forecast?latitude=${Number(lugar.latitude)}&longitude=${Number(lugar.longitude)}` +
            '&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m' +
            '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=3',
          signal
        )
        const c = datos?.current
        if (!c) return fallo('El servicio del tiempo no devolvió datos.')
        const r = (n: unknown): number => Math.round(Number(n))
        const lineas = [
          `${lugar.name}${lugar.admin1 ? `, ${lugar.admin1}` : ''}${lugar.country ? ` (${lugar.country})` : ''}: ${CODIGOS_TIEMPO[c.weather_code] ?? 'tiempo variable'}, ` +
            `${r(c.temperature_2m)} °C (sensación ${r(c.apparent_temperature)} °C), humedad ${r(c.relative_humidity_2m)} %, viento ${r(c.wind_speed_10m)} km/h.`
        ]
        const d = datos.daily
        const dias = ['Hoy', 'Mañana', 'Pasado mañana']
        if (d?.time?.length)
          for (let i = 0; i < Math.min(3, d.time.length); i++)
            lineas.push(
              `${dias[i]}: ${CODIGOS_TIEMPO[d.weather_code?.[i]] ?? 'variable'}, ${r(d.temperature_2m_min?.[i])}–${r(d.temperature_2m_max?.[i])} °C` +
                (d.precipitation_probability_max?.[i] != null ? `, ${r(d.precipitation_probability_max[i])} % de lluvia` : '')
            )
        return ok(lineas.join('\n'))
      }
    },
    {
      name: 'precio_divisa',
      description:
        'Precio actual de una moneda en otra (dólar, euro, peso…) y conversión de cantidades. Úsala para «¿a cómo está el dólar?», «¿cuánto está el euro?» o «100 dólares en pesos» (no uses calcular ni buscar_web). En Colombia: de="USD", a="COP" (incluye la TRM oficial).',
      parameters: {
        type: 'object',
        properties: {
          de: { type: 'string', description: 'Moneda de origen: código ISO (USD, EUR, COP, MXN…) o su nombre ("dólar")', minLength: 1, maxLength: 30 },
          a: { type: 'string', description: 'Moneda de destino (por defecto COP)', minLength: 1, maxLength: 30 },
          cantidad: { type: 'number', description: 'Cantidad a convertir (por defecto 1)', minimum: 0, maximum: 1e12 }
        },
        required: ['de']
      },
      risk: 'seguro',
      source: 'integrada',
      timeoutMs: 20_000,
      async run(args, { signal }) {
        const de = codigoMoneda(String(args['de'] ?? ''))
        const a = codigoMoneda(String(args['a'] ?? 'COP'))
        const cantidad = typeof args['cantidad'] === 'number' && args['cantidad'] > 0 ? args['cantidad'] : 1
        if (!de || !a) return fallo('No reconozco la moneda. Indícala con su código de 3 letras (USD, EUR, COP…).')
        const lineas: string[] = []
        if (de === 'USD' && a === 'COP') {
          // TRM oficial (Superintendencia Financiera, datos abiertos de Colombia)
          try {
            const trm = await obtenerJson(entorno, 'https://www.datos.gov.co/resource/32sa-8pi3.json?$limit=1&$order=vigenciadesde%20DESC', signal)
            const fila = Array.isArray(trm) ? trm[0] : null
            const valor = Number(fila?.valor)
            if (fila && Number.isFinite(valor) && valor > 0) {
              const desde = String(fila.vigenciadesde ?? '').slice(0, 10)
              lineas.push(`TRM oficial${desde ? ` vigente desde el ${desde}` : ''}: 1 USD = ${dinero(valor)} COP.` + (cantidad !== 1 ? ` ${dinero(cantidad)} USD = ${dinero(cantidad * valor)} COP.` : ''))
            }
          } catch {
            /* se usa el tipo de mercado */
          }
        }
        try {
          const datos = await obtenerJson(entorno, `https://open.er-api.com/v6/latest/${de}`, signal)
          const tasa = Number(datos?.rates?.[a])
          if (datos?.result === 'success' && Number.isFinite(tasa) && tasa > 0) {
            const fecha = typeof datos.time_last_update_unix === 'number' ? new Date(datos.time_last_update_unix * 1000).toISOString().slice(0, 10) : ''
            lineas.push(`Cambio de mercado${fecha ? ` (${fecha})` : ''}: ${dinero(cantidad)} ${de} = ${dinero(cantidad * tasa)} ${a}.`)
          } else if (!lineas.length) {
            return fallo(`No encontré el cambio de ${de} a ${a}. Revisa los códigos de moneda.`)
          }
        } catch (e) {
          if (!lineas.length) return fallo(`No pude consultar el cambio de moneda: ${(e as Error).message}`)
        }
        return ok(lineas.join('\n'))
      }
    },
    {
      name: 'recordatorio',
      description:
        'Programa un recordatorio con notificación de Windows. Indica "en_minutos" (desde ahora) o "fecha_hora" en hora local ("18:30" o "2026-12-24T09:00"). Sobrevive a reinicios de la app.',
      parameters: {
        type: 'object',
        properties: {
          mensaje: { type: 'string', minLength: 1, maxLength: 300 },
          en_minutos: { type: 'number', minimum: 0.1, maximum: 525_600 },
          fecha_hora: { type: 'string', maxLength: 40 }
        },
        required: ['mensaje']
      },
      risk: 'seguro',
      source: 'integrada',
      async run(args) {
        const ahora = entorno.ahora()
        let vence: number | null = null
        if (args['en_minutos'] !== undefined) vence = ahora + Number(args['en_minutos']) * 60_000
        else if (args['fecha_hora']) vence = interpretarFechaHora(String(args['fecha_hora']), ahora)
        if (vence === null) return fallo('Indica cuándo: "en_minutos" o "fecha_hora" (por ejemplo 18:30 o 2026-12-24T09:00).')
        if (vence <= ahora) return fallo('Esa hora ya ha pasado.')
        const r = planificador.agregar({ tipo: 'recordatorio', mensaje: String(args['mensaje']), vence })
        const cuando = new Date(vence).toLocaleString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
        return ok(`Te lo recordaré el ${cuando} (dentro de ${describirEspera(vence - ahora)}). Id: ${r.id}.`, r)
      }
    },
    {
      name: 'temporizador',
      description: 'Pone un temporizador (cuenta atrás) que avisa con una notificación al terminar.',
      parameters: {
        type: 'object',
        properties: {
          minutos: { type: 'number', minimum: 0, maximum: 1440, default: 0 },
          segundos: { type: 'number', minimum: 0, maximum: 86_400, default: 0 },
          etiqueta: { type: 'string', maxLength: 100, description: 'Para qué es el temporizador (p. ej. "pasta")' }
        }
      },
      risk: 'seguro',
      source: 'integrada',
      async run(args) {
        const ms = (Number(args['minutos'] ?? 0) * 60 + Number(args['segundos'] ?? 0)) * 1000
        if (ms < 1000) return fallo('Indica una duración de al menos un segundo.')
        const etiqueta = args['etiqueta'] ? String(args['etiqueta']) : ''
        const r = planificador.agregar({ tipo: 'temporizador', mensaje: etiqueta ? `Temporizador «${etiqueta}» terminado.` : 'El temporizador ha terminado.', vence: entorno.ahora() + ms })
        return ok(`Temporizador de ${describirEspera(ms)}${etiqueta ? ` para ${etiqueta}` : ''} en marcha. Id: ${r.id}.`, r)
      }
    },
    {
      name: 'listar_recordatorios',
      description: 'Lista los recordatorios y temporizadores pendientes.',
      parameters: { type: 'object', properties: {} },
      risk: 'seguro',
      source: 'integrada',
      async run() {
        const l = planificador.listar()
        if (!l.length) return ok('No hay recordatorios ni temporizadores pendientes.')
        return ok(l.map((r) => `${r.id}: ${r.mensaje} — ${new Date(r.vence).toLocaleString('es-ES')}`).join('\n'), l)
      }
    },
    {
      name: 'cancelar_recordatorio',
      description: 'Cancela un recordatorio o temporizador por su id (ver listar_recordatorios).',
      parameters: { type: 'object', properties: { id: { type: 'string', minLength: 1, maxLength: 40 } }, required: ['id'] },
      risk: 'seguro',
      source: 'integrada',
      async run(args) {
        return planificador.cancelar(String(args['id'])) ? ok('Cancelado.') : fallo('No hay ningún recordatorio con ese id.')
      }
    }
  ]
}
