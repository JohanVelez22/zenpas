/** Tipos comunes de correo y calendario: cada proveedor (Google, Microsoft, IMAP/CalDAV) los implementa igual. */
import type { AccountProvider } from '@shared/types'

/** Correo en la forma común (lista de no leídos o resultados de búsqueda). */
export interface CorreoResumen {
  /** identificador propio del proveedor (sin el prefijo de la cuenta) */
  id: string
  /** «Nombre <correo>» o solo el correo */
  de: string
  asunto: string
  /** fecha de recepción en milisegundos (0 si se desconoce) */
  fecha: number
  /** primeras palabras del cuerpo, en texto plano */
  fragmento: string
  noLeido: boolean
}

/** Correo completo para leerlo. */
export interface CorreoCompleto extends CorreoResumen {
  para: string[]
  cc: string[]
  /** cuerpo en texto plano limpio (sin HTML) */
  texto: string
  /** Message-ID original, para responder en el mismo hilo */
  messageId?: string
  referencias?: string
  /** hilo (Gmail) */
  hiloId?: string
  /** dirección a la que hay que responder (Reply-To o remitente) */
  responderA?: string
  adjuntos: string[]
}

export interface CorreoNuevo {
  para: string[]
  cc: string[]
  asunto: string
  cuerpo: string
}

export interface EventoCalendario {
  id: string
  titulo: string
  inicio: number
  fin: number
  todoElDia: boolean
  lugar?: string
  descripcion?: string
}

export interface EventoNuevo {
  titulo: string
  inicio: Date
  fin: Date
  todoElDia: boolean
  lugar?: string
  descripcion?: string
}

export interface ProveedorCorreo {
  noLeidos(max: number): Promise<CorreoResumen[]>
  buscar(consulta: string, max: number): Promise<CorreoResumen[]>
  /** lee el correo completo y lo marca como leído si se pide */
  leer(id: string, marcarLeido: boolean): Promise<CorreoCompleto>
  enviar(correo: CorreoNuevo): Promise<void>
  responder(id: string, cuerpo: string): Promise<{ para: string; asunto: string }>
}

export interface ProveedorCalendario {
  eventos(desde: Date, hasta: Date, max: number): Promise<EventoCalendario[]>
  crear(evento: EventoNuevo): Promise<EventoCalendario>
  borrar(id: string): Promise<void>
}

export type Servicio = 'correo' | 'calendario'

/** Datos de conexión IMAP/SMTP/CalDAV (sin la contraseña, que va cifrada aparte). */
export interface DatosImap {
  imapHost: string
  imapPort: number
  smtpHost: string
  smtpPort: number
  caldavUrl?: string
}

/** Lo que se guarda en cuentas.json: nunca secretos. */
export interface CuentaGuardada {
  id: string
  provider: AccountProvider
  email: string
  services: Servicio[]
  creada: number
  imap?: DatosImap
}

export type FetchFn = typeof fetch

/** Error con un mensaje en español listo para mostrar al usuario o al modelo. */
export class ErrorCuenta extends Error {
  constructor(
    mensaje: string,
    /** la autorización caducó o fue revocada: hay que volver a conectar */
    readonly reautorizar = false
  ) {
    super(mensaje)
    this.name = 'ErrorCuenta'
  }
}
