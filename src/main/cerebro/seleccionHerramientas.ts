/**
 * Selección de herramientas relevantes para modelos locales.
 *
 * Zenpas tiene ~70 herramientas (~10 000 tokens de definiciones). Un modelo de Ollama, LM Studio o
 * el motor embebido trabaja con contextos de 4–8 K tokens: con todas las herramientas el prompt no
 * cabe (Ollama lo recorta en silencio y el modelo responde cosas sin sentido; el motor embebido
 * falla con "context shift"). Además, a un modelo pequeño le cuesta elegir entre tantas opciones.
 *
 * Aquí se eligen, para cada mensaje, solo las herramientas que tienen que ver con lo que se pide
 * (por palabras del nombre y la descripción, con sinónimos en español), más las que se usaron en
 * los últimos mensajes para poder continuar ("ciérralo", "otra vez"). Un saludo no lleva ninguna.
 */
import type { ChatMessage, ToolDefinition } from '@shared/types'

const VACIAS = new Set(
  (
    'de la el los las un una unos unas que en y a o u e por con para del al lo le les se me mi mis te tu tus su sus nos ' +
    'es son era fue ser estar esta este esto estos estas ese esa eso como mas muy ya si no pero porque cuando donde quien ' +
    'hola oye hey buenas buenos dias tardes noches gracias favor porfa puedes podrias quiero quisiera necesito dime hazme haz ' +
    'zenpas jarvis ahora ahi aqui alli algo algun alguna todo toda todos todas otro otra hay tengo tienes tiene cual cuales ' +
    'bien mal vale okay ok sabes escuchas oyes estas'
  ).split(/\s+/)
)

/** monedas: «¿a cómo está el dólar?», «100 euros en pesos», «la TRM» */
const DIVISA = /^(dolar|dolares|euro|euros|divisa|divisas|moneda|monedas|cambio|trm|cotiz\w*|usd|cop|eur|mxn|peso|pesos|yen|yenes|libra|libras)$/
/** criptomonedas: tienen su propia herramienta (plugin) */
const CRIPTO = /^(cripto\w*|bitcoin|ethereum|btc|eth|solana|dogecoin)$/
/** «cuánto/cuánta/cuántos…» */
const CUANTO = /^cuant/
/** señales de que «cuánto…» sí pide una operación: cifras, operadores o palabras de cálculo */
/** monedas inequívocas («pesos», «libras» o «cambio» aparecen en cuentas corrientes y en pesos/medidas) */
const DIVISA_CLARA = /^(dolar|dolares|euro|euros|divisa|divisas|trm|cotiz\w*|usd|eur|mxn|yen|yenes)$/
/** operación explícita (sin contar las cifras solas: «100 dólares en pesos» es una conversión) */
const OPERADOR = /[+*/^%=×÷]|\b(mas|menos|por|entre|dividido|multiplicado|elevado|raiz|porciento|porcentaje|mitad|doble|triple)\b/
const OPERACION = /\d|[+*/^%=×÷]|\b(mas|menos|por|entre|dividido|multiplicado|elevado|raiz|porciento|porcentaje|mitad|doble|triple)\b/
/** verbos de apagado: con ellos «10 minutos» es el retardo del apagado, no un temporizador */
const APAGADO = /^(apag|reinici|suspend|hibern)/
/** dominios escritos tal cual: «entra a eltiempo.com» */
const DOMINIO = /\b[a-z0-9-]+\.(com|co|org|net|gov|edu|io|es|tv|me|app|dev|info)\b/

/** frases completas (texto normalizado, con espacios) → herramientas */
const FRASES: [RegExp, string[]][] = [
  // «día» y «quién» están en VACIAS (saludos, preguntas genéricas): aquí se recuperan en su contexto
  [/\ba cuantos estamos\b|\bque fecha\b|\bque dia\b|\bdia (es|sera) hoy\b/, ['hora_fecha']],
  [/\bquien (es|fue|era|son|fueron|invento|escribio|descubrio|fundo|pinto|compuso)\b/, ['wikipedia']],
  [/\bque (sabes|recuerdas|conoces) (de|sobre) mi\b|\bque sabes de mi vida\b/, ['buscar_recuerdos']],
  [/\bque (tengo|hay) copiado\b/, ['portapapeles_leer']],
  [/\bcomo (esta|amanecio|va a estar|estara) el (dia|tiempo|clima)\b/, ['clima']],
  [/\bque (programas|aplicaciones|apps) (estan|hay)\b/, ['procesos']],
  [/\bcuantos dias\b|\bque dia cae\b|\bdentro de \d+ dias\b/, ['calcular_fecha']],
  [/\b(lista de|a la lista|mi lista)\b/, ['lista']],
  [/\belige entre\b|\bcara o sello\b|\btira (un|el|los) dados?\b/, ['azar']]
]

/** palabras del usuario → fragmentos de nombres de herramientas */
const SINONIMOS: [RegExp, string[]][] = [
  [/^(abr|ejecut|inici|lanz|arranc|program|aplicac|app)/, ['abrir_aplicacion', 'abrir']],
  [/^(instal|program|aplicac|apps?$)/, ['aplicaciones_instaladas']],
  [/^(cierr|cerr|mata|termin|finaliz)/, ['cerrar', 'navegador_cerrar']],
  [/^(web|pagin|sitio|naveg|internet|google|url|enlace|link|youtube)/, ['navegador', 'abrir_url', 'buscar_web']],
  [/^(entra|ingres|visit)/, ['navegador_abrir', 'abrir_url']],
  [/^(mapa|maps|llegar|ubicac)/, ['buscar_web', 'navegador_abrir']],
  [/^(busc|investig|averigu|consult)/, ['buscar', 'wikipedia']],
  [/^(music|cancion|tema|pon|coloc|reproduc|escuch|play|spotify|artista|album|playlist)/, ['reproducir_musica', 'control_multimedia']],
  [/^(salsa|vallenat|reggaeton|regueton|bachata|merengue|cumbia|champeta|rock|pop|rap|balada|rancher|jazz|bolero|electronica)/, ['reproducir_musica']],
  [/^(paus|sigu|siguient|anterior|salt)/, ['control_multimedia']],
  [/^(volum|sub|baj|silenci|mute|sonido)/, ['control_volumen']],
  [/^(brill|luz)/, ['brillo_pantalla']],
  [/^(whats|wasap|guasap|wsp)/, ['whatsapp', 'abrir_chat', 'buscar_contacto']],
  [/^(telegr)/, ['telegram', 'abrir_chat', 'buscar_contacto']],
  [/^(mensaj|escrib|envi|mand|dile|avis)/, ['enviar_whatsapp', 'enviar_telegram', 'correo_enviar', 'escribir_texto']],
  [/^(contact|numer|telefon)/, ['contacto']],
  [/^(corre|email|mail|gmail|outlook|bandej)/, ['correo']],
  [/^(calend|event|reuni|cita|agend)/, ['calendario']],
  [/^(recuerd|record|alarm|avisam)/, ['recordatorio', 'recordar', 'buscar_recuerdos']],
  [/^(despiert|levantam)/, ['recordatorio']],
  [/^(acuerd|memoriz)/, ['recordar', 'buscar_recuerdos']],
  [/^(archiv|document|txt|crea|guard|escrib|edit|modific|agreg|anad|añad)/, ['crear_archivo', 'editar_archivo']],
  [/^(escrib|dict|anot|redact|bloc|notepad|word|carta)/, ['escribir_en_aplicacion', 'guardar_en_aplicacion']],
  [/^(guard|salv)/, ['guardar_en_aplicacion']],
  [/^(renombr|nombre|muev|mover|move|traslad)/, ['renombrar_archivo']],
  [/^(borr|elimin|papeler|suprim|desh[aá]z)/, ['eliminar_archivo']],
  [/^(carpet)/, ['crear_carpeta', 'renombrar_archivo', 'eliminar_archivo']],
  [/^(temporiz|cronom|timer|minut)/, ['temporizador']],
  [/^(hora|fecha|dia|hoy|manana|semana)/, ['hora_fecha']],
  [/^(formato|reloj|24h?|12h?|veinticuatro)$/, ['formato_hora']],
  // «cuánto/cuánta» NO va aquí: ver CUANTO más abajo («¿cuánto está el dólar?» no es un cálculo)
  [/^(calcul(?!adora)|suma|rest|multipl|divid|porcent|raiz)/, ['calcular']],
  [DIVISA, ['precio_divisa']],
  [/^(clima|tiempo|llov|lluvi|temperat|calor|frio)/, ['clima']],
  [/^(pantall|ves|mira|mir|observ)/, ['ver_pantalla', 'leer_pantalla', 'captura_pantalla']],
  [/^(camar|webcam)/, ['ver_camara']],
  [/^(imagen|foto)/, ['describir_imagen', 'ver_camara', 'captura_pantalla']],
  [/^(lee|leer|leel)/, ['leer_documento', 'leer_pantalla', 'navegador_leer', 'correo_leer']],
  [/^(document|pdf|word|excel|archiv|carpet|fichero)/, ['archivo', 'carpeta', 'documento']],
  [/^(nota|apunt|anot)/, ['crear_nota']],
  [/^(olvid|borr)/, ['olvidar', 'calendario_borrar', 'cancelar_recordatorio']],
  [/^(apag|reinici|suspend|bloque|hibern)/, ['apagar', 'reiniciar', 'suspender', 'bloquear_pc', 'cancelar_apagado']],
  [/^(proces|ram|cpu|memori|disco|bateri|sistem|equipo)/, ['info_sistema', 'procesos']],
  [/^(copi|peg|portapap)/, ['portapapeles']],
  [/^(rutin|modo)/, ['rutina', 'modo_no_molestar']],
  [/^(noticia|titular)/, ['titulares_noticias']],
  [/^(chist|broma)/, ['chistes']],
  [/^(lista|listas|compra|compras|mercado|tacha|tachar|pendiente|pendientes)$/, ['lista']],
  [/^(moneda|cara|sello|dado|dados|azar|aleatori|sorte|elige|escoge|decide)/, ['azar']],
  [/^(falta|faltan|navidad|cumplean|cae|caera|semana|dentro)$/, ['calcular_fecha']],
  [/^(convert|convier|pasa|milla|millas|pie|pies|pulgad|libra|onza|galon|galones|fahrenheit|celsius|kelvin|grado|grados|km|kilometr|metro|metros|kilo|kilos|gramo|litro|mph|hectare|acre|gb|mb|tb)/, ['convertir_unidades']],
  [/^(curios|dato|datos|adivin|aburr|cuentame|entreten)/, ['curiosidad', 'chistes']],
  [/^(cripto|bitcoin|ethereum|btc|eth)/, ['cripto']],
  // plugins incluidos
  [/^(traduc|tradu|ingles|frances|aleman|italiano|portugues|japones|chino|idioma)/, ['traductor']],
  [/^(festiv|feriad|puente|puentes)$/, ['festivos']],
  [/^(pais|paises|capital|poblacion|habitantes)$/, ['paises']],
  [/^(sismo|sismos|temblor|temblores|tembl|terremot)/, ['sismos']],
  [/^(aire|contamin|smog|uv|ultraviolet|polucion)/, ['calidad_aire', 'calidad-aire']],
  [/^(libro|libros|novela|novelas|autor|autora|escritor|escritora)$/, ['libros']],
  [/^(github|repositorio|repositorios|repo|repos|estrellas)$/, ['github']],
  [/^(hora|horas|zona|diferencia)$/, ['hora_en']],
  [/^(frase|frases|motiv|animo|inspir|cita|citas)/, ['frases']],
  [/^(wiki|histori|biografi)/, ['wikipedia']],
  [/^(configur|ajust|wifi|bluetooth)/, ['abrir_configuracion_windows']],
  [/^(powershell|comando|terminal|consola|script)/, ['ejecutar_powershell']],
  [/^(tecla|teclad|atajo|presion|oprim)/, ['enviar_teclas', 'navegador_tecla']],
  [/^(ctrl|alt|shift|enter|intro|escape|esc)$/, ['enviar_teclas']],
  [/^(clic|puls|toca|boton)/, ['navegador_clic']],
  [/^(desplaz|scroll|baja|sube)/, ['navegador_desplazar']],
  [/^(atras|volver|regres)/, ['navegador_atras']]
]

/** nombres de programas: con «abre…» se refieren a abrir_aplicacion, no a herramientas parecidas */
const PROGRAMAS = new Set(
  'calculadora bloc notas notepad paint explorador chrome edge firefox brave opera word excel powerpoint outlook steam discord vscode code spotify teams zoom obs whatsapp telegram notion obsidian blender photoshop canva capcut vlc cursor figma'.split(' ')
)
const VERBO_ABRIR = /^(abr|ejecut|inici|lanz|arranc)/

export function normalizar(s: string): string[] {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9ñ]+/)
    .filter((w) => w.length >= 3 && !VACIAS.has(w))
}

/** minúsculas, sin tildes y con un solo espacio entre palabras (para las reglas de frase completa) */
function textoPlano(s: string): string {
  return ` ${s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9ñ.+*/^%=×÷-]+/g, ' ')
    .trim()} `
}

/** frases que continúan lo anterior y pueden necesitar las mismas herramientas */
const SEGUIMIENTO = /\b(otra vez|de nuevo|otra|otro|tambien|eso|esa|ese|esto|lo mismo|igual|ahora|ahi|alli|el mismo|la misma|hazlo|repite|y la|y el|y los|y las)\b/

const raiz = (w: string): string => w.slice(0, w.length <= 4 ? 3 : w.length <= 6 ? 4 : 5)

export interface OpcionesSeleccion {
  /** número máximo de herramientas */
  max: number
  /** mensajes recientes de la conversación (para continuar con las mismas herramientas) */
  historial?: ChatMessage[]
}

/** Devuelve las herramientas más relevantes para `consulta`, en el orden original. */
export function seleccionarHerramientas(herramientas: ToolDefinition[], consulta: string, op: OpcionesSeleccion): ToolDefinition[] {
  if (herramientas.length <= op.max) return herramientas
  const palabras = normalizar(consulta)
  const puntos = new Map<string, number>()
  const sumar = (nombre: string, p: number): void => void puntos.set(nombre, (puntos.get(nombre) ?? 0) + p)

  const abrir = palabras.some((w) => VERBO_ABRIR.test(w))
  const raicesNombre = new Set(palabras.filter((w) => !(abrir && PROGRAMAS.has(w))).map(raiz))
  if (abrir && palabras.some((w) => PROGRAMAS.has(w))) for (const t of herramientas) if (t.name === 'abrir_aplicacion') sumar(t.name, 4)
  for (const t of herramientas) {
    const nombre = new Set(normalizar(t.name.replace(/[_.:-]+/g, ' ')).map(raiz))
    const desc = new Set(normalizar(t.description).map(raiz))
    for (const r of raicesNombre) {
      if (nombre.has(r)) sumar(t.name, 4)
      else if (desc.has(r)) sumar(t.name, 1)
    }
  }
  for (const w of palabras) {
    if (abrir && PROGRAMAS.has(w)) continue
    for (const [patron, fragmentos] of SINONIMOS) {
      if (!patron.test(w)) continue
      for (const t of herramientas) if (fragmentos.some((f) => t.name.includes(f))) sumar(t.name, 3)
    }
  }
  // «cuánto…» solo es un cálculo si hay una operación y no se habla de monedas (caso real: «Dime en
  // cuánto está el dólar» elegía calcular en lugar de precio_divisa)
  const texto = textoPlano(consulta)
  const hayMoneda = palabras.some((w) => DIVISA_CLARA.test(w) || CRIPTO.test(w))
  // con cifras sí es una cuenta aunque nombre una moneda («el 19 % de 250000 pesos», «30000 pesos más…»)
  const cuentaConCifras = /\d/.test(texto) && OPERADOR.test(texto)
  if (palabras.some((w) => CUANTO.test(w)) && (!hayMoneda || cuentaConCifras) && OPERACION.test(texto)) for (const t of herramientas) if (t.name === 'calcular') sumar(t.name, 3)
  if (hayMoneda && !cuentaConCifras && !palabras.some((w) => /^calcul(?!adora)/.test(w))) puntos.delete('calcular')
  // «apaga el equipo en 10 minutos» no es un temporizador; «avísame en 10 minutos que apague el horno» sí
  if (palabras.some((w) => APAGADO.test(w)) && !palabras.some((w) => /^(avis|recuerd|record|temporiz|alarm)/.test(w))) puntos.delete('temporizador')
  // el prompt ya no lleva la hora: lo que dependa de ella necesita hora_fecha
  if (/\bfaltan?\b|\blas \d|\bque hora\b|\bhoras? (son|es)\b/.test(texto)) for (const t of herramientas) if (t.name === 'hora_fecha') sumar(t.name, 3)
  for (const [patron, fragmentos] of FRASES) {
    if (!patron.test(texto)) continue
    for (const t of herramientas) if (fragmentos.some((f) => t.name.includes(f))) sumar(t.name, 4)
  }
  // «mi lista de la compra» habla de la herramienta lista, no de listar_contactos ni listar_recordatorios
  // (caso real: el 4B llamaba a listar_contactos y respondía «no hay contactos»)
  if (palabras.some((w) => /^lista$|^listas$/.test(w)))
    for (const t of herramientas)
      if (t.name === 'eliminar_archivo' && !palabras.some((w) => /^(archiv|fichero|carpet|document)/.test(w))) puntos.delete(t.name)
  if (palabras.some((w) => /^lista$|^listas$/.test(w)))
    for (const t of herramientas)
      if (t.name.startsWith('listar_') && !normalizar(t.name.slice(7).replace(/_/g, ' ')).some((w) => raicesNombre.has(raiz(w)))) puntos.delete(t.name)
  if (DOMINIO.test(texto)) for (const t of herramientas) if (t.name === 'abrir_url' || t.name === 'navegador_abrir') sumar(t.name, 4)

  // continuidad: herramientas usadas en los últimos mensajes
  // …salvo en un saludo o una frase sin contenido («hola», «gracias», «¿cómo estás?»): caso real, tras
  // abrir la calculadora, «hola» acabó en abrir_aplicacion
  // y solo cuenta del todo en un seguimiento («y ahora la otra», «hazlo otra vez», «bórralo»): caso real,
  // tras leer un documento, «¿cuál es la capital de Francia?» buscaba «Geografía.md» con leer_documento
  const recientes = palabras.length || /\d/.test(consulta) ? (op.historial ?? []).slice(-6) : []
  const seguimiento = palabras.length <= 1 || /^\s*y\b/.test(texto) || SEGUIMIENTO.test(texto)
  const yaSumadas = new Set<string>()
  for (const m of recientes)
    for (const c of m.toolCalls ?? []) {
      if (yaSumadas.has(c.name)) continue
      yaSumadas.add(c.name)
      sumar(c.name, seguimiento ? 2 : 1)
    }

  // borrar y renombrar se confunden (caso real: «borra nota final» llamó a renombrar_archivo)
  const pideBorrar = palabras.some((w) => /^(borr|elimin|papeler|suprim)/.test(w))
  const pideRenombrar = palabras.some((w) => /^(renombr|nombre|muev|mover|move|traslad|llam)/.test(w))
  if (pideBorrar && !pideRenombrar) puntos.delete('renombrar_archivo')
  if (pideRenombrar && !pideBorrar) puntos.delete('eliminar_archivo')

  // herramientas con efectos que solo se ofrecen si se piden de forma expresa (caso real: al crear
  // «nota.txt» también guardó una nota «Resumen de acciones», copió texto al portapapeles y abrió el
  // Explorador; y «repite la frase» volvió a poner música)
  const hay = (re: RegExp): boolean => palabras.some((w) => re.test(w))
  const conArchivo = /\b[\wñ-]+\.(txt|md|docx?|csv|json|html?|pdf|xlsx?)\b/.test(texto)
  if (!hay(/^(copi|portapap|peg)/)) puntos.delete('portapapeles_escribir')
  if (!hay(/^(apunt|anot)/) && (!hay(/^notas?$/) || conArchivo)) puntos.delete('crear_nota')
  if (!hay(/^(abr|muestr|ensen|ver$|ensena)/)) puntos.delete('abrir_carpeta')
  if (/\b(frase|dijiste|dilo|repitelo|repite lo|lo que dij|habla|pronuncia)\b/.test(texto) && !hay(/^(music|cancion|pon|reproduc|spotify|youtube|play)/)) {
    puntos.delete('reproducir_musica')
    puntos.delete('control_multimedia')
  }
  // calcular_fecha es para fechas concretas («cuánto falta para Navidad»), no para datos generales
  // (caso real: «¿cuántos días tiene un año bisiesto?» la llamó tres veces)
  if (!/\d/.test(texto) && !hay(/^(falta|faltan|navidad|cumplean|cae|caera|dentro|hace|desde|hasta|manana|ayer|hoy|lunes|martes|miercoles|jueves|viernes|sabado|domingo|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)$/))
    puntos.delete('calcular_fecha')

  return herramientas
    .map((t, i) => ({ t, i, p: puntos.get(t.name) ?? 0 }))
    .filter((x) => x.p >= 2)
    .sort((a, b) => b.p - a.p || a.i - b.i)
    .slice(0, op.max)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.t)
}
