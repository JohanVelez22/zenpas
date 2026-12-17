/**
 * Habilidades de asistente «de bolsillo» al estilo de Alexa, Google y Siri:
 * listas con nombre, azar (moneda, dado, elegir), fechas, conversión de unidades
 * y datos curiosos o adivinanzas. Todo local y exacto: un modelo pequeño no
 * sabe elegir al azar ni contar días bien.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { normalizar } from '../../memoria/texto'
import { fallo, ok, type DependenciasIntegradas, type Herramienta } from '../tipos'

/* ───────────────────────── Listas ───────────────────────── */

export interface AlmacenListas {
  todas(): Record<string, string[]>
  guardar(listas: Record<string, string[]>): void
}

export function crearAlmacenListas(dataDir: string): AlmacenListas {
  const archivo = join(dataDir, 'listas.json')
  return {
    todas() {
      try {
        if (!existsSync(archivo)) return {}
        const d = JSON.parse(readFileSync(archivo, 'utf8')) as unknown
        if (!d || typeof d !== 'object') return {}
        const r: Record<string, string[]> = {}
        for (const [k, v] of Object.entries(d)) if (Array.isArray(v)) r[k] = v.filter((x): x is string => typeof x === 'string')
        return r
      } catch {
        return {}
      }
    },
    guardar(listas) {
      mkdirSync(dataDir, { recursive: true })
      const tmp = `${archivo}.tmp`
      writeFileSync(tmp, JSON.stringify(listas, null, 2), 'utf8')
      renameSync(tmp, archivo)
    }
  }
}

/** «la lista de la compra», «Compras», «mercado» → «compras» */
export function nombreLista(nombre: string): string {
  const n = normalizar(nombre)
    .replace(/^(la |mi |mis |el |las |los )?(lista )?(de (la |las |los |el |mis )?)?/, '')
    .replace(/^(la |las |los |el )/, '')
    .trim()
  if (/^(compra|compras|mercado|super|supermercado|mercar)$/.test(n)) return 'compras'
  if (/^(tarea|tareas|pendientes|por hacer|cosas por hacer|to do|todo)$/.test(n)) return 'tareas'
  return n || 'tareas'
}

const enumerar = (xs: string[]): string => (xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} y ${xs.at(-1)}`)

/* ───────────────────────── Fechas ───────────────────────── */

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']

/** fechas fijas con nombre */
const FIESTAS: Record<string, [number, number]> = {
  navidad: [12, 25],
  nochebuena: [12, 24],
  'fin de ano': [12, 31],
  'ano nuevo': [1, 1],
  'dia de la independencia': [7, 20],
  'amor y amistad': [9, 20],
  halloween: [10, 31],
  'san valentin': [2, 14],
  'dia de reyes': [1, 6]
}

/** Interpreta «2026-03-15», «15 de marzo», «15/03», «navidad». Devuelve la próxima ocurrencia si no hay año. */
export function interpretarFecha(texto: string, hoy: Date): Date | null {
  const t = normalizar(texto)
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(texto.trim())
  if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]))
  let dia: number | undefined
  let mes: number | undefined
  let anio: number | undefined
  for (const [nombre, [m, d]] of Object.entries(FIESTAS))
    if (t.includes(nombre)) {
      mes = m
      dia = d
    }
  const larga = /(\d{1,2}) de ([a-z]+)(?: de (\d{4}))?/.exec(t)
  if (larga && MESES.includes(larga[2]!)) {
    dia = Number(larga[1])
    mes = MESES.indexOf(larga[2]!) + 1
    anio = larga[3] ? Number(larga[3]) : undefined
  }
  const corta = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/.exec(texto.trim())
  if (corta) {
    dia = Number(corta[1])
    mes = Number(corta[2])
    anio = corta[3] ? Number(corta[3].length === 2 ? `20${corta[3]}` : corta[3]) : undefined
  }
  if (!dia || !mes || mes < 1 || mes > 12 || dia < 1 || dia > 31) return null
  const base = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate())
  let f = new Date(anio ?? base.getFullYear(), mes - 1, dia)
  if (anio === undefined && f < base) f = new Date(base.getFullYear() + 1, mes - 1, dia)
  return f
}

const fechaLarga = (f: Date): string => `${DIAS[f.getDay()]} ${f.getDate()} de ${MESES[f.getMonth()]} de ${f.getFullYear()}`
const diasEntre = (a: Date, b: Date): number =>
  Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86_400_000)

/* ───────────────────────── Unidades ───────────────────────── */

/** unidad → [magnitud, factor a la unidad base] */
const UNIDADES: Record<string, [string, number]> = {
  // longitud (m)
  mm: ['longitud', 0.001], milimetro: ['longitud', 0.001], cm: ['longitud', 0.01], centimetro: ['longitud', 0.01], m: ['longitud', 1], metro: ['longitud', 1],
  km: ['longitud', 1000], kilometro: ['longitud', 1000], pulgada: ['longitud', 0.0254], in: ['longitud', 0.0254], pie: ['longitud', 0.3048], ft: ['longitud', 0.3048],
  yarda: ['longitud', 0.9144], milla: ['longitud', 1609.344], mi: ['longitud', 1609.344],
  // masa (kg)
  mg: ['masa', 1e-6], g: ['masa', 0.001], gramo: ['masa', 0.001], kg: ['masa', 1], kilo: ['masa', 1], kilogramo: ['masa', 1], libra: ['masa', 0.45359237], lb: ['masa', 0.45359237],
  onza: ['masa', 0.028349523125], oz: ['masa', 0.028349523125], tonelada: ['masa', 1000], arroba: ['masa', 12.5],
  // volumen (l)
  ml: ['volumen', 0.001], mililitro: ['volumen', 0.001], l: ['volumen', 1], litro: ['volumen', 1], galon: ['volumen', 3.785411784], taza: ['volumen', 0.24],
  // velocidad (m/s)
  'km/h': ['velocidad', 1 / 3.6], kmh: ['velocidad', 1 / 3.6], 'm/s': ['velocidad', 1], mph: ['velocidad', 0.44704], nudo: ['velocidad', 0.514444],
  // datos (bytes)
  b: ['datos', 1], byte: ['datos', 1], kb: ['datos', 1024], mb: ['datos', 1024 ** 2], gb: ['datos', 1024 ** 3], tb: ['datos', 1024 ** 4],
  // tiempo (s)
  segundo: ['tiempo', 1], s: ['tiempo', 1], minuto: ['tiempo', 60], min: ['tiempo', 60], hora: ['tiempo', 3600], h: ['tiempo', 3600], dia: ['tiempo', 86400], semana: ['tiempo', 604800], ano: ['tiempo', 31_557_600],
  // superficie (m²)
  m2: ['superficie', 1], 'metro cuadrado': ['superficie', 1], hectarea: ['superficie', 10_000], ha: ['superficie', 10_000], km2: ['superficie', 1e6], acre: ['superficie', 4046.8564224]
}
const TEMPERATURAS: Record<string, 'C' | 'F' | 'K'> = { c: 'C', celsius: 'C', centigrado: 'C', f: 'F', fahrenheit: 'F', k: 'K', kelvin: 'K' }

function unidadCanonica(u: string): string {
  let n = normalizar(u).replace(/^(grados?) /, '').replace(/²/g, '2').trim()
  if (UNIDADES[n] || TEMPERATURAS[n]) return n
  // plurales: «kilómetros», «libras», «millas», «pies»
  for (const c of [n.replace(/es$/, ''), n.replace(/s$/, ''), n === 'pies' ? 'pie' : n]) if (UNIDADES[c] || TEMPERATURAS[c]) return c
  n = n.replace(/ por hora$/, '/h').replace(/^kilometros?\/h$/, 'km/h').replace(/^millas?\/h$/, 'mph')
  return n
}

export function convertir(valor: number, de: string, a: string): { resultado: number; de: string; a: string } | string {
  const ud = unidadCanonica(de)
  const ua = unidadCanonica(a)
  const td = TEMPERATURAS[ud]
  const ta = TEMPERATURAS[ua]
  if (td && ta) {
    const c = td === 'C' ? valor : td === 'F' ? ((valor - 32) * 5) / 9 : valor - 273.15
    const r = ta === 'C' ? c : ta === 'F' ? (c * 9) / 5 + 32 : c + 273.15
    return { resultado: r, de: td === 'K' ? 'K' : `°${td}`, a: ta === 'K' ? 'K' : `°${ta}` }
  }
  const d = UNIDADES[ud]
  const b = UNIDADES[ua]
  if (!d) return `No conozco la unidad «${de}».`
  if (!b) return `No conozco la unidad «${a}».`
  if (d[0] !== b[0]) return `No se puede convertir ${d[0]} en ${b[0]}.`
  return { resultado: (valor * d[1]) / b[1], de, a }
}

const redondear = (n: number): string => {
  const abs = Math.abs(n)
  const dec = abs >= 100 ? 1 : abs >= 1 ? 2 : 4
  return Number(n.toFixed(dec)).toLocaleString('es-CO', { maximumFractionDigits: dec })
}

/* ───────────────────────── Curiosidades ───────────────────────── */

const DATOS = [
  'Los pulpos tienen tres corazones y la sangre azul.',
  'Una cucharadita de una estrella de neutrones pesaría unos mil millones de toneladas.',
  'Colombia es el país con más especies de aves del mundo: más de mil novecientas.',
  'La miel bien guardada no se daña: se ha encontrado miel comestible en tumbas egipcias.',
  'Un día en Venus dura más que un año en Venus.',
  'Los flamencos son rosados por los carotenos de lo que comen; al nacer son grises.',
  'El corazón de una ballena azul es tan grande como un carro pequeño.',
  'El caño Cristales, en la Macarena, es conocido como el río de los cinco colores por una planta acuática roja.',
  'Las nutrias de mar se toman de las manos al dormir para no separarse con la corriente.',
  'La Torre Eiffel puede crecer unos quince centímetros en verano por la dilatación del hierro.',
  'El primer mensaje de texto de la historia, en 1992, decía «Merry Christmas».',
  'Las abejas pueden reconocer rostros humanos.',
  'Un rayo es unas cinco veces más caliente que la superficie del Sol.',
  'El ojo humano distingue alrededor de diez millones de colores.',
  'Los koalas duermen hasta veinte horas al día.',
  'El café es, después del agua, una de las bebidas más consumidas del mundo, y Colombia uno de sus grandes productores de arábica suave.',
  'Hay más árboles en la Tierra que estrellas en la Vía Láctea, según algunas estimaciones.',
  'El nombre del Wi-Fi no significa nada: fue un nombre comercial elegido por sonar bien.',
  'Las jirafas solo duermen unos treinta minutos al día, en siestas cortas.',
  'La Luna se aleja de la Tierra unos cuatro centímetros cada año.'
]
const ADIVINANZAS: [string, string][] = [
  ['Blanca por dentro, verde por fuera; si quieres que te lo diga, espera.', 'la pera'],
  ['Tiene dientes y no come, tiene cabeza y no es hombre.', 'el ajo'],
  ['Cuanto más le quitas, más grande es.', 'un hueco'],
  ['Vuela sin alas, silba sin boca, pega sin manos y no se ve.', 'el viento'],
  ['Oro parece, plata no es; el que no lo adivine bien tonto es.', 'el plátano'],
  ['Tiene agujas y no cose, tiene números y no es teléfono.', 'el reloj'],
  ['Mientras más seca, más moja.', 'la toalla'],
  ['Si me nombras, desaparezco.', 'el silencio']
]

/** baraja sin repetir hasta agotar la lista */
function crearBaraja(n: number, azar: () => number): () => number {
  let pila: number[] = []
  return () => {
    if (!pila.length) {
      pila = Array.from({ length: n }, (_, i) => i)
      for (let i = pila.length - 1; i > 0; i--) {
        const j = Math.floor(azar() * (i + 1))
        ;[pila[i], pila[j]] = [pila[j]!, pila[i]!]
      }
    }
    return pila.pop()!
  }
}

/* ───────────────────────── Herramientas ───────────────────────── */

export function herramientasUtiles({ entorno, settings }: DependenciasIntegradas, azar: () => number = Math.random): Herramienta[] {
  const listas = crearAlmacenListas(settings.dataDir)
  const siguienteDato = crearBaraja(DATOS.length, azar)
  const siguienteAdivinanza = crearBaraja(ADIVINANZAS.length, azar)
  let ultimaRespuesta: string | null = null
  const entero = (min: number, max: number): number => min + Math.floor(azar() * (max - min + 1))

  return [
    {
      name: 'lista',
      description:
        'Listas personales del usuario (lista de la compra o mercado, tareas o pendientes, películas…): añadir elementos, quitar/tachar, ver qué hay en una lista, vaciarla o ver qué listas hay. Ej.: «añade leche y pan a la lista de la compra», «¿qué hay en mi lista de la compra?», «tacha el pan». No sirve para contactos ni recordatorios.',
      parameters: {
        type: 'object',
        properties: {
          accion: { type: 'string', enum: ['anadir', 'quitar', 'ver', 'vaciar', 'listas'] },
          lista: { type: 'string', maxLength: 60, description: 'Nombre de la lista; por defecto «tareas». «La compra» se guarda como «compras».' },
          elementos: { type: 'array', items: { type: 'string', maxLength: 200 }, maxItems: 30 }
        },
        required: ['accion']
      },
      risk: 'seguro',
      source: 'integrada',
      async run(args) {
        const accion = String(args['accion'])
        const todas = listas.todas()
        if (accion === 'listas') {
          const nombres = Object.keys(todas).filter((k) => todas[k]!.length)
          return ok(nombres.length ? `Tienes estas listas: ${enumerar(nombres.map((n) => `${n} (${todas[n]!.length})`))}.` : 'No tienes ninguna lista todavía.')
        }
        const nombre = nombreLista(String(args['lista'] ?? 'tareas'))
        const actual = todas[nombre] ?? []
        const elementos = (Array.isArray(args['elementos']) ? (args['elementos'] as unknown[]) : [])
          .map((x) => String(x).trim())
          .filter(Boolean)
        if (accion === 'ver') return ok(actual.length ? `En la lista de ${nombre} hay: ${enumerar(actual)}.` : `La lista de ${nombre} está vacía.`)
        if (accion === 'vaciar') {
          delete todas[nombre]
          listas.guardar(todas)
          return ok(`Vacié la lista de ${nombre}.`)
        }
        if (!elementos.length) return fallo('Dime qué elementos quieres añadir o quitar.')
        if (accion === 'anadir') {
          const nuevos = elementos.filter((e) => !actual.some((x) => normalizar(x) === normalizar(e)))
          todas[nombre] = [...actual, ...nuevos]
          listas.guardar(todas)
          const ya = elementos.length - nuevos.length
          return ok(
            `${nuevos.length ? `Añadí ${enumerar(nuevos)} a la lista de ${nombre}.` : ''}${ya ? ` ${ya === 1 ? 'Uno ya estaba' : `${ya} ya estaban`} en la lista.` : ''} Ahora tiene ${todas[nombre]!.length}.`.trim()
          )
        }
        if (accion === 'quitar') {
          const quitados: string[] = []
          const resto = actual.filter((x) => {
            const sale = elementos.some((e) => normalizar(x) === normalizar(e) || normalizar(x).includes(normalizar(e)))
            if (sale) quitados.push(x)
            return !sale
          })
          if (!quitados.length) return fallo(`No encontré ${enumerar(elementos)} en la lista de ${nombre}.`)
          todas[nombre] = resto
          listas.guardar(todas)
          return ok(`Taché ${enumerar(quitados)}. ${resto.length ? `Quedan ${resto.length}.` : 'La lista quedó vacía.'}`)
        }
        return fallo('Acción de lista no válida.')
      }
    },
    {
      name: 'azar',
      description:
        'Decisiones al azar de verdad: lanzar una moneda, tirar dados, un número aleatorio entre dos valores o elegir una opción de una lista («elige entre pizza y sushi»). Úsala siempre en vez de inventar el resultado.',
      parameters: {
        type: 'object',
        properties: {
          tipo: { type: 'string', enum: ['moneda', 'dado', 'numero', 'elegir'] },
          dados: { type: 'integer', minimum: 1, maximum: 10, default: 1 },
          caras: { type: 'integer', minimum: 2, maximum: 100, default: 6 },
          minimo: { type: 'integer', default: 1 },
          maximo: { type: 'integer', default: 100 },
          opciones: { type: 'array', items: { type: 'string', maxLength: 200 }, minItems: 2, maxItems: 50 }
        },
        required: ['tipo']
      },
      risk: 'seguro',
      source: 'integrada',
      async run(args) {
        switch (String(args['tipo'])) {
          case 'moneda':
            return ok(azar() < 0.5 ? 'Salió cara.' : 'Salió sello.')
          case 'dado': {
            const n = Math.min(10, Math.max(1, Number(args['dados'] ?? 1) || 1))
            const caras = Math.min(100, Math.max(2, Number(args['caras'] ?? 6) || 6))
            const tiros = Array.from({ length: n }, () => entero(1, caras))
            return ok(n === 1 ? `Salió un ${tiros[0]}.` : `Salieron ${enumerar(tiros.map(String))}: suman ${tiros.reduce((a, b) => a + b, 0)}.`)
          }
          case 'numero': {
            let min = Math.trunc(Number(args['minimo'] ?? 1))
            let max = Math.trunc(Number(args['maximo'] ?? 100))
            if (!Number.isFinite(min) || !Number.isFinite(max)) return fallo('Los límites no son números.')
            if (min > max) [min, max] = [max, min]
            return ok(`El número es ${entero(min, max)}.`)
          }
          case 'elegir': {
            const ops = Array.isArray(args['opciones']) ? (args['opciones'] as unknown[]).map((x) => String(x).trim()).filter(Boolean) : []
            if (ops.length < 2) return fallo('Dame al menos dos opciones para elegir.')
            return ok(`Elijo: ${ops[entero(0, ops.length - 1)]}.`)
          }
        }
        return fallo('Tipo de sorteo no válido.')
      }
    },
    {
      name: 'calcular_fecha',
      description:
        'Cálculos de calendario exactos: cuántos días faltan para una fecha («¿cuántos días faltan para Navidad?»), qué día de la semana cae una fecha, qué fecha será dentro de N días (o hace N días con un número negativo), o los días entre dos fechas. Fechas en formato AAAA-MM-DD, «15 de marzo» o nombres como «navidad».',
      parameters: {
        type: 'object',
        properties: {
          tipo: { type: 'string', enum: ['dias_hasta', 'dia_semana', 'sumar_dias', 'dias_entre'] },
          fecha: { type: 'string', maxLength: 60 },
          fecha2: { type: 'string', maxLength: 60 },
          dias: { type: 'integer', minimum: -36500, maximum: 36500 }
        },
        required: ['tipo']
      },
      risk: 'seguro',
      source: 'integrada',
      async run(args) {
        const hoy = new Date(entorno.ahora())
        const hoy0 = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate())
        const tipo = String(args['tipo'])
        if (tipo === 'sumar_dias') {
          const n = Math.trunc(Number(args['dias']))
          if (!Number.isFinite(n)) return fallo('Indica cuántos días.')
          const f = new Date(hoy0)
          f.setDate(f.getDate() + n)
          return ok(`${n >= 0 ? `Dentro de ${n} días` : `Hace ${-n} días`} ${n >= 0 ? 'será' : 'fue'} el ${fechaLarga(f)}.`)
        }
        const f = interpretarFecha(String(args['fecha'] ?? ''), hoy)
        if (!f) return fallo(`No entendí la fecha «${String(args['fecha'] ?? '')}». Usa AAAA-MM-DD o «15 de marzo».`)
        if (tipo === 'dia_semana') {
          const d = diasEntre(hoy0, f)
          return ok(`El ${f.getDate()} de ${MESES[f.getMonth()]} de ${f.getFullYear()} ${d < 0 ? 'fue' : d === 0 ? 'es hoy,' : 'cae'} ${DIAS[f.getDay()]}.`)
        }
        if (tipo === 'dias_hasta') {
          const d = diasEntre(hoy0, f)
          if (d === 0) return ok(`¡Es hoy! Hoy es ${fechaLarga(f)}.`)
          if (d < 0) return ok(`Esa fecha ya pasó: fue hace ${-d} días (${fechaLarga(f)}).`)
          const semanas = d >= 14 ? ` (unas ${Math.round(d / 7)} semanas)` : ''
          return ok(`${d === 1 ? 'Falta 1 día' : `Faltan ${d} días`}${semanas} para el ${fechaLarga(f)}.`)
        }
        if (tipo === 'dias_entre') {
          const f2 = interpretarFecha(String(args['fecha2'] ?? ''), hoy)
          if (!f2) return fallo('Falta la segunda fecha.')
          return ok(`Entre el ${fechaLarga(f)} y el ${fechaLarga(f2)} hay ${Math.abs(diasEntre(f, f2))} días.`)
        }
        return fallo('Tipo de cálculo no válido.')
      }
    },
    {
      name: 'convertir_unidades',
      description:
        'Convierte medidas con exactitud: longitud (km, millas, pies, pulgadas), peso (kg, libras, onzas, arrobas), volumen (litros, galones, tazas), temperatura (°C, °F, K), velocidad (km/h, mph, nudos), datos (MB, GB, TB), tiempo y superficie (hectáreas, acres). No es para monedas (usa precio_divisa).',
      parameters: {
        type: 'object',
        properties: {
          valor: { type: 'number' },
          de: { type: 'string', maxLength: 30, description: 'Unidad de origen, p. ej. «millas», «°F», «lb»' },
          a: { type: 'string', maxLength: 30, description: 'Unidad de destino' }
        },
        required: ['valor', 'de', 'a']
      },
      risk: 'seguro',
      source: 'integrada',
      async run(args) {
        const valor = Number(args['valor'])
        if (!Number.isFinite(valor)) return fallo('El valor no es un número.')
        const r = convertir(valor, String(args['de']), String(args['a']))
        if (typeof r === 'string') return fallo(r)
        return ok(`${redondear(valor)} ${r.de} son ${redondear(r.resultado)} ${r.a}.`)
      }
    },
    {
      name: 'curiosidad',
      description:
        'Un dato curioso o una adivinanza para conversar o entretener al usuario (no se repiten). Con tipo «solucion» da la respuesta de la última adivinanza para comprobar el intento del usuario o cuando se rinde. Para chistes usa la herramienta de chistes.',
      parameters: { type: 'object', properties: { tipo: { type: 'string', enum: ['dato', 'adivinanza', 'solucion'], default: 'dato' } } },
      risk: 'seguro',
      source: 'integrada',
      async run(args) {
        const tipo = String(args['tipo'] ?? 'dato')
        if (tipo === 'adivinanza') {
          const [pregunta, respuesta] = ADIVINANZAS[siguienteAdivinanza()]!
          ultimaRespuesta = respuesta
          // la respuesta NO va aquí: el modelo la soltaba antes de que el usuario intentara adivinar
          return ok(`Adivinanza para el usuario (dísela tal cual y espera su intento; no des pistas ni la solución): ${pregunta}`)
        }
        if (tipo === 'solucion') {
          if (!ultimaRespuesta) return fallo('No hay ninguna adivinanza pendiente.')
          const r = ultimaRespuesta
          ultimaRespuesta = null
          return ok(`La solución de la adivinanza es: ${r}. Si el usuario dijo algo parecido, felicítalo.`)
        }
        return ok(`Dato curioso: ${DATOS[siguienteDato()]}`)
      }
    }
  ]
}
