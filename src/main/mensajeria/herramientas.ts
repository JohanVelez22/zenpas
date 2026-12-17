/** Herramientas del asistente para contactos y mensajería (WhatsApp y Telegram). */
import type { Contact, MessagingApp } from '@shared/types'
import type { SettingsStore } from '../contratos'
import { fallo, ok, type Entorno, type Herramienta } from '../herramientas/tipos'
import type { ContactStore } from './contactos'
import { normalizarUsuarioTelegram } from './contactos'
import { comprobarArchivo, componerContenido, MAX_MENSAJE, MAX_PIE, resolverRutaArchivo, type ContenidoEnvio, type DestinoMensaje } from './envio'
import { enviarTelegram } from './telegram'
import { formatearTelefono, normalizarTelefono, pareceTelefono } from './telefono'
import { enviarWhatsApp } from './whatsapp'

export interface DependenciasMensajeria {
  entorno: Entorno
  settings: SettingsStore
  contactos: ContactStore
}

const NOMBRE_APP: Record<MessagingApp, string> = { whatsapp: 'WhatsApp', telegram: 'Telegram' }

/* ───────────────────────── Resolución del destinatario ───────────────────────── */

export type Resolucion = { tipo: 'ok'; destino: DestinoMensaje; contacto?: Contact } | { tipo: 'error'; mensaje: string; corto: string }

function describir(c: Contact): string {
  const datos = [c.phone ? formatearTelefono(c.phone) : '', c.telegramUser ? '@' + c.telegramUser : ''].filter(Boolean).join(', ')
  return datos ? `${c.name} (${datos})` : c.name
}

/**
 * Convierte lo que dijo el modelo (nombre, alias, teléfono o @usuario) en un destino concreto.
 * Si es ambiguo o desconocido devuelve un error redactado para que el modelo pregunte al usuario.
 */
export function resolverDestinatario(texto: string, app: MessagingApp, contactos: ContactStore, codigoPais: string): Resolucion {
  const t = String(texto ?? '').trim()
  if (!t) return { tipo: 'error', mensaje: 'Falta el destinatario. Pregunta al usuario a quién quiere escribir.', corto: 'falta el destinatario' }

  // @usuario o enlace t.me (solo Telegram)
  if (app === 'telegram' && /^(@|(https?:\/\/)?(www\.)?t\.me\/)/i.test(t)) {
    let usuario: string
    try {
      usuario = normalizarUsuarioTelegram(t)
    } catch (e) {
      return { tipo: 'error', mensaje: (e as Error).message, corto: 'usuario de Telegram no válido' }
    }
    const c = contactos.list().find((x) => x.telegramUser?.toLowerCase() === usuario.toLowerCase())
    return { tipo: 'ok', destino: { nombre: c?.name ?? '@' + usuario, telegramUser: usuario, telefono: c?.phone }, contacto: c }
  }

  // teléfono escrito directamente
  if (pareceTelefono(t)) {
    let tel: string
    try {
      tel = normalizarTelefono(t, codigoPais)
    } catch (e) {
      return { tipo: 'error', mensaje: `${(e as Error).message} Pide al usuario el número completo con prefijo de país.`, corto: 'teléfono no válido' }
    }
    const c = contactos.list().find((x) => x.phone === tel)
    const destino: DestinoMensaje = { nombre: c?.name ?? formatearTelefono(tel), telefono: tel }
    if (c?.telegramUser) destino.telegramUser = c.telegramUser
    return { tipo: 'ok', destino, contacto: c }
  }

  const r = contactos.buscar(t, codigoPais)
  if (!r.mejor) {
    if (r.alternativas.length)
      return {
        tipo: 'error',
        mensaje: `No tengo ningún contacto llamado «${t}». Los más parecidos son: ${r.alternativas.map(describir).join('; ')}. Pregunta al usuario si se refiere a alguno de ellos o pídele el número de teléfono.`,
        corto: 'contacto no encontrado'
      }
    return {
      tipo: 'error',
      mensaje: `No encuentro a «${t}» en los contactos. Pide al usuario el número de teléfono (con prefijo de país)${app === 'telegram' ? ' o su @usuario de Telegram' : ''} y ofrécele guardarlo con guardar_contacto.`,
      corto: 'contacto no encontrado'
    }
  }
  if (r.ambiguo) {
    const lista = [r.mejor, ...r.alternativas].map(describir).join('; ')
    return {
      tipo: 'error',
      mensaje: `Hay varios contactos que encajan con «${t}»: ${lista}. Pregunta al usuario a cuál se refiere y vuelve a intentarlo con el nombre completo.`,
      corto: 'hay varios contactos posibles'
    }
  }
  const c = r.mejor
  if (app === 'telegram' && !c.telegramUser && !c.phone)
    return {
      tipo: 'error',
      mensaje: `${c.name} no tiene usuario de Telegram ni teléfono guardado. Pide al usuario su @usuario de Telegram y guárdalo con guardar_contacto.`,
      corto: 'sin usuario de Telegram'
    }
  const destino: DestinoMensaje = { nombre: c.name }
  if (c.phone) destino.telefono = c.phone
  if (c.telegramUser) destino.telegramUser = c.telegramUser
  return { tipo: 'ok', destino, contacto: c }
}

/* ───────────────────────── Resumen de confirmación ───────────────────────── */

function cita(t: string): string {
  return `"${t}"`
}

/** Frase exacta que se muestra en el diálogo de confirmación. */
export function resumenEnvio(app: MessagingApp, resolucion: Resolucion, contenido: ContenidoEnvio, destinatarioPedido: string): string {
  const nombreApp = NOMBRE_APP[app]
  if (resolucion.tipo === 'error') return `Enviar por ${nombreApp} a «${destinatarioPedido}» (no se enviará: ${resolucion.corto})`
  const d = resolucion.destino
  let quien: string
  if (app === 'telegram' && d.telegramUser) quien = `${d.nombre} (@${d.telegramUser})`
  else if (d.telefono) quien = d.nombre === formatearTelefono(d.telefono) ? d.nombre : `${d.nombre} (${formatearTelefono(d.telefono)})`
  else quien = `${d.nombre} (sin teléfono guardado: se abrirá el primer chat que coincida con ese nombre)`

  const lineas: string[] = []
  if (contenido.archivo) {
    if (contenido.textoAntes) lineas.push(`Enviar por ${nombreApp} a ${quien}: ${cita(contenido.textoAntes)}`, `y después el archivo ${contenido.archivo}`)
    else lineas.push(`Enviar por ${nombreApp} a ${quien} el archivo ${contenido.archivo}`)
    if (contenido.pie) lineas.push(`con el texto: ${cita(contenido.pie)}`)
  } else {
    lineas.push(`Enviar por ${nombreApp} a ${quien}: ${cita(contenido.texto ?? '')}`)
  }
  return lineas.join('\n')
}

/* ───────────────────────── Herramientas ───────────────────────── */

export function crearHerramientasMensajeria(deps: DependenciasMensajeria): Herramienta[] {
  const { entorno, settings, contactos } = deps
  const codigoPais = (): string => settings.get().defaultCountryCode ?? ''

  const contenidoDe = (args: Record<string, unknown>): ContenidoEnvio => {
    const ruta = typeof args['archivo'] === 'string' && args['archivo'].trim() ? resolverRutaArchivo(args['archivo'], entorno.rutas.inicio) : ''
    return componerContenido({ mensaje: args['mensaje'], archivo: ruta || undefined, pie: args['pie'] })
  }

  const parametrosEnvio = (app: MessagingApp) => ({
    type: 'object' as const,
    properties: {
      destinatario: {
        type: 'string',
        minLength: 1,
        maxLength: 120,
        description:
          app === 'telegram'
            ? 'Nombre o alias del contacto ("mamá", "mi jefe"), @usuario de Telegram o teléfono con prefijo de país'
            : 'Nombre o alias del contacto ("mamá", "mi jefe") o número de teléfono (mejor con prefijo de país, p. ej. +57 300 123 4567)'
      },
      mensaje: { type: 'string', maxLength: MAX_MENSAJE, description: 'Texto exacto a enviar (puede tener emoji y saltos de línea)' },
      archivo: { type: 'string', maxLength: 1000, description: 'Ruta de una imagen o archivo a enviar (opcional)' },
      pie: { type: 'string', maxLength: MAX_PIE, description: 'Texto que acompaña al archivo (opcional)' }
    },
    required: ['destinatario']
  })

  const herramientaEnvio = (app: MessagingApp): Herramienta => {
    const nombreApp = NOMBRE_APP[app]
    return {
      name: app === 'whatsapp' ? 'enviar_whatsapp' : 'enviar_telegram',
      description:
        `Envía un mensaje de ${nombreApp} (texto y/o una imagen o archivo) desde la app de escritorio de ${nombreApp} en Windows. ` +
        'El usuario siempre confirma antes. Usa el texto EXACTO que el usuario quiere enviar. ' +
        'Si el destinatario es ambiguo o no está en los contactos, la herramienta lo dice: pregunta al usuario en lugar de adivinar.',
      parameters: parametrosEnvio(app),
      risk: 'peligroso',
      source: 'integrada',
      timeoutMs: 130_000,
      resumen: (args) => resumenEnvio(app, resolverDestinatario(String(args['destinatario'] ?? ''), app, contactos, codigoPais()), contenidoDe(args), String(args['destinatario'] ?? '')),
      async run(args, { signal }) {
        const contenido = contenidoDe(args)
        if (!contenido.texto && !contenido.archivo) return fallo('Falta el mensaje o el archivo a enviar. Pregunta al usuario qué quiere enviar.')
        const res = resolverDestinatario(String(args['destinatario'] ?? ''), app, contactos, codigoPais())
        if (res.tipo === 'error') return fallo(res.mensaje)
        if (contenido.archivo) {
          try {
            await comprobarArchivo(contenido.archivo)
          } catch (e) {
            return fallo((e as Error).message)
          }
        }
        const r = app === 'whatsapp' ? await enviarWhatsApp(entorno, res.destino, contenido, { signal }) : await enviarTelegram(entorno, res.destino, contenido, { signal })
        const data = { app, destinatario: res.destino.nombre, telefono: res.destino.telefono, enviado: r.enviado, via: r.via }
        return r.ok ? ok(r.mensaje, data) : fallo(r.mensaje)
      }
    }
  }

  return [
    herramientaEnvio('whatsapp'),
    herramientaEnvio('telegram'),
    {
      name: 'abrir_chat',
      description: 'Abre el chat con un contacto en WhatsApp o Telegram (app de escritorio de Windows) sin enviar nada.',
      parameters: {
        type: 'object',
        properties: {
          app: { type: 'string', enum: ['whatsapp', 'telegram'], description: 'Por defecto, la app preferida del contacto o WhatsApp' },
          destinatario: { type: 'string', minLength: 1, maxLength: 120, description: 'Nombre o alias del contacto, teléfono o @usuario' }
        },
        required: ['destinatario']
      },
      risk: 'moderado',
      source: 'integrada',
      timeoutMs: 90_000,
      resumen: (args) => {
        const app = elegirApp(args)
        const res = resolverDestinatario(String(args['destinatario'] ?? ''), app, contactos, codigoPais())
        return res.tipo === 'ok' ? `Abrir el chat de ${NOMBRE_APP[app]} con ${res.destino.nombre}` : `Abrir el chat de ${NOMBRE_APP[app]} con «${String(args['destinatario'])}»`
      },
      async run(args, { signal }) {
        const app = elegirApp(args)
        const res = resolverDestinatario(String(args['destinatario'] ?? ''), app, contactos, codigoPais())
        if (res.tipo === 'error') return fallo(res.mensaje)
        const r =
          app === 'whatsapp' ? await enviarWhatsApp(entorno, res.destino, {}, { modo: 'abrir', signal }) : await enviarTelegram(entorno, res.destino, {}, { modo: 'abrir', signal })
        return r.ok ? ok(r.mensaje, { app, destinatario: res.destino.nombre, via: r.via }) : fallo(r.mensaje)
      }
    },
    {
      name: 'guardar_contacto',
      description:
        'Guarda o actualiza un contacto para poder escribirle por WhatsApp o Telegram por su nombre o alias ("mamá", "mi jefe"). ' +
        'Si ya existe un contacto con ese nombre, se actualizan los datos indicados.',
      parameters: {
        type: 'object',
        properties: {
          nombre: { type: 'string', minLength: 1, maxLength: 100 },
          telefono: { type: 'string', maxLength: 40, description: 'Teléfono; sin prefijo se usa el país por defecto' },
          telegram: { type: 'string', maxLength: 64, description: 'Usuario de Telegram (con o sin @)' },
          alias: { type: 'array', items: { type: 'string', maxLength: 60 }, maxItems: 20, description: 'Otras formas de llamarlo: "mamá", "mi jefe"…' },
          app_preferida: { type: 'string', enum: ['whatsapp', 'telegram'] }
        },
        required: ['nombre']
      },
      risk: 'seguro',
      source: 'integrada',
      async run(args) {
        const nombre = String(args['nombre'] ?? '').trim()
        const existente = contactos.list().find((c) => normalizarClave(c.name) === normalizarClave(nombre))
        const alias = Array.isArray(args['alias']) ? (args['alias'] as unknown[]).map(String) : typeof args['alias'] === 'string' ? [args['alias']] : []
        try {
          const guardado = contactos.save(
            {
              id: existente?.id,
              // misma persona: se conserva la forma original del nombre (mayúsculas y acentos)
              name: existente?.name ?? nombre,
              aliases: [...(existente?.aliases ?? []), ...alias],
              phone: typeof args['telefono'] === 'string' && args['telefono'].trim() ? args['telefono'] : existente?.phone,
              telegramUser: typeof args['telegram'] === 'string' && args['telegram'].trim() ? args['telegram'] : existente?.telegramUser,
              preferredApp: (args['app_preferida'] as MessagingApp | undefined) ?? existente?.preferredApp
            },
            codigoPais()
          )
          return ok(`${existente ? 'Actualicé' : 'Guardé'} el contacto ${describir(guardado)}${guardado.aliases.length ? `, alias: ${guardado.aliases.join(', ')}` : ''}.`, guardado)
        } catch (e) {
          return fallo(`No pude guardar el contacto: ${(e as Error).message}`)
        }
      }
    },
    {
      name: 'buscar_contacto',
      description: 'Busca un contacto por nombre, alias o teléfono y devuelve sus datos (teléfono, usuario de Telegram, alias).',
      parameters: { type: 'object', properties: { nombre: { type: 'string', minLength: 1, maxLength: 120 } }, required: ['nombre'] },
      risk: 'seguro',
      source: 'integrada',
      async run(args) {
        const consulta = String(args['nombre'] ?? '')
        const r = contactos.buscar(consulta, codigoPais())
        if (!r.mejor && !r.alternativas.length) return ok(`No hay ningún contacto que coincida con «${consulta}».`, { contactos: [] })
        const lista = r.mejor ? [r.mejor, ...r.alternativas] : r.alternativas
        const lineas = lista.map((c) => `- ${describir(c)}${c.aliases.length ? ` · alias: ${c.aliases.join(', ')}` : ''}${c.preferredApp ? ` · prefiere ${NOMBRE_APP[c.preferredApp]}` : ''}`)
        const cabecera = !r.mejor ? `No hay coincidencia exacta con «${consulta}»; los más parecidos:` : r.ambiguo ? `Varios contactos encajan con «${consulta}»:` : 'Contacto encontrado:'
        return ok(`${cabecera}\n${lineas.join('\n')}`, { contactos: lista, ambiguo: r.ambiguo })
      }
    },
    {
      name: 'listar_contactos',
      description: 'Lista los contactos guardados en Zenpas.',
      parameters: { type: 'object', properties: {} },
      risk: 'seguro',
      source: 'integrada',
      async run() {
        const lista = contactos.list()
        if (!lista.length) return ok('No hay contactos guardados todavía. Puedes guardarlos con guardar_contacto.', { contactos: [] })
        const max = 200
        const lineas = lista.slice(0, max).map((c) => `- ${describir(c)}${c.aliases.length ? ` · alias: ${c.aliases.join(', ')}` : ''}`)
        return ok(`${lista.length} contacto(s):\n${lineas.join('\n')}${lista.length > max ? `\n… y ${lista.length - max} más.` : ''}`, { contactos: lista })
      }
    }
  ]

  function elegirApp(args: Record<string, unknown>): MessagingApp {
    if (args['app'] === 'telegram' || args['app'] === 'whatsapp') return args['app']
    const r = contactos.buscar(String(args['destinatario'] ?? ''), codigoPais())
    return r.mejor && !r.ambiguo && r.mejor.preferredApp ? r.mejor.preferredApp : 'whatsapp'
  }
}

function normalizarClave(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}
