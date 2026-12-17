/**
 * Cualquier correo con IMAP (lectura) y SMTP (envío) usando una contraseña de aplicación.
 * imapflow, nodemailer y mailparser se cargan bajo demanda y son inyectables para las pruebas.
 */
import type { ImapFlow, FetchMessageObject, MessageAddressObject } from 'imapflow'
import type { Transporter } from 'nodemailer'
import type { ParsedMail, AddressObject } from 'mailparser'
import { asuntoRespuesta, htmlATexto, limpiarTexto, parsearDirecciones, unaLinea } from './mime'
import { ErrorCuenta, type CorreoCompleto, type CorreoNuevo, type CorreoResumen, type DatosImap, type ProveedorCorreo } from './tipos'

export interface ConfigImap extends DatosImap {
  email: string
}

export interface FabricasImap {
  imap(cfg: ConfigImap, pass: string): ImapFlow | Promise<ImapFlow>
  smtp(cfg: ConfigImap, pass: string): Transporter | Promise<Transporter>
  parsear(fuente: Buffer): Promise<ParsedMail>
}

export const fabricasReales: FabricasImap = {
  async imap(cfg, pass) {
    const { ImapFlow } = await import('imapflow')
    return new ImapFlow({
      host: cfg.imapHost,
      port: cfg.imapPort,
      secure: cfg.imapPort === 993,
      auth: { user: cfg.email, pass },
      logger: false,
      connectionTimeout: 20_000,
      greetingTimeout: 15_000,
      socketTimeout: 60_000
    })
  },
  async smtp(cfg, pass) {
    const nodemailer = (await import('nodemailer')).default
    return nodemailer.createTransport({
      host: cfg.smtpHost,
      port: cfg.smtpPort,
      secure: cfg.smtpPort === 465,
      // en el 587 se exige STARTTLS: nunca se manda la contraseña sin cifrar
      requireTLS: cfg.smtpPort !== 465,
      auth: { user: cfg.email, pass },
      connectionTimeout: 20_000,
      greetingTimeout: 15_000,
      socketTimeout: 60_000
    })
  },
  async parsear(fuente) {
    const { simpleParser } = await import('mailparser')
    return simpleParser(fuente, { skipImageLinks: true, skipTextToHtml: true })
  }
}

/** Mensajes de error de IMAP/SMTP en español. */
export function traducirErrorImap(e: unknown, servicio: 'IMAP' | 'SMTP'): ErrorCuenta {
  if (e instanceof ErrorCuenta) return e
  const err = e as { message?: string; code?: string; authenticationFailed?: boolean; responseCode?: number; serverResponseCode?: string }
  const msg = String(err?.message ?? e)
  if (err?.authenticationFailed || err?.code === 'EAUTH' || err?.responseCode === 535 || /auth|credential|login|password/i.test(msg))
    return new ErrorCuenta(
      `El servidor ${servicio} rechazó el usuario o la contraseña. Usa una contraseña de aplicación (no la contraseña normal) y comprueba que el acceso ${servicio} está activado en tu cuenta.`,
      true
    )
  if (/ENOTFOUND|EAI_AGAIN/.test(msg + (err?.code ?? ''))) return new ErrorCuenta(`No encuentro el servidor ${servicio}. Revisa el nombre del servidor.`)
  if (/ECONNREFUSED|ETIMEDOUT|ECONNRESET|timeout/i.test(msg + (err?.code ?? '')))
    return new ErrorCuenta(`No pude conectar con el servidor ${servicio} (puerto cerrado o sin respuesta). Revisa el servidor y el puerto.`)
  if (/certificate|self.signed|TLS|SSL/i.test(msg)) return new ErrorCuenta(`Error de cifrado TLS con el servidor ${servicio}: ${msg.slice(0, 200)}`)
  return new ErrorCuenta(`Error del servidor ${servicio}: ${msg.slice(0, 240)}`)
}

const textoDireccion = (a?: MessageAddressObject): string => (a?.address ? (a.name && a.name !== a.address ? `${a.name} <${a.address}>` : a.address) : (a?.name ?? ''))

const listaParsed = (a: AddressObject | AddressObject[] | undefined): string[] =>
  (Array.isArray(a) ? a : a ? [a] : []).flatMap((x) => x.value.map((v) => (v.address ? (v.name ? `${v.name} <${v.address}>` : v.address) : v.name)).filter(Boolean))

function textoDeParsed(p: ParsedMail): string {
  if (p.text && p.text.trim()) return limpiarTexto(p.text)
  if (typeof p.html === 'string') return htmlATexto(p.html)
  return ''
}

export function mapearImap(m: FetchMessageObject, parsed?: ParsedMail): CorreoResumen {
  const env = m.envelope
  const fecha = env?.date ? new Date(env.date).getTime() : m.internalDate ? new Date(m.internalDate).getTime() : 0
  return {
    id: String(m.uid),
    de: limpiarTexto(textoDireccion(env?.from?.[0])) || '(remitente desconocido)',
    asunto: limpiarTexto(env?.subject ?? '') || '(sin asunto)',
    fecha: Number.isFinite(fecha) ? fecha : 0,
    fragmento: parsed ? unaLinea(textoDeParsed(parsed), 200) : '',
    noLeido: !(m.flags?.has('\\Seen') ?? false)
  }
}

const BUZON = 'INBOX'
/** bytes del principio del mensaje que se leen para el fragmento */
const BYTES_FRAGMENTO = 12_000

export function crearCorreoImap(cfg: ConfigImap, contrasena: () => string | null, fabricas: FabricasImap = fabricasReales): ProveedorCorreo {
  const pass = (): string => {
    const p = contrasena()
    if (!p) throw new ErrorCuenta('Falta la contraseña de la cuenta. Vuelve a conectarla en Ajustes > Correo y calendario.', true)
    return p
  }

  async function conBuzon<T>(fn: (c: ImapFlow) => Promise<T>): Promise<T> {
    let cliente: ImapFlow | null = null
    try {
      cliente = await fabricas.imap(cfg, pass())
      cliente.on?.('error', () => undefined) // los errores de socket llegan también por la promesa
      await cliente.connect()
      const cerrojo = await cliente.getMailboxLock(BUZON)
      try {
        return await fn(cliente)
      } finally {
        cerrojo.release()
      }
    } catch (e) {
      throw traducirErrorImap(e, 'IMAP')
    } finally {
      if (cliente) await cliente.logout().catch(() => cliente?.close())
    }
  }

  const resumenes = async (c: ImapFlow, uids: number[], max: number): Promise<CorreoResumen[]> => {
    const elegidos = [...uids].sort((a, b) => b - a).slice(0, max)
    if (!elegidos.length) return []
    const mensajes = await c.fetchAll(elegidos, { uid: true, envelope: true, flags: true, internalDate: true, source: { maxLength: BYTES_FRAGMENTO } }, { uid: true })
    const res: CorreoResumen[] = []
    for (const m of mensajes) {
      let parsed: ParsedMail | undefined
      try {
        if (m.source) parsed = await fabricas.parsear(m.source)
      } catch {
        /* mensaje truncado o raro: sin fragmento */
      }
      res.push(mapearImap(m, parsed))
    }
    return res.sort((a, b) => b.fecha - a.fecha)
  }

  const leerCompleto = async (c: ImapFlow, id: string): Promise<{ correo: CorreoCompleto; parsed: ParsedMail }> => {
    if (!/^\d+$/.test(id)) throw new ErrorCuenta('El identificador del correo no es válido.')
    const m = await c.fetchOne(id, { uid: true, envelope: true, flags: true, internalDate: true, source: true }, { uid: true })
    if (!m || !m.source) throw new ErrorCuenta('No encuentro ese correo en la bandeja de entrada (puede que se haya movido o borrado).')
    const parsed = await fabricas.parsear(m.source)
    const base = mapearImap(m, parsed)
    const refs = parsed.references ? (Array.isArray(parsed.references) ? parsed.references.join(' ') : parsed.references) : undefined
    return {
      parsed,
      correo: {
        ...base,
        para: listaParsed(parsed.to),
        cc: listaParsed(parsed.cc),
        texto: textoDeParsed(parsed) || base.fragmento,
        adjuntos: (parsed.attachments ?? []).filter((a) => a.contentDisposition === 'attachment' || a.filename).map((a) => a.filename ?? 'adjunto'),
        messageId: parsed.messageId,
        referencias: refs,
        responderA: listaParsed(parsed.replyTo)[0] ?? listaParsed(parsed.from)[0]
      }
    }
  }

  const enviarSmtp = async (opciones: Parameters<Transporter['sendMail']>[0]): Promise<void> => {
    let t: Transporter | null = null
    try {
      t = await fabricas.smtp(cfg, pass())
      await t.sendMail(opciones)
    } catch (e) {
      throw traducirErrorImap(e, 'SMTP')
    } finally {
      t?.close()
    }
  }

  return {
    noLeidos: (max) =>
      conBuzon(async (c) => {
        const uids = await c.search({ seen: false }, { uid: true })
        return resumenes(c, uids || [], max)
      }),
    buscar: (consulta, max) =>
      conBuzon(async (c) => {
        const q = consulta.trim().slice(0, 200)
        const uids = await c.search({ or: [{ subject: q }, { from: q }, { body: q }] }, { uid: true })
        return resumenes(c, uids || [], max)
      }),
    leer: (id, marcarLeido) =>
      conBuzon(async (c) => {
        const { correo } = await leerCompleto(c, id)
        if (marcarLeido && correo.noLeido) await c.messageFlagsAdd(id, ['\\Seen'], { uid: true })
        return correo
      }),
    async enviar(n: CorreoNuevo) {
      const para = parsearDirecciones(n.para)
      const cc = parsearDirecciones(n.cc)
      if (!para.length) throw new ErrorCuenta('Falta el destinatario del correo.')
      await enviarSmtp({
        from: cfg.email,
        to: para.map((d) => (d.nombre ? { name: d.nombre, address: d.email } : d.email)),
        cc: cc.length ? cc.map((d) => (d.nombre ? { name: d.nombre, address: d.email } : d.email)) : undefined,
        subject: n.asunto,
        text: n.cuerpo
      })
    },
    async responder(id, cuerpo) {
      const { correo } = await conBuzon((c) => leerCompleto(c, id))
      const destino = parsearDirecciones(correo.responderA ?? '')
      if (!destino.length) throw new ErrorCuenta('No sé a quién responder: el correo original no tiene remitente.')
      const asunto = asuntoRespuesta(correo.asunto)
      await enviarSmtp({
        from: cfg.email,
        to: destino[0].email,
        subject: asunto,
        text: cuerpo,
        inReplyTo: correo.messageId,
        references: [correo.referencias, correo.messageId].filter(Boolean).join(' ') || undefined
      })
      return { para: destino[0].email, asunto }
    }
  }
}

/** Comprueba IMAP y SMTP con los datos dados antes de guardar la cuenta. */
export async function probarImapSmtp(cfg: ConfigImap, pass: string, fabricas: FabricasImap = fabricasReales): Promise<void> {
  let cliente: ImapFlow | null = null
  try {
    cliente = await fabricas.imap(cfg, pass)
    cliente.on?.('error', () => undefined)
    await cliente.connect()
  } catch (e) {
    throw traducirErrorImap(e, 'IMAP')
  } finally {
    if (cliente) await cliente.logout().catch(() => cliente?.close())
  }
  let t: Transporter | null = null
  try {
    t = await fabricas.smtp(cfg, pass)
    await t.verify()
  } catch (e) {
    throw traducirErrorImap(e, 'SMTP')
  } finally {
    t?.close()
  }
}
