/** Outlook / Microsoft 365 a través de Microsoft Graph (REST v1.0, sin SDK). */
import type { ClienteApi } from './http'
import { htmlATexto, limpiarTexto, parsearDirecciones, unaLinea } from './mime'
import { fechaLocalISO } from './fechas'
import { ErrorCuenta, type CorreoCompleto, type CorreoNuevo, type CorreoResumen, type EventoCalendario, type EventoNuevo, type ProveedorCalendario, type ProveedorCorreo } from './tipos'

export const BASE_GRAPH = 'https://graph.microsoft.com/v1.0/'

interface DireccionGraph {
  emailAddress?: { name?: string; address?: string }
}

export interface MensajeGraph {
  id: string
  subject?: string | null
  from?: DireccionGraph | null
  sender?: DireccionGraph | null
  toRecipients?: DireccionGraph[]
  ccRecipients?: DireccionGraph[]
  replyTo?: DireccionGraph[]
  receivedDateTime?: string
  bodyPreview?: string
  isRead?: boolean
  hasAttachments?: boolean
  body?: { contentType?: string; content?: string }
  internetMessageId?: string
  conversationId?: string
}

export interface EventoGraph {
  id: string
  subject?: string | null
  isAllDay?: boolean
  isCancelled?: boolean
  start?: { dateTime: string; timeZone?: string }
  end?: { dateTime: string; timeZone?: string }
  location?: { displayName?: string }
  bodyPreview?: string
}

/* ───────────────────────── Mapeo ───────────────────────── */

export function textoDireccionGraph(d: DireccionGraph | null | undefined): string {
  const a = d?.emailAddress
  if (!a?.address) return a?.name ?? ''
  return a.name && a.name !== a.address ? `${a.name} <${a.address}>` : a.address
}

export function mapearMensajeGraph(m: MensajeGraph): CorreoResumen {
  return {
    id: m.id,
    de: limpiarTexto(textoDireccionGraph(m.from ?? m.sender)) || '(remitente desconocido)',
    asunto: limpiarTexto(m.subject ?? '') || '(sin asunto)',
    fecha: m.receivedDateTime ? Date.parse(m.receivedDateTime) || 0 : 0,
    fragmento: unaLinea(m.bodyPreview ?? '', 200),
    noLeido: m.isRead === false
  }
}

export function mapearMensajeGraphCompleto(m: MensajeGraph): CorreoCompleto {
  const base = mapearMensajeGraph(m)
  const contenido = m.body?.content ?? ''
  const texto = (m.body?.contentType ?? '').toLowerCase() === 'html' ? htmlATexto(contenido) : limpiarTexto(contenido)
  return {
    ...base,
    para: (m.toRecipients ?? []).map(textoDireccionGraph).filter(Boolean),
    cc: (m.ccRecipients ?? []).map(textoDireccionGraph).filter(Boolean),
    texto: texto || base.fragmento,
    adjuntos: m.hasAttachments ? ['(tiene adjuntos)'] : [],
    messageId: m.internetMessageId,
    hiloId: m.conversationId,
    responderA: textoDireccionGraph(m.replyTo?.[0]) || textoDireccionGraph(m.from ?? m.sender) || undefined
  }
}

/** Graph devuelve fechas sin zona («2026-12-07T15:00:00.0000000») en la zona indicada (UTC por defecto). */
export function instanteGraph(x: { dateTime: string; timeZone?: string } | undefined): number {
  if (!x?.dateTime) return 0
  const tieneZona = /(Z|[+-]\d{2}:?\d{2})$/i.test(x.dateTime)
  const utc = !x.timeZone || /^(utc|etc\/utc|gmt)$/i.test(x.timeZone)
  const iso = x.dateTime.replace(/(\.\d{3})\d+/, '$1')
  return Date.parse(tieneZona ? iso : utc ? iso + 'Z' : iso) || 0
}

export function mapearEventoGraph(e: EventoGraph): EventoCalendario {
  let inicio = instanteGraph(e.start)
  let fin = instanteGraph(e.end)
  if (e.isAllDay && e.start?.dateTime) {
    // los eventos de todo el día van de medianoche a medianoche en la zona del evento: se muestran en el día local
    const [a, m, d] = e.start.dateTime.slice(0, 10).split('-').map(Number)
    const [a2, m2, d2] = (e.end?.dateTime ?? e.start.dateTime).slice(0, 10).split('-').map(Number)
    inicio = new Date(a, m - 1, d).getTime()
    fin = new Date(a2, m2 - 1, d2).getTime()
  }
  return {
    id: e.id,
    titulo: limpiarTexto(e.subject ?? '') || '(sin título)',
    inicio,
    fin: fin || inicio,
    todoElDia: !!e.isAllDay,
    lugar: e.location?.displayName ? limpiarTexto(e.location.displayName) : undefined,
    descripcion: e.bodyPreview ? unaLinea(e.bodyPreview, 300) : undefined
  }
}

export function eventoAGraph(e: EventoNuevo): Record<string, unknown> {
  const cuerpo: Record<string, unknown> = { subject: e.titulo }
  if (e.descripcion) cuerpo['body'] = { contentType: 'text', content: e.descripcion }
  if (e.lugar) cuerpo['location'] = { displayName: e.lugar }
  if (e.todoElDia) {
    cuerpo['isAllDay'] = true
    cuerpo['start'] = { dateTime: fechaLocalISO(e.inicio).slice(0, 10) + 'T00:00:00', timeZone: 'UTC' }
    cuerpo['end'] = { dateTime: fechaLocalISO(e.fin).slice(0, 10) + 'T00:00:00', timeZone: 'UTC' }
  } else {
    cuerpo['start'] = { dateTime: e.inicio.toISOString().replace(/Z$/, ''), timeZone: 'UTC' }
    cuerpo['end'] = { dateTime: e.fin.toISOString().replace(/Z$/, ''), timeZone: 'UTC' }
  }
  return cuerpo
}

const aGraph = (lista: string[]): DireccionGraph[] =>
  parsearDirecciones(lista).map((d) => ({ emailAddress: d.nombre ? { name: d.nombre, address: d.email } : { address: d.email } }))

/* ───────────────────────── Proveedores ───────────────────────── */

const CAMPOS = 'id,subject,from,sender,receivedDateTime,bodyPreview,isRead'

/** $search de Graph: va entre comillas; se quitan las comillas y barras del usuario. */
export function consultaGraph(texto: string): string {
  return `"${texto.replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim()}"`
}

export function crearCorreoMicrosoft(api: ClienteApi): ProveedorCorreo {
  const mensaje = (id: string): string => BASE_GRAPH + `me/messages/${encodeURIComponent(id)}`
  const obtener = (id: string): Promise<MensajeGraph> =>
    api.pedir<MensajeGraph>(mensaje(id), {
      query: { $select: `${CAMPOS},toRecipients,ccRecipients,replyTo,body,hasAttachments,internetMessageId,conversationId` },
      headers: { prefer: 'outlook.body-content-type="text"' }
    })
  return {
    async noLeidos(max) {
      // Graph exige que la propiedad de $orderby aparezca primero en $filter
      const r = await api.pedir<{ value?: MensajeGraph[] }>(BASE_GRAPH + 'me/mailFolders/inbox/messages', {
        query: { $filter: 'receivedDateTime ge 1900-01-01T00:00:00Z and isRead eq false', $orderby: 'receivedDateTime desc', $top: max, $select: CAMPOS }
      })
      return (r?.value ?? []).map(mapearMensajeGraph)
    },
    async buscar(consulta, max) {
      const r = await api.pedir<{ value?: MensajeGraph[] }>(BASE_GRAPH + 'me/messages', { query: { $search: consultaGraph(consulta), $top: max, $select: CAMPOS } })
      return (r?.value ?? []).map(mapearMensajeGraph).sort((a, b) => b.fecha - a.fecha)
    },
    async leer(id, marcarLeido) {
      const m = await obtener(id)
      if (marcarLeido && m.isRead === false) await api.pedir(mensaje(id), { method: 'PATCH', json: { isRead: true } })
      return mapearMensajeGraphCompleto(m)
    },
    async enviar(c: CorreoNuevo) {
      await api.pedir(BASE_GRAPH + 'me/sendMail', {
        method: 'POST',
        json: {
          message: { subject: c.asunto, body: { contentType: 'Text', content: c.cuerpo }, toRecipients: aGraph(c.para), ccRecipients: aGraph(c.cc) },
          saveToSentItems: true
        }
      })
    },
    async responder(id, cuerpo) {
      const m = await obtener(id)
      const original = mapearMensajeGraphCompleto(m)
      if (!original.responderA) throw new ErrorCuenta('No sé a quién responder: el correo original no tiene remitente.')
      // /reply responde solo al remitente, en el mismo hilo, y guarda la copia en Enviados
      await api.pedir(mensaje(id) + '/reply', { method: 'POST', json: { comment: cuerpo } })
      return { para: original.responderA, asunto: /^re\s*:/i.test(original.asunto) ? original.asunto : `RE: ${original.asunto}` }
    }
  }
}

export function crearCalendarioMicrosoft(api: ClienteApi): ProveedorCalendario {
  return {
    async eventos(desde, hasta, max) {
      const r = await api.pedir<{ value?: EventoGraph[] }>(BASE_GRAPH + 'me/calendarView', {
        query: {
          startDateTime: desde.toISOString(),
          endDateTime: hasta.toISOString(),
          $top: max,
          $orderby: 'start/dateTime',
          $select: 'id,subject,isAllDay,isCancelled,start,end,location,bodyPreview'
        },
        headers: { prefer: 'outlook.timezone="UTC"' }
      })
      return (r?.value ?? []).filter((e) => !e.isCancelled).map(mapearEventoGraph)
    },
    async crear(e) {
      return mapearEventoGraph(await api.pedir<EventoGraph>(BASE_GRAPH + 'me/events', { method: 'POST', json: eventoAGraph(e) }))
    },
    async borrar(id) {
      await api.pedir(BASE_GRAPH + `me/events/${encodeURIComponent(id)}`, { method: 'DELETE' })
    }
  }
}

export async function perfilMicrosoft(api: ClienteApi): Promise<string> {
  const p = await api.pedir<{ mail?: string | null; userPrincipalName?: string }>(BASE_GRAPH + 'me', { query: { $select: 'mail,userPrincipalName' } })
  const email = p?.mail || p?.userPrincipalName
  if (!email) throw new ErrorCuenta('Microsoft no devolvió la dirección de la cuenta.')
  return email
}
