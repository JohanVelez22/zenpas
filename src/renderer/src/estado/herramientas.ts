/**
 * Textos amigables para las tarjetas de herramientas del chat y la vista previa de mensajes
 * en el diálogo de confirmación. Lógica pura (sin React) para poder probarla.
 */
import type { MessagingApp } from '@shared/types'

export type ClaveIcono =
  | 'whatsapp'
  | 'telegram'
  | 'musica'
  | 'pantalla'
  | 'camara'
  | 'documento'
  | 'imagen'
  | 'navegador'
  | 'contacto'
  | 'web'
  | 'app'
  | 'clima'
  | 'memoria'
  | 'volumen'
  | 'terminal'
  | 'reloj'
  | 'herramienta'

export type EstadoTarjeta = 'ejecutando' | 'ok' | 'error'

export interface DescripcionHerramienta {
  icono: ClaveIcono
  /** frase principal: «Enviando WhatsApp a Mamá» */
  texto: string
  /** línea secundaria opcional (el mensaje, la canción…) */
  extracto?: string
}

type Args = Record<string, unknown>

/** Primer argumento de texto no vacío entre varias claves posibles. */
export function argTexto(a: Args | undefined, ...claves: string[]): string {
  if (!a) return ''
  for (const k of claves) {
    const v = a[k]
    if (typeof v === 'string' && v.trim()) return v.trim()
    if (typeof v === 'number') return String(v)
  }
  return ''
}

const mayuscula = (s: string): string => (s ? s.charAt(0).toLocaleUpperCase('es') + s.slice(1) : s)
const archivo = (ruta: string): string => ruta.split(/[\\/]/).pop() || ruta
const recortar = (s: string, n = 60): string => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s)

export function dominio(url: string): string {
  try {
    return new URL(/^[a-z]+:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

const DESTINO = ['contacto', 'destinatario', 'para', 'nombre', 'a', 'chat', 'telefono', 'numero', 'usuario']
const MENSAJE = ['mensaje', 'texto', 'contenido', 'message', 'text']
const ADJUNTO = ['adjunto', 'archivo', 'ruta', 'imagen', 'attachment', 'file']
const CONSULTA = ['consulta', 'cancion', 'busqueda', 'query', 'titulo', 'artista', 'q']

/** Elige la forma verbal según el estado: en curso, hecho o (si falló) la acción en infinitivo. */
function fase(estado: EstadoTarjeta, enCurso: string, hecho: string, fallo?: string): string {
  if (estado === 'ejecutando') return enCurso
  if (estado === 'ok') return hecho
  return fallo ?? enCurso
}

function navegador(accion: string, a: Args, e: EstadoTarjeta): DescripcionHerramienta {
  const url = argTexto(a, 'url', 'direccion', 'enlace')
  const q = argTexto(a, ...CONSULTA)
  const sitio = url ? dominio(url) : ''
  const t = (en: string, ok: string, mal?: string): DescripcionHerramienta => ({ icono: 'navegador', texto: fase(e, en, ok, mal) })
  switch (accion) {
    case 'abrir':
    case 'ir':
    case 'navegar':
      return t(sitio ? `Abriendo ${sitio}` : 'Abriendo el navegador', sitio ? `${mayuscula(sitio)} abierto` : 'Navegador abierto', sitio ? `Abrir ${sitio}` : 'Abrir el navegador')
    case 'buscar':
      return t(q ? `Buscando «${recortar(q, 40)}» en el navegador` : 'Buscando en el navegador', q ? `Búsqueda de «${recortar(q, 40)}» lista` : 'Búsqueda lista', 'Buscar en el navegador')
    case 'clic':
    case 'click':
    case 'pulsar':
      return t('Pulsando en la página', 'Pulsado en la página', 'Pulsar en la página')
    case 'escribir':
    case 'rellenar':
      return t('Escribiendo en la página', 'Texto escrito en la página', 'Escribir en la página')
    case 'leer':
    case 'texto':
    case 'contenido':
      return t('Leyendo la página', 'Página leída', 'Leer la página')
    case 'captura':
    case 'ver':
      return t('Mirando la página', 'Página analizada', 'Mirar la página')
    case 'desplazar':
    case 'scroll':
      return t('Desplazando la página', 'Página desplazada', 'Desplazar la página')
    case 'atras':
    case 'volver':
      return t('Volviendo atrás', 'Página anterior', 'Volver atrás')
    case 'cerrar':
      return t('Cerrando el navegador', 'Navegador cerrado', 'Cerrar el navegador')
    case 'mostrar':
      return t('Mostrando el navegador', 'Navegador visible', 'Mostrar el navegador')
    default:
      return t('Usando el navegador', 'Navegador usado', 'Usar el navegador')
  }
}

/** Icono aproximado para herramientas de plugins o MCP que no conocemos. */
function iconoPorNombre(n: string): ClaveIcono {
  if (/spotify|musica|music|cancion|playlist/i.test(n)) return 'musica'
  if (/whatsapp/i.test(n)) return 'whatsapp'
  if (/telegram/i.test(n)) return 'telegram'
  if (/clima|tiempo|weather/i.test(n)) return 'clima'
  if (/navegador|browser|web|url/i.test(n)) return 'navegador'
  if (/archivo|documento|pdf|file|repositorio/i.test(n)) return 'documento'
  if (/pantalla|screen/i.test(n)) return 'pantalla'
  return 'herramienta'
}

/** Describe una llamada a herramienta en lenguaje natural. */
export function describirHerramienta(nombre: string, argumentos: Args | undefined, estado: EstadoTarjeta = 'ok'): DescripcionHerramienta {
  const a = argumentos ?? {}
  const e = estado
  const destino = mayuscula(argTexto(a, ...DESTINO)) || 'tu contacto'
  const mensaje = argTexto(a, ...MENSAJE)
  const consulta = argTexto(a, ...CONSULTA)

  if (nombre.startsWith('navegador_')) return navegador(nombre.slice('navegador_'.length), a, e)

  switch (nombre) {
    // correo y calendario
    case 'correo_no_leidos':
      return { icono: 'documento', texto: fase(e, 'Revisando tu correo', 'Correo revisado', 'Revisar tu correo') }
    case 'correo_buscar':
      return { icono: 'documento', texto: consulta ? fase(e, `Buscando «${recortar(consulta, 40)}» en tu correo`, `Correos de «${recortar(consulta, 40)}»`, 'Buscar en tu correo') : fase(e, 'Buscando en tu correo', 'Búsqueda de correo hecha', 'Buscar en tu correo') }
    case 'correo_leer':
      return { icono: 'documento', texto: fase(e, 'Leyendo un correo', 'Correo leído', 'Leer el correo') }
    case 'correo_enviar': {
      const para = argTexto(a, 'para')
      const asunto = argTexto(a, 'asunto')
      return {
        icono: 'documento',
        texto: fase(e, para ? `Enviando correo a ${recortar(para, 40)}` : 'Enviando correo', para ? `Correo enviado a ${recortar(para, 40)}` : 'Correo enviado', para ? `Enviar correo a ${recortar(para, 40)}` : 'Enviar correo'),
        extracto: asunto ? `«${recortar(asunto, 80)}»` : undefined
      }
    }
    case 'correo_responder':
      return { icono: 'documento', texto: fase(e, 'Respondiendo el correo', 'Respuesta enviada', 'Responder el correo'), extracto: argTexto(a, 'cuerpo') ? `«${recortar(argTexto(a, 'cuerpo'), 80)}»` : undefined }
    case 'calendario_eventos':
      return { icono: 'reloj', texto: fase(e, 'Consultando tu agenda', 'Agenda consultada', 'Consultar tu agenda') }
    case 'calendario_crear': {
      const t = argTexto(a, 'titulo')
      return { icono: 'reloj', texto: fase(e, t ? `Agendando «${recortar(t, 40)}»` : 'Creando un evento', t ? `«${recortar(t, 40)}» agendado` : 'Evento creado', t ? `Agendar «${recortar(t, 40)}»` : 'Crear el evento') }
    }
    case 'calendario_borrar':
      return { icono: 'reloj', texto: fase(e, 'Borrando un evento del calendario', 'Evento borrado del calendario', 'Borrar el evento') }
    case 'enviar_whatsapp':
      return {
        icono: 'whatsapp',
        texto: fase(e, `Enviando WhatsApp a ${destino}`, `WhatsApp enviado a ${destino}`, `Enviar WhatsApp a ${destino}`),
        extracto: mensaje ? `«${recortar(mensaje, 80)}»` : undefined
      }
    case 'enviar_telegram':
      return {
        icono: 'telegram',
        texto: fase(e, `Enviando Telegram a ${destino}`, `Telegram enviado a ${destino}`, `Enviar Telegram a ${destino}`),
        extracto: mensaje ? `«${recortar(mensaje, 80)}»` : undefined
      }
    case 'reproducir_musica': {
      const plataforma = argTexto(a, 'plataforma', 'servicio', 'app')
      const donde = plataforma ? `En ${mayuscula(plataforma)}` : undefined
      return {
        icono: 'musica',
        texto: consulta
          ? fase(e, `Buscando «${recortar(consulta, 40)}»`, `Reproduciendo «${recortar(consulta, 40)}»`, `Reproducir «${recortar(consulta, 40)}»`)
          : fase(e, 'Poniendo música', 'Música en marcha', 'Poner música'),
        extracto: donde
      }
    }
    case 'control_musica':
    case 'control_multimedia':
      return { icono: 'musica', texto: fase(e, 'Controlando la reproducción', 'Reproducción actualizada', 'Controlar la reproducción') }
    case 'ver_pantalla':
      return { icono: 'pantalla', texto: fase(e, 'Mirando tu pantalla', 'Pantalla analizada', 'Mirar tu pantalla') }
    case 'leer_pantalla':
      return { icono: 'pantalla', texto: fase(e, 'Leyendo el texto de tu pantalla', 'Texto de la pantalla leído', 'Leer tu pantalla') }
    case 'captura_pantalla':
      return { icono: 'pantalla', texto: fase(e, 'Tomando una captura de pantalla', 'Captura de pantalla guardada', 'Tomar una captura') }
    case 'ver_camara':
      return { icono: 'camara', texto: fase(e, 'Mirando por la cámara', 'Imagen de la cámara analizada', 'Mirar por la cámara') }
    case 'leer_documento': {
      const f = archivo(argTexto(a, 'ruta', 'archivo', 'path', 'documento'))
      return { icono: 'documento', texto: fase(e, f ? `Leyendo ${f}` : 'Leyendo el documento', f ? `${f} leído` : 'Documento leído', f ? `Leer ${f}` : 'Leer el documento') }
    }
    case 'describir_imagen': {
      const f = archivo(argTexto(a, 'ruta', 'archivo', 'path', 'imagen'))
      return { icono: 'imagen', texto: fase(e, f ? `Analizando ${f}` : 'Analizando la imagen', 'Imagen analizada', 'Analizar la imagen') }
    }
    case 'guardar_contacto': {
      const n = mayuscula(argTexto(a, 'nombre', 'name', 'contacto')) || 'el contacto'
      return { icono: 'contacto', texto: fase(e, `Guardando a ${n} en tus contactos`, `${n} guardado en tus contactos`, `Guardar a ${n}`) }
    }
    case 'buscar_contacto':
    case 'listar_contactos':
      return { icono: 'contacto', texto: fase(e, 'Buscando en tus contactos', 'Contactos consultados', 'Buscar en tus contactos') }
    case 'borrar_contacto':
      return { icono: 'contacto', texto: fase(e, `Borrando a ${destino} de tus contactos`, `${destino} borrado de tus contactos`, `Borrar a ${destino}`) }
    case 'buscar_web':
      return { icono: 'web', texto: consulta ? fase(e, `Buscando «${recortar(consulta, 40)}» en internet`, `Resultados de «${recortar(consulta, 40)}»`) : fase(e, 'Buscando en internet', 'Búsqueda hecha') }
    case 'abrir_url': {
      const url = argTexto(a, 'url', 'direccion')
      return { icono: 'navegador', texto: fase(e, url ? `Abriendo ${dominio(url)}` : 'Abriendo el enlace', url ? `${dominio(url)} abierto` : 'Enlace abierto') }
    }
    // archivos: con el nombre, para que el orbe flotante cuente qué está haciendo
    case 'crear_archivo':
    case 'crear_carpeta':
    case 'editar_archivo':
    case 'eliminar_archivo':
    case 'renombrar_archivo':
    case 'abrir_carpeta': {
      const ruta = argTexto(a, 'nombre', 'ruta', 'carpeta')
      const n = ruta ? `«${recortar(ruta.split(/[\\/]/).filter(Boolean).pop() ?? ruta, 40)}»` : ''
      const nuevo = argTexto(a, 'nuevo_nombre')
      const textos: Record<string, [string, string, string]> = {
        crear_archivo: [`Creando ${n || 'el archivo'}`, `${n || 'Archivo'} creado`, `Crear ${n || 'el archivo'}`],
        crear_carpeta: [`Creando la carpeta ${n}`.trim(), n ? `Carpeta ${n} creada` : 'Carpeta creada', `Crear la carpeta ${n}`.trim()],
        editar_archivo: [`Editando ${n || 'el archivo'}`, `${n || 'Archivo'} actualizado`, `Editar ${n || 'el archivo'}`],
        eliminar_archivo: [`Mandando ${n || 'el archivo'} a la papelera`, `${n || 'Archivo'} en la papelera`, `Borrar ${n || 'el archivo'}`],
        renombrar_archivo: [
          nuevo ? `Renombrando ${n} a «${recortar(nuevo, 40)}»` : `Moviendo ${n || 'el archivo'}`,
          nuevo ? `Ahora se llama «${recortar(nuevo, 40)}»` : `${n || 'Archivo'} movido`,
          nuevo ? `Renombrar ${n} a «${recortar(nuevo, 40)}»` : `Mover ${n || 'el archivo'}`
        ],
        abrir_carpeta: [`Abriendo ${n || 'la carpeta'}`, `${n || 'Carpeta'} abierta`, `Abrir ${n || 'la carpeta'}`]
      }
      const [ahora, hecho, pendiente] = textos[nombre]!
      return { icono: 'documento', texto: fase(e, ahora, hecho, pendiente) }
    }
    case 'abrir_aplicacion': {
      const app = mayuscula(argTexto(a, 'nombre', 'aplicacion', 'app', 'consulta'))
      return { icono: 'app', texto: fase(e, app ? `Abriendo ${recortar(app, 40)}` : 'Abriendo la aplicación', app ? `${recortar(app, 40)} abierto` : 'Aplicación abierta') }
    }
    case 'clima':
    case 'clima_actual': {
      const c = mayuscula(argTexto(a, 'ciudad', 'lugar', 'ubicacion'))
      return { icono: 'clima', texto: fase(e, c ? `Consultando el tiempo en ${c}` : 'Consultando el tiempo', c ? `Tiempo en ${c}` : 'Tiempo consultado') }
    }
    case 'control_volumen':
    case 'volumen':
      return { icono: 'volumen', texto: fase(e, 'Ajustando el volumen', 'Volumen ajustado') }
    case 'recordar':
      return { icono: 'memoria', texto: fase(e, 'Guardando un recuerdo', 'Lo recordaré') }
    case 'buscar_recuerdos':
      return { icono: 'memoria', texto: fase(e, 'Buscando en la memoria', 'Memoria consultada') }
    case 'ejecutar_powershell':
      return { icono: 'terminal', texto: fase(e, 'Ejecutando un comando', 'Comando ejecutado', 'Ejecutar un comando') }
    case 'hora_fecha':
    case 'temporizador':
    case 'recordatorio':
      return { icono: 'reloj', texto: fase(e, nombre === 'hora_fecha' ? 'Mirando la hora' : 'Programando un aviso', nombre === 'hora_fecha' ? 'Hora consultada' : 'Aviso programado') }
    default: {
      const legible = mayuscula(nombre.replace(/^mcp__|^plugin__/, '').replace(/[_-]+/g, ' '))
      return { icono: iconoPorNombre(nombre), texto: legible }
    }
  }
}

/* ───────────── Vista previa de mensajes (confirmación) ───────────── */

export interface VistaPreviaMensaje {
  app: MessagingApp
  destinatario: string
  /** teléfono o usuario si viene en los argumentos */
  detalle?: string
  texto: string
  adjunto?: string
}

export function vistaPreviaMensaje(herramienta: string, argumentos: Args | undefined): VistaPreviaMensaje | null {
  const app: MessagingApp | null = herramienta === 'enviar_whatsapp' ? 'whatsapp' : herramienta === 'enviar_telegram' ? 'telegram' : null
  if (!app) return null
  const a = argumentos ?? {}
  const destinatario = mayuscula(argTexto(a, 'contacto', 'destinatario', 'para', 'nombre', 'a', 'chat')) || argTexto(a, 'telefono', 'numero', 'usuario') || 'Contacto'
  const detalleBruto = argTexto(a, 'telefono', 'numero', 'usuario', 'telegramUser')
  const detalle = detalleBruto && detalleBruto !== destinatario ? (app === 'telegram' && !/^[+\d]/.test(detalleBruto) ? `@${detalleBruto.replace(/^@/, '')}` : detalleBruto) : undefined
  const adjunto = argTexto(a, ...ADJUNTO)
  return { app, destinatario, detalle, texto: argTexto(a, ...MENSAJE), adjunto: adjunto ? archivo(adjunto) : undefined }
}
