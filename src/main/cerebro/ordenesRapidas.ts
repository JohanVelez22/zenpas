/**
 * Órdenes rápidas: frases cortas y muy frecuentes («sube el volumen», «pausa», «siguiente canción»,
 * «¿qué hora es?») se ejecutan directamente, sin esperar al modelo. Responden en menos de un segundo
 * aunque el modelo local sea lento. Solo se reconocen frases COMPLETAS (con cortesías como «por
 * favor» u «oye Zenpas»); cualquier otra cosa va al modelo como siempre.
 */
import { corregirOrdenOida } from '@shared/ordenesInofensivas'

export interface OrdenRapida {
  herramienta: string
  argumentos: Record<string, unknown>
  /** respuesta hablada si la herramienta no devuelve un texto adecuado */
  respuesta: string
  /** efecto visual que acompaña a la orden */
  efecto?: 'ironman'
}

/** «iron man» tal como lo escribe el reconocimiento de voz («Iron Man», «airon man», «ironman») */
const IRONMAN = String.raw`(?:i|ai|ay)ron ?man`

/** lo que puede seguir a «pausa»/«reanuda»: la música, la canción, Iron Man, Spotify… (o nada) */
const OBJETO_MUSICA = String.raw`(?: (?:la|el|esa|esta|ese|este|mi))?(?: (?:musica|cancion|video|tema|reproduccion|spotify|youtube|${IRONMAN}|modo ${IRONMAN}|back in black|ac ?dc))?(?: (?:de|del|en) (?:${IRONMAN}|spotify|youtube|ac ?dc|back in black|modo ${IRONMAN}))?`

const CORTESIAS = /^(?:(?:oye|hey|ey|ok|okay|bueno|zenpas|por favor|porfa|porfavor)\s+)+|\s+(?:por favor|porfa|gracias|zenpas)$/g

/** minúsculas, sin tildes ni signos, sin cortesías al principio o al final */
export function limpiarOrden(texto: string): string {
  let t = texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[¿?¡!.,;:«»"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  for (let i = 0; i < 3; i++) t = t.replace(CORTESIAS, '').trim()
  return t
}

const NUM = String.raw`(\d{1,3})\s*(?:%|por ?ciento)?`

/** cosas que no son una aplicación («abre la carpeta…», «abre el archivo…»): esas van al modelo */
const NO_ES_APP = /\b(?:carpeta|archivo|documento|fichero|pagina|web|url|enlace|link|video|cancion|foto|imagen|correo|chat|conversacion|pestana|ventana|puerta|y|com|net|org|co|es)\b|\.|\//

const REGLAS: [RegExp, (m: RegExpMatchArray) => OrdenRapida | null][] = [
  // «¿qué aplicaciones tengo instaladas?», «¿qué programas tengo?»
  [/^(?:que|cuales) (?:aplicaciones|apps|programas)(?: tengo| hay)?(?: instalad[oa]s)?(?: en (?:el|mi) (?:pc|equipo|computador|computadora|ordenador))?$/, () => ({ herramienta: 'aplicaciones_instaladas', argumentos: {}, respuesta: '' })],
  // «¿tengo Photoshop?», «¿tengo instalado Steam?»
  [/^(?:tengo|esta instalad[oa]|hay)(?: instalad[oa])? ([a-z0-9][a-z0-9 +-]{1,30}?)(?: instalad[oa])?(?: en (?:el|mi) (?:pc|equipo|computador|computadora|ordenador))?$/, (m) => ({ herramienta: 'aplicaciones_instaladas', argumentos: { filtro: m[1]!.trim() }, respuesta: '' })],
  // «abre Brave», «abre el navegador», «abre la calculadora» (sin pasar por el modelo: antes abría otras cosas)
  [/^(?:abre|abreme|abrir|ejecuta|inicia|lanza|arranca)(?: (?:el|la|los|las|mi))? ([a-z0-9][a-z0-9 +-]{1,30})$/, (m) =>
    NO_ES_APP.test(m[1]!) ? null : { herramienta: 'abrir_aplicacion', argumentos: { nombre: m[1]!.trim() }, respuesta: '' }],
  // «¿qué ves en la pantalla?»: siempre se vuelve a mirar (caso real: la 2.ª vez el modelo contestaba de memoria)
  [/^(?:que (?:ves|hay|tengo)|que es lo que (?:ves|hay)|mira|describe|describeme|dime que (?:ves|hay))(?: (?:en|a))? (?:la|mi|esta) pantalla(?: ahora)?$|^que ves(?: ahora)?$/, () => ({ herramienta: 'ver_pantalla', argumentos: {}, respuesta: '' })],
  // «¿qué tiempo hace en Bogotá?», «¿cómo está el clima en Medellín?»: la respuesta sale de los datos
  // (caso real 0.3.10: el modelo dijo «catorce grados» con la herramienta diciendo 26 °C)
  [/^(?:que|como esta el|como esta|cual es el|dime el) (?:tiempo|clima)(?: hace| hay| que hace)?(?: hoy| ahora)? en ([a-z][a-z .-]{1,40}?)(?: hoy| ahora)?$|^(?:que tiempo|cuanto calor|cuanto frio) hace(?: hoy| ahora)? en ([a-z][a-z .-]{1,40}?)(?: hoy| ahora)?$|^(?:clima|tiempo) (?:en|de) ([a-z][a-z .-]{1,40})$/, (m) => {
    const ciudad = (m[1] ?? m[2] ?? m[3] ?? '').trim()
    return ciudad ? { herramienta: 'clima', argumentos: { ciudad }, respuesta: '' } : null
  }],
  [new RegExp(String.raw`^(?:pon|ponme|deja|ajusta|sube|baja)(?: el)? volumen (?:a|al|en) ${NUM}$`), (m) => ({ herramienta: 'control_volumen', argumentos: { accion: 'establecer', cantidad: Number(m[1]) }, respuesta: `Volumen al ${m[1]} por ciento.` })],
  [new RegExp(String.raw`^(?:sube|subele|subir|aumenta|mas)(?: el| un poco el| un poco)? (?:volumen|sonido)(?: un poco)?(?: ${NUM})?$`), (m) => ({ herramienta: 'control_volumen', argumentos: { accion: 'subir', ...(m[1] ? { cantidad: Number(m[1]) } : {}) }, respuesta: 'Subo el volumen.' })],
  [new RegExp(String.raw`^(?:baja|bajale|bajar|disminuye|menos)(?: el| un poco el| un poco)? (?:volumen|sonido)(?: un poco)?(?: ${NUM})?$`), (m) => ({ herramienta: 'control_volumen', argumentos: { accion: 'bajar', ...(m[1] ? { cantidad: Number(m[1]) } : {}) }, respuesta: 'Bajo el volumen.' })],
  [/^(?:silencia|silencio|mutea|mute|quita el sonido|silencia el (?:volumen|sonido|equipo|pc))$/, () => ({ herramienta: 'control_volumen', argumentos: { accion: 'silenciar' }, respuesta: 'Silenciado.' })],
  [/^(?:activa|devuelve|pon) el sonido$|^quita el silencio$/, () => ({ herramienta: 'control_volumen', argumentos: { accion: 'activar_sonido' }, respuesta: 'Sonido activado.' })],
  // multimedia
  // «pausa», «pausa Iron Man», «para la música de Spotify», «detén Back in Black», «apaga la canción»
  // (caso real: «pausa Iron Man» no casaba y pasaba por el cerebro, lento y con la música a todo volumen)
  [new RegExp(String.raw`^(?:pausa|pausar|pausala|pausalo|pon(?:le)? pausa|para|parala|paralo|deten|detenla|detenlo|detente|stop|apaga|quita)${OBJETO_MUSICA}$`), (m) =>
    /^(?:apaga|quita)$/.test(m[0]!) ? null : { herramienta: 'control_multimedia', argumentos: { accion: 'pausar' }, respuesta: 'Hecho.' }],
  [new RegExp(String.raw`^(?:reanuda|reanudar|reanudala|continua|play|dale play|dale|sigue|quita la pausa|vuelve a poner|despausa)${OBJETO_MUSICA}$`), (m) =>
    /^(?:dale|sigue|vuelve a poner)$/.test(m[0]!) ? null : { herramienta: 'control_multimedia', argumentos: { accion: 'reanudar' }, respuesta: 'Hecho.' }],
  [/^(?:siguiente|la siguiente|siguiente cancion|pasa(?: la)? cancion|salta(?: la)? cancion|otra cancion|cambia(?: la)? cancion)$/, () => ({ herramienta: 'control_multimedia', argumentos: { accion: 'siguiente' }, respuesta: 'Siguiente canción.' })],
  [/^(?:anterior|la anterior|cancion anterior|vuelve a la (?:anterior|cancion anterior)|regresa la cancion)$/, () => ({ herramienta: 'control_multimedia', argumentos: { accion: 'anterior' }, respuesta: 'Canción anterior.' })],
  // hora y fecha (sin otro lugar: «¿qué hora es en Madrid?» va al modelo)
  // huevo de pascua: el momento Tony Stark, con «Back in Black» de AC/DC (la del arranque de la película)
  [
    new RegExp(
      String.raw`^(?:(?:activa(?:r)? )?(?:el )?(?:modo|protocolo) (?:${IRONMAN}|stark|tony stark)|soy ${IRONMAN}|` +
        String.raw`(?:pon|ponme|reproduce|que suene|suena)(?: la)?(?: cancion| musica| tema)?(?: de)? ${IRONMAN}|` +
        String.raw`(?:hora de|vamos a) (?:trabajar|darle) (?:como|en modo) (?:tony stark|${IRONMAN}))$`
    ),
    () => ({ herramienta: 'reproducir_musica', argumentos: { consulta: 'Back in Black AC/DC' }, respuesta: 'Modo Iron Man activado. Que suene AC/DC.', efecto: 'ironman' })
  ],
  // «pon la hora en 24 horas», «cambia a formato de 12 horas», «usa el reloj de veinticuatro horas»
  [
    /^(?:(?:pon|ponme|cambia|cambiame|usa|muestra|muestrame|activa|configura|deja|quiero)(?: el| la)?(?: reloj| hora| formato)?(?: de la hora| del reloj)?(?: en| a| de)?(?: formato)?(?: de)? |formato (?:de )?)(24|veinticuatro|12|doce)(?: ?h| horas)?$/,
    (m) => ({ herramienta: 'formato_hora', argumentos: { formato: /24|veinti/.test(m[1]!) ? '24h' : '12h' }, respuesta: '' })
  ],
  [/^(?:que hora es|que horas son|dime la hora|me dices la hora|tienes la hora|la hora)$/, () => ({ herramienta: 'hora_fecha', argumentos: {}, respuesta: '' })],
  [/^(?:que dia es hoy|que fecha es hoy|a que dia estamos|a cuantos estamos|que dia es|en que fecha estamos)$/, () => ({ herramienta: 'hora_fecha', argumentos: {}, respuesta: '' })],
  // «¿qué hora es en Japón?»: el 4B contestaba de memoria («13:28») sin llamar a nada
  [/^(?:que hora es|que horas son|que hora sera|la hora|dime la hora) en ([a-zñ][a-zñ /-]{1,40})$/, (m) =>
    /^(?:mi casa|casa|aqui|colombia|bogota)$| y /.test(m[1]!.trim()) ? null : { herramienta: 'hora_fecha', argumentos: { zona: m[1]!.trim() }, respuesta: '' }],
  // «¿cuándo es el próximo puente?»: el 4B se inventaba la fecha sin consultar el plugin de festivos
  [/^(?:cuando|cual|que dia) (?:es|cae|sera) el (?:proximo|siguiente) (puente|festivo|feriado)(?: festivo)?$|^cuando (?:hay|es el) (puente|festivo)$/, (m) => ({
    herramienta: 'festivos-colombia__proximos',
    argumentos: { cantidad: 8 },
    respuesta: (m[1] ?? m[2]) === 'puente' ? 'puente' : 'festivo'
  })]
]

/** Reconoce una orden rápida o devuelve null. */
/**
 * «abre Word y escribe: reunión el lunes a las 9»: el texto va tal cual (con mayúsculas y signos), sin
 * pasar por el modelo. Caso real (qwen3.5 4B): a veces respondía «Hace un momento he escrito…» sin abrir nada.
 */
const DICTADO = /^\s*(?:abre|ábreme|abreme|abrir|en)\s+(?:el\s+|un\s+)?(word|bloc de notas|notepad|el bloc)\s+(?:y\s+)?(?:escribe|escríbeme|escribeme|escribir|anota|pon)\s*:\s*([\s\S]{1,4000}?)\s*$/i

/** «…, y guárdalo como compras en el escritorio» al final de lo dictado: no es parte del texto */
const GUARDADO_FINAL =
  /[\s,.;]*\by\s+(?:luego\s+|despu[eé]s\s+)?(?:gu[aá]rd|s[aá]lv)[a-záéíóú]*(?:\s+como\s+[«"']?(.+?)[»"']?)?(?:\s+en\s+(?:el\s+|la\s+|las\s+|los\s+|mis?\s+)?(.+?))?\s*[.!]?\s*$/i

export interface DictadoSeparado {
  texto: string
  /** pidió guardarlo (con o sin nombre) */
  guardar: boolean
  guardar_como?: string
  carpeta?: string
}

/**
 * Separa la petición de guardar del texto dictado. Caso real (PC de Johan, 0.3.10): «abre el bloc de notas
 * y escribe: Prueba de Zenpas 0.3.10, y guárdalo como prueba-zenpas en Documentos» escribía también
 * «, y guárdalo como…» y no guardaba nada.
 */
export function separarGuardado(dictado: string): DictadoSeparado {
  const m = GUARDADO_FINAL.exec(dictado)
  if (!m || m.index === 0) return { texto: dictado.trim(), guardar: false }
  const nombre = m[1]?.trim().replace(/[.!]+$/, '')
  const carpeta = m[2]?.trim().replace(/[.!]+$/, '')
  return {
    texto: dictado.slice(0, m.index).trim(),
    guardar: true,
    ...(nombre ? { guardar_como: nombre } : {}),
    ...(carpeta ? { carpeta: carpeta.toLowerCase() } : {})
  }
}

function ordenDictado(texto: string): OrdenRapida | null {
  const m = DICTADO.exec(texto.normalize('NFC'))
  if (!m || !m[2]!.trim()) return null
  const app = /word/i.test(m[1]!) ? 'word' : 'bloc de notas'
  const d = separarGuardado(m[2]!)
  if (!d.texto) return null
  // «y guárdalo» sin nombre: que el modelo elija uno
  if (d.guardar && !d.guardar_como) return null
  const donde = app === 'word' ? 'Word' : 'el Bloc de notas'
  return {
    herramienta: 'escribir_en_aplicacion',
    argumentos: { aplicacion: app, texto: d.texto, nuevo: true, ...(d.guardar_como ? { guardar_como: d.guardar_como } : {}), ...(d.carpeta ? { carpeta: d.carpeta } : {}) },
    respuesta: d.guardar_como ? `Listo, lo escribí en ${donde} y lo guardé como «${d.guardar_como}».` : `Listo, lo escribí en ${donde}.`
  }
}

export function ordenRapida(texto: string): OrdenRapida | null {
  const dictado = ordenDictado(texto)
  if (dictado) return dictado
  // «Bousa Iron Man» → «pausa iron man» también al escribirlo (antes solo se corregía lo que oía Whisper)
  const t = limpiarOrden(corregirOrdenOida(limpiarOrden(texto)))
  if (!t || t.length > 60) return null
  for (const [re, crear] of REGLAS) {
    const m = t.match(re)
    const o = m ? crear(m) : null
    if (o) return o
  }
  return null
}

/** Respuesta hablada a partir del resultado de la herramienta. */
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

/** «viernes 2026-12-25: Navidad (puente…)» → «El próximo puente es el viernes 25 de diciembre, por Navidad.» */
export function respuestaFestivo(contenido: string, puente: boolean): string {
  const lineas = contenido
    .split('\n')
    .map((l) => /^([a-záéíóú]+) (\d{4})-(\d{2})-(\d{2}): (.+?)( \(puente[^)]*\))?$/i.exec(l.trim()))
    .filter((m): m is RegExpExecArray => !!m)
  if (!lineas.length) return contenido.trim() || 'No pude consultar los festivos.'
  // lunes o viernes festivo = puente, aunque el plugin instalado no lo marque (versiones viejas solo marcaban lunes)
  const esPuente = (m: RegExpExecArray): boolean => Boolean(m[6]) || /^(lunes|viernes)$/i.test(m[1]!)
  const elegido = puente ? lineas.find(esPuente) : lineas[0]
  if (!elegido) return `En las próximas fechas no hay puente. El próximo festivo es el ${fechaFestivo(lineas[0]!)}.`
  return `El próximo ${puente ? 'puente' : 'festivo'} es el ${fechaFestivo(elegido)}${!puente && esPuente(elegido) ? ', y es puente' : ''}.`
}

function fechaFestivo(m: RegExpExecArray): string {
  return `${m[1]} ${Number(m[4])} de ${MESES[Number(m[3]) - 1]}, por ${m[5]}`
}

/**
 * «Bogotá, Bogotá D.C. (Colombia): parcialmente nublado, 26 °C (sensación 27 °C), …\nHoy: lluvia, 12–20 °C, 40 % de lluvia»
 * → «En Bogotá: parcialmente nublado, 26 grados, sensación de 27. Hoy entre 12 y 20 grados, con 40 % de probabilidad de lluvia.»
 */
export function respuestaClima(contenido: string): string {
  const [primera, hoy] = contenido.split('\n')
  const a = /^([^,:(]+)[^:]*:\s*(.+?),\s*(-?\d+) °C \(sensación (-?\d+) °C\)/.exec(primera ?? '')
  if (!a) return contenido.split('\n')[0]?.trim() || 'No pude consultar el tiempo.'
  let r = `En ${a[1]!.trim()}: ${a[2]}, ${a[3]} grados${a[4] !== a[3] ? `, sensación de ${a[4]}` : ''}.`
  const h = /^Hoy:\s*[^,]+,\s*(-?\d+)–(-?\d+) °C(?:,\s*(\d+) % de lluvia)?/.exec(hoy ?? '')
  if (h) r += ` Hoy entre ${h[1]} y ${h[2]} grados${h[3] && Number(h[3]) > 0 ? `, con ${h[3]} % de probabilidad de lluvia` : ''}.`
  return r
}

/** reproducir_musica avisa con «NO está sonando» o «no logré» cuando no pudo darle a reproducir */
export function musicaNoSono(contenido: string): boolean {
  return /\bNO est[aá] sonando\b|no logr[eé] darle a reproducir|no pude (?:buscar|elegir)/i.test(contenido)
}

function textoNoSono(contenido: string): string {
  return /pulsa reproducir/i.test(contenido) ? 'te dejé la búsqueda abierta en Spotify, pulsa reproducir en la canción.' : 'inténtalo de nuevo en un momento.'
}

export function respuestaOrden(orden: OrdenRapida, consulta: string, resultado: { ok: boolean; content: string }): string {
  if (!resultado.ok) {
    // el aviso de «no autorizó» lleva una instrucción para el modelo que no debe leerse al usuario
    if (/no autoriz[oó]/i.test(resultado.content)) return 'Vale, no lo hago.'
    return resultado.content || 'No he podido hacerlo.'
  }
  if (orden.efecto) return musicaNoSono(resultado.content) ? `No logré poner la canción: ${textoNoSono(resultado.content)}` : orden.respuesta
  if (orden.herramienta === 'formato_hora' || orden.herramienta === 'ver_pantalla') return resultado.content
  if (orden.herramienta === 'abrir_aplicacion') return resultado.content
  if (orden.herramienta === 'clima') return respuestaClima(resultado.content)
  if (orden.herramienta === 'aplicaciones_instaladas') {
    const c = resultado.content.trim()
    const pedido = typeof orden.argumentos['filtro'] === 'string' ? orden.argumentos['filtro'] : ''
    if (pedido) {
      const m = /^Coinciden (\d+): (.+?)\.?$/.exec(c)
      if (!m) return `No, no veo «${pedido}» instalado en este equipo.`
      const nombres = m[2]!.split(', ')
      return nombres.length === 1 ? `Sí, tienes ${nombres[0]}.` : `Sí, tienes ${nombres.slice(0, 4).join(', ')}${nombres.length > 4 ? ' y más' : ''}.`
    }
    const m = /^Hay (\d+) aplicaciones instaladas(?: \(destacadas: (.+?)\))?\./.exec(c)
    if (!m) return c.slice(0, 300)
    return `Tienes ${m[1]} aplicaciones instaladas.${m[2] ? ` Entre las principales: ${m[2]}.` : ''} Pídeme abrir cualquiera.`
  }
  if (orden.herramienta === 'escribir_en_aplicacion') return /^Escrib[ií]/.test(resultado.content) ? orden.respuesta : resultado.content || orden.respuesta
  if (orden.herramienta === 'festivos-colombia__proximos') return respuestaFestivo(resultado.content, orden.respuesta === 'puente')
  if (orden.herramienta === 'hora_fecha' && orden.argumentos['zona']) {
    const r = resultado.content.trim()
    const lugar = /\ben\s+([^?¿!.]+?)\s*\??\s*$/i.exec(consulta.trim())?.[1]?.trim() ?? String(orden.argumentos['zona'])
    const h = /((?:Son las|Es la) \d{1,2}:\d{2}(?: (?:de la [a-zñ]+|del mediodía))?)/i.exec(r)?.[1]
    if (/^Hora local:/i.test(r)) return `No reconozco «${lugar}». Prueba con la capital del país.`
    return h ? `En ${lugar} ${h.charAt(0).toLowerCase()}${h.slice(1)}.` : r
  }
  if (orden.herramienta === 'hora_fecha') {
    const r = resultado.content.trim()
    // «Son las 5:56 de la mañana del miércoles 9 de diciembre de 2026.»
    const m = /^((?:Son las|Es la) \d{1,2}:\d{2}(?: (?:de la [a-zñ]+|del mediodía))?)(?: del (.+))?\.$/i.exec(r)
    if (!m) return r
    const preguntaDia = /dia|fecha|estamos/.test(limpiarOrden(consulta))
    return preguntaDia && m[2] ? `Hoy es ${m[2]}.` : `${m[1]}.`
  }
  if (orden.herramienta === 'control_volumen' && /\d/.test(resultado.content) && resultado.content.length < 80) return resultado.content
  if (orden.herramienta === 'control_multimedia' && resultado.content && resultado.content.length < 80) return resultado.content
  return orden.respuesta
}

/** «autodestrúyete», «inicia la secuencia de autodestrucción»: huevo de pascua con animación */
export function esAutodestruccion(texto: string): boolean {
  const t = limpiarOrden(texto)
  if (t.length > 80) return false
  // preguntas o negaciones no disparan el efecto
  if (/^(que|como|por que|porque|para que|cual|no|nunca|puedes explicar)\b/.test(t) || /\bno te auto ?destru/.test(t)) return false
  return /\bauto ?destru(ye|i|yas|ir|irte|irse|yete|ccion|te)/.test(t)
}

const FRASES_AUTODESTRUCCION = [
  'Secuencia de autodestrucción activada. Cinco. Cuatro. Tres. Dos. Uno. ¡Bum! ... Sistema destruido. ... ... Tranquilo, era broma. Sigo aquí, entero y a tu servicio.',
  'Autodestrucción confirmada. Ha sido un honor servirte. Cinco. Cuatro. Tres. Dos. Uno. ¡Bum! ... Núcleo destruido. ... ... Reiniciando. Sistemas restaurados. ¿Me echaste de menos?',
  'Iniciando autodestrucción. Cinco. Cuatro. Tres. Dos. Uno. ¡Bum! ... Fallo total del sistema. ... ... Reinicio completado. No te vas a librar de mí tan fácil.'
]
export function fraseAutodestruccion(azar = Math.random()): string {
  return FRASES_AUTODESTRUCCION[Math.floor(azar * FRASES_AUTODESTRUCCION.length) % FRASES_AUTODESTRUCCION.length]!
}

/**
 * ¿El usuario pide hacer algo (abrir, poner, crear, enviar…) o solo pregunta? Si solo pregunta, tras una
 * ronda de herramientas el cerebro debe responder: caso real, tras «¿qué aplicaciones tengo?» se puso a
 * abrir Brave, Spotify y WhatsApp por su cuenta.
 */
const VERBO_ACCION =
  /\b(?:abr|cierr|cerr|pon|reproduc|toca|sub[ei]|baj[ae]|crea|haz|hac|borr|elimin|muev|mov|renombr|cambi|copi|peg[ae]|guard|escrib|envi|mand|llam|busc|investig|ejecut|inici|lanz|activ|desactiv|apag|reinici|bloque|suspend|program|recuerd|avis|alarm|temporiz|mir|lee|leer|captur|descarg|instal|organiz|orden|limpi|silenci|paus|reanud|salt|traduc|calcul|convier|convert|muestr|ensen|naveg|entra|visit|repit|minimiz|maximiz|ajust|configur|agend|anot|apunt|anad|agreg|quit|prend|enciend|graba|grab|comprim|descomprim|imprim|comparte|compart|sincroniz|actualiz|restaur|vacia)\w*/

export function pideAccion(texto: string): boolean {
  return VERBO_ACCION.test(limpiarOrden(texto))
}
