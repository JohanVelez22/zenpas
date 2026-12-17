/** Gmail API y Google Calendar API por REST (sin SDK). */
import type { ClienteApi } from './http'
import {
  asuntoRespuesta,
  codificarBase64Url,
  construirMensaje,
  decodificarBase64Url,
  decodificarEntidades,
  decodificarTexto,
  htmlATexto,
  limpiarTexto,
  parsearDirecciones,
  unaLinea,
  type Direccion
} from './mime'
import { fechaLocalISO, zonaHorariaLocal } from './fechas'
import { ErrorCuenta, type CorreoCompleto, type CorreoNuevo, type CorreoResumen, type EventoCalendario, type EventoNuevo, type ProveedorCalendario, type ProveedorCorreo } from './tipos'

export const BASE_GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me/'
export const BASE_CALENDAR = 'https://www.googleapis.com/calendar/v3/'

/* ───────────────────────── Forma de las respuestas ───────────────────────── */

export interface ParteGmail {
  partId?: string
  mimeType?: string
  filename?: string
  headers?: { name: string; value: string }[]
  body?: { size?: number; data?: string; attachmentId?: string }
  parts?: ParteGmail[]
}

export interface MensajeGmail {
  id: string
  threadId?: string
  labelIds?: string[]
  snippet?: string
  internalDate?: string
  payload?: ParteGmail
}

export interface EventoGoogle {
  id: string
  status?: string
  summary?: string
  location?: string
  description?: string
  start?: { dateTime?: string; date?: string; timeZone?: string }
  end?: { dateTime?: string; date?: string; timeZone?: string }
}

/* ───────────────────────── Mapeo ───────────────────────── */

export function encabezado(p: ParteGmail | undefined, nombre: string): string {
  const n = nombre.toLowerCase()
  return p?.headers?.find((h) => h.name.toLowerCase() === n)?.value ?? ''
}

function charsetDe(p: ParteGmail): string | undefined {
  return /charset\s*=\s*"?([^";\s]+)/i.exec(encabezado(p, 'Content-Type'))?.[1]
}

/** Recorre el árbol MIME de Gmail: prefiere text/plain; si no hay, convierte el text/html. */
export function extraerCuerpoGmail(raiz: ParteGmail | undefined): { texto: string; adjuntos: string[] } {
  const planos: string[] = []
  const htmls: string[] = []
  const adjuntos: string[] = []
  const visitar = (p: ParteGmail, profundidad: number): void => {
    if (profundidad > 20) return
    const tipo = (p.mimeType ?? '').toLowerCase()
    const disp = encabezado(p, 'Content-Disposition').toLowerCase()
    if (p.filename && (disp.startsWith('attachment') || p.body?.attachmentId)) {
      adjuntos.push(p.filename)
      return
    }
    if (p.parts?.length) {
      for (const h of p.parts) visitar(h, profundidad + 1)
      return
    }
    const datos = p.body?.data
    if (!datos) return
    const texto = decodificarTexto(decodificarBase64Url(datos), charsetDe(p))
    if (tipo === 'text/plain') planos.push(texto)
    else if (tipo === 'text/html') htmls.push(texto)
  }
  if (raiz) visitar(raiz, 0)
  const texto = planos.length ? limpiarTexto(planos.join('\n\n')) : htmls.length ? htmlATexto(htmls.join('\n')) : ''
  return { texto, adjuntos }
}

export function mapearMensajeGmail(m: MensajeGmail): CorreoResumen {
  const fechaHdr = Date.parse(encabezado(m.payload, 'Date'))
  return {
    id: m.id,
    de: limpiarTexto(encabezado(m.payload, 'From')) || '(remitente desconocido)',
    asunto: limpiarTexto(encabezado(m.payload, 'Subject')) || '(sin asunto)',
    fecha: Number(m.internalDate) || (Number.isFinite(fechaHdr) ? fechaHdr : 0),
    // Gmail entrega el snippet con entidades HTML (&#39;, &amp;…)
    fragmento: unaLinea(decodificarEntidades(m.snippet ?? ''), 200),
    noLeido: m.labelIds?.includes('UNREAD') ?? false
  }
}

const separarLista = (v: string): string[] =>
  v
    ? v
        .split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
        .map((s) => s.trim())
        .filter(Boolean)
    : []

export function mapearMensajeGmailCompleto(m: MensajeGmail): CorreoCompleto {
  const base = mapearMensajeGmail(m)
  const cuerpo = extraerCuerpoGmail(m.payload)
  return {
    ...base,
    para: separarLista(encabezado(m.payload, 'To')),
    cc: separarLista(encabezado(m.payload, 'Cc')),
    texto: cuerpo.texto || base.fragmento,
    adjuntos: cuerpo.adjuntos,
    messageId: encabezado(m.payload, 'Message-ID') || encabezado(m.payload, 'Message-Id') || undefined,
    referencias: encabezado(m.payload, 'References') || undefined,
    hiloId: m.threadId,
    responderA: encabezado(m.payload, 'Reply-To') || encabezado(m.payload, 'From') || undefined
  }
}

/** Fecha de Google: dateTime (con zona) o date (todo el día, en hora local). */
function instante(x: EventoGoogle['start']): { ms: number; todoElDia: boolean } {
  if (x?.dateTime) return { ms: Date.parse(x.dateTime), todoElDia: false }
  if (x?.date) {
    const [a, m, d] = x.date.split('-').map(Number)
    return { ms: new Date(a, m - 1, d).getTime(), todoElDia: true }
  }
  return { ms: 0, todoElDia: false }
}

export function mapearEventoGoogle(e: EventoGoogle): EventoCalendario {
  const ini = instante(e.start)
  const fin = instante(e.end)
  return {
    id: e.id,
    titulo: limpiarTexto(e.summary ?? '') || '(sin título)',
    inicio: ini.ms,
    fin: fin.ms || ini.ms,
    todoElDia: ini.todoElDia,
    lugar: e.location ? limpiarTexto(e.location) : undefined,
    descripcion: e.description ? unaLinea(/<[a-z][\s\S]*>/i.test(e.description) ? htmlATexto(e.description) : e.description, 300) : undefined
  }
}

const soloFecha = (d: Date): string => fechaLocalISO(d).slice(0, 10)

export function eventoAGoogle(e: EventoNuevo, zona = zonaHorariaLocal()): Record<string, unknown> {
  const cuerpo: Record<string, unknown> = { summary: e.titulo }
  if (e.lugar) cuerpo['location'] = e.lugar
  if (e.descripcion) cuerpo['description'] = e.descripcion
  if (e.todoElDia) {
    cuerpo['start'] = { date: soloFecha(e.inicio) }
    cuerpo['end'] = { date: soloFecha(e.fin) }
  } else {
    cuerpo['start'] = { dateTime: e.inicio.toISOString(), timeZone: zona }
    cuerpo['end'] = { dateTime: e.fin.toISOString(), timeZone: zona }
  }
  return cuerpo
}

/* ───────────────────────── Proveedores ───────────────────────── */

const CABECERAS_METADATOS = ['From', 'Subject', 'Date']

export function crearCorreoGoogle(api: ClienteApi, remitente: () => Direccion): ProveedorCorreo {
  const listar = async (q: string, max: number): Promise<CorreoResumen[]> => {
    const lista = await api.pedir<{ messages?: { id: string }[] }>(BASE_GMAIL + 'messages', { query: { q, maxResults: max } })
    const ids = (lista?.messages ?? []).slice(0, max).map((m) => m.id)
    const mensajes = await Promise.all(
      ids.map((id) =>
        api.pedir<MensajeGmail>(BASE_GMAIL + `messages/${encodeURIComponent(id)}?format=metadata&${CABECERAS_METADATOS.map((h) => `metadataHeaders=${h}`).join('&')}`)
      )
    )
    return mensajes.filter(Boolean).map(mapearMensajeGmail)
  }
  const obtener = (id: string): Promise<MensajeGmail> => api.pedir<MensajeGmail>(BASE_GMAIL + `messages/${encodeURIComponent(id)}`, { query: { format: 'full' } })

  return {
    noLeidos: (max) => listar('is:unread in:inbox', max),
    buscar: (consulta, max) => listar(consulta, max),
    async leer(id, marcarLeido) {
      const m = await obtener(id)
      const correo = mapearMensajeGmailCompleto(m)
      if (marcarLeido && correo.noLeido) {
        await api.pedir(BASE_GMAIL + `messages/${encodeURIComponent(id)}/modify`, { method: 'POST', json: { removeLabelIds: ['UNREAD'] } })
      }
      return correo
    },
    async enviar(c: CorreoNuevo) {
      const raw = construirMensaje({ de: remitente(), para: parsearDirecciones(c.para), cc: parsearDirecciones(c.cc), asunto: c.asunto, cuerpo: c.cuerpo })
      await api.pedir(BASE_GMAIL + 'messages/send', { method: 'POST', json: { raw: codificarBase64Url(raw) } })
    },
    async responder(id, cuerpo) {
      const original = mapearMensajeGmailCompleto(await obtener(id))
      const destino = parsearDirecciones(original.responderA ?? original.de)
      if (!destino.length) throw new ErrorCuenta('No sé a quién responder: el correo original no tiene remitente.')
      const asunto = asuntoRespuesta(original.asunto)
      const raw = construirMensaje({
        de: remitente(),
        para: destino.slice(0, 1),
        asunto,
        cuerpo,
        inReplyTo: original.messageId,
        references: original.referencias
      })
      await api.pedir(BASE_GMAIL + 'messages/send', { method: 'POST', json: { raw: codificarBase64Url(raw), threadId: original.hiloId } })
      return { para: destino[0].email, asunto }
    }
  }
}

export function crearCalendarioGoogle(api: ClienteApi): ProveedorCalendario {
  const base = BASE_CALENDAR + 'calendars/primary/events'
  return {
    async eventos(desde, hasta, max) {
      const r = await api.pedir<{ items?: EventoGoogle[] }>(base, {
        query: { timeMin: desde.toISOString(), timeMax: hasta.toISOString(), singleEvents: true, orderBy: 'startTime', maxResults: max, timeZone: zonaHorariaLocal() }
      })
      return (r?.items ?? []).filter((e) => e.status !== 'cancelled').map(mapearEventoGoogle)
    },
    async crear(e) {
      return mapearEventoGoogle(await api.pedir<EventoGoogle>(base, { method: 'POST', json: eventoAGoogle(e) }))
    },
    async borrar(id) {
      await api.pedir(`${base}/${encodeURIComponent(id)}`, { method: 'DELETE' })
    }
  }
}

/** Correo de la cuenta autorizada. */
export async function perfilGoogle(api: ClienteApi): Promise<string> {
  const p = await api.pedir<{ emailAddress?: string }>(BASE_GMAIL + 'profile')
  if (!p?.emailAddress) throw new ErrorCuenta('Google no devolvió la dirección de la cuenta.')
  return p.emailAddress
}
