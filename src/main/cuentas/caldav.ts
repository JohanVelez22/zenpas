/** Calendario CalDAV (RFC 4791) con fetch: REPORT calendar-query, PUT de un .ics y DELETE. */
import { randomUUID } from 'node:crypto'
import { decodificarEntidades, limpiarTexto, unaLinea } from './mime'
import { parsearICal, serializarEvento } from './ical'
import { fechaICalUtc } from './ical'
import { ErrorCuenta, type EventoCalendario, type FetchFn, type ProveedorCalendario } from './tipos'

export interface ConfigCalDav {
  url: string
  usuario: string
  contrasena: () => string | null
  fetch: FetchFn
}

/** Solo HTTPS (o http a la propia máquina): la contraseña viaja en cada petición. */
export function validarUrlCalDav(url: string): URL {
  let u: URL
  try {
    u = new URL(url.trim())
  } catch {
    throw new ErrorCuenta('La dirección CalDAV no es una URL válida.')
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new ErrorCuenta('La dirección CalDAV debe empezar por https://')
  if (u.username || u.password) throw new ErrorCuenta('No pongas el usuario ni la contraseña dentro de la dirección CalDAV.')
  if (!u.pathname.endsWith('/')) u.pathname += '/'
  u.hash = ''
  u.search = ''
  return u
}

/** Extrae href y calendar-data de una respuesta multistatus (cualquier prefijo de espacio de nombres). */
export function extraerRespuestasMultistatus(xml: string): { href: string; datos: string }[] {
  const res: { href: string; datos: string }[] = []
  const reResp = /<(?:[\w-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?response\s*>/gi
  const valor = (bloque: string, etiqueta: string): string => {
    const m = new RegExp(`<(?:[\\w-]+:)?${etiqueta}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${etiqueta}\\s*>`, 'i').exec(bloque)
    if (!m) return ''
    const crudo = m[1]
    const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(crudo)
    return cdata ? cdata[1] : decodificarEntidades(crudo)
  }
  let m: RegExpExecArray | null
  while ((m = reResp.exec(xml))) {
    const href = valor(m[1], 'href').trim()
    const datos = valor(m[1], 'calendar-data')
    if (href && datos) res.push({ href, datos })
  }
  return res
}

export function cuerpoCalendarQuery(desde: Date, hasta: Date): string {
  const a = fechaICalUtc(desde)
  const b = fechaICalUtc(hasta)
  return `<?xml version="1.0" encoding="utf-8"?>
<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop>
    <d:getetag/>
    <c:calendar-data><c:expand start="${a}" end="${b}"/></c:calendar-data>
  </d:prop>
  <c:filter>
    <c:comp-filter name="VCALENDAR">
      <c:comp-filter name="VEVENT">
        <c:time-range start="${a}" end="${b}"/>
      </c:comp-filter>
    </c:comp-filter>
  </c:filter>
</c:calendar-query>`
}

export function crearCalendarioCalDav(cfg: ConfigCalDav): ProveedorCalendario {
  const base = validarUrlCalDav(cfg.url)
  const auth = (): string => {
    const pass = cfg.contrasena()
    if (!pass) throw new ErrorCuenta('Falta la contraseña de la cuenta. Vuelve a conectarla en Ajustes > Correo y calendario.', true)
    return 'Basic ' + Buffer.from(`${cfg.usuario}:${pass}`, 'utf8').toString('base64')
  }
  const pedir = async (url: string, init: RequestInit & { headers?: Record<string, string> }): Promise<Response> => {
    let r: Response
    try {
      r = await cfg.fetch(url, { ...init, headers: { authorization: auth(), ...init.headers }, redirect: 'error', signal: AbortSignal.timeout(30_000) })
    } catch (e) {
      if (e instanceof ErrorCuenta) throw e
      throw new ErrorCuenta(`No pude contactar con el servidor CalDAV: ${(e as Error).message}`)
    }
    if (r.status === 401 || r.status === 403) throw new ErrorCuenta('El servidor CalDAV rechazó el usuario o la contraseña (usa una contraseña de aplicación).', true)
    return r
  }
  /** el id de un evento es su href: debe quedar dentro de la colección configurada (evita enviar la contraseña a otro sitio) */
  const urlDeEvento = (href: string): string => {
    let u: URL
    try {
      u = new URL(href, base)
    } catch {
      throw new ErrorCuenta('El identificador del evento no es válido.')
    }
    if (u.origin !== base.origin || !u.pathname.startsWith(base.pathname) || u.pathname === base.pathname || !u.pathname.endsWith('.ics'))
      throw new ErrorCuenta('El identificador del evento no pertenece a este calendario.')
    return u.toString()
  }

  return {
    async eventos(desde, hasta, max) {
      const r = await pedir(base.toString(), {
        method: 'REPORT',
        headers: { depth: '1', 'content-type': 'application/xml; charset=utf-8' },
        body: cuerpoCalendarQuery(desde, hasta)
      })
      if (r.status !== 207 && !r.ok) throw new ErrorCuenta(`El servidor CalDAV respondió con un error (${r.status}). Revisa la dirección del calendario.`)
      const eventos: EventoCalendario[] = []
      for (const { href, datos } of extraerRespuestasMultistatus(await r.text())) {
        for (const e of parsearICal(datos)) {
          if (e.estado === 'CANCELLED' || e.fin < desde.getTime() || e.inicio > hasta.getTime()) continue
          eventos.push({
            id: href,
            titulo: limpiarTexto(e.titulo),
            inicio: e.inicio,
            fin: e.fin,
            todoElDia: e.todoElDia,
            lugar: e.lugar,
            descripcion: e.descripcion ? unaLinea(e.descripcion, 300) + (e.recurrente ? ' (evento recurrente)' : '') : e.recurrente ? '(evento recurrente)' : undefined
          })
        }
      }
      return eventos.sort((a, b) => a.inicio - b.inicio).slice(0, max)
    },
    async crear(e) {
      const uid = randomUUID()
      const url = new URL(`${uid}.ics`, base).toString()
      const r = await pedir(url, { method: 'PUT', headers: { 'content-type': 'text/calendar; charset=utf-8', 'if-none-match': '*' }, body: serializarEvento({ ...e, uid }) })
      if (!r.ok) throw new ErrorCuenta(`El servidor CalDAV no aceptó el evento (${r.status}).`)
      return { id: new URL(url).pathname, titulo: e.titulo, inicio: e.inicio.getTime(), fin: e.fin.getTime(), todoElDia: e.todoElDia, lugar: e.lugar, descripcion: e.descripcion }
    },
    async borrar(id) {
      const r = await pedir(urlDeEvento(id), { method: 'DELETE' })
      if (!r.ok && r.status !== 404) throw new ErrorCuenta(`El servidor CalDAV no permitió borrar el evento (${r.status}).`)
    }
  }
}

/** Prueba de conexión: un PROPFIND de profundidad 0 sobre la colección. */
export async function probarCalDav(cfg: ConfigCalDav): Promise<void> {
  const base = validarUrlCalDav(cfg.url)
  const pass = cfg.contrasena() ?? ''
  let r: Response
  try {
    r = await cfg.fetch(base.toString(), {
      method: 'PROPFIND',
      headers: {
        authorization: 'Basic ' + Buffer.from(`${cfg.usuario}:${pass}`, 'utf8').toString('base64'),
        depth: '0',
        'content-type': 'application/xml; charset=utf-8'
      },
      body: '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>',
      redirect: 'error',
      signal: AbortSignal.timeout(20_000)
    })
  } catch (e) {
    throw new ErrorCuenta(`No pude contactar con el servidor CalDAV: ${(e as Error).message}`)
  }
  if (r.status === 401 || r.status === 403) throw new ErrorCuenta('El servidor CalDAV rechazó el usuario o la contraseña.')
  if (r.status !== 207 && !r.ok) throw new ErrorCuenta(`La dirección CalDAV no responde como un calendario (${r.status}).`)
  const xml = await r.text()
  if (!/calendar/i.test(xml)) throw new ErrorCuenta('La dirección CalDAV no es una colección de calendario. Usa la URL del calendario concreto.')
}
