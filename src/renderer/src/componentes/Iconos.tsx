/** Iconos SVG propios, trazo fino al estilo HUD. Heredan el color con currentColor. */
import type { SVGProps } from 'react'

type P = SVGProps<SVGSVGElement> & { tam?: number }

function Base({ tam = 20, children, ...r }: P & { children: React.ReactNode }): React.JSX.Element {
  return (
    <svg width={tam} height={tam} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...r}>
      {children}
    </svg>
  )
}

export const IconoOrbe = (p: P): React.JSX.Element => (
  <Base {...p}>
    <circle cx="12" cy="12" r="3.2" fill="currentColor" fillOpacity=".25" />
    <circle cx="12" cy="12" r="6.5" strokeDasharray="3 2.2" />
    <path d="M12 1.8v2.4M12 19.8v2.4M1.8 12h2.4M19.8 12h2.4" />
  </Base>
)
export const IconoConversaciones = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M4 5.5h11a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H9l-4 3v-3H4a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2Z" />
    <path d="M19 9h1a2 2 0 0 1 2 2v5.5a2 2 0 0 1-2 2h-.5V21l-3-2.5H12" />
  </Base>
)
export const IconoMemoria = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M9 4.5a3 3 0 0 0-5 2.2 3 3 0 0 0-1 5.3 3.2 3.2 0 0 0 2.4 4.9A3 3 0 0 0 9 19.5V4.5Z" />
    <path d="M15 4.5a3 3 0 0 1 5 2.2 3 3 0 0 1 1 5.3 3.2 3.2 0 0 1-2.4 4.9A3 3 0 0 1 15 19.5V4.5Z" />
    <path d="M9 9.5h2M13 14.5h2M9 4.5c1.2-.8 4.8-.8 6 0M9 19.5c1.2.8 4.8.8 6 0" />
  </Base>
)
export const IconoHerramientas = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M14.5 6.5a4 4 0 0 0 5 5L21 13l-1.5 1.5-1.5-1.5-8 8a2.1 2.1 0 0 1-3-3l8-8L13.5 8.5 15 7l-.5-.5Z" />
    <path d="M14.5 6.5 17 4l3 3-2.5 2.5" />
  </Base>
)
export const IconoAjustes = (p: P): React.JSX.Element => (
  <Base {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 2.5v2.2M12 19.3v2.2M4.6 4.6l1.6 1.6M17.8 17.8l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6" />
    <circle cx="12" cy="12" r="7" strokeDasharray="2 2.4" />
  </Base>
)
export const IconoMicro = (p: P): React.JSX.Element => (
  <Base {...p}>
    <rect x="9" y="2.5" width="6" height="12" rx="3" />
    <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" />
  </Base>
)
export const IconoEnviar = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M4 12 20 4l-5 16-3.5-6.5L4 12Z" />
    <path d="m11.5 13.5 3-3" />
  </Base>
)
export const IconoParar = (p: P): React.JSX.Element => (
  <Base {...p}>
    <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" fillOpacity=".3" />
  </Base>
)
export const IconoMinimizar = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M6 12.5h12" />
  </Base>
)
export const IconoMaximizar = (p: P): React.JSX.Element => (
  <Base {...p}>
    <rect x="6" y="6" width="12" height="12" rx="1.5" />
  </Base>
)
export const IconoCompacto = (p: P): React.JSX.Element => (
  <Base {...p}>
    <rect x="3.5" y="5" width="17" height="14" rx="2" />
    <circle cx="15.5" cy="14" r="2.6" />
  </Base>
)
export const IconoExpandir = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5" />
  </Base>
)
export const IconoCerrar = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="m6.5 6.5 11 11M17.5 6.5l-11 11" />
  </Base>
)
export const IconoChat = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M4 5h16v11H9l-5 4V5Z" />
    <path d="M8 9.5h8M8 12.5h5" />
  </Base>
)
export const IconoNuevo = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M12 5v14M5 12h14" />
  </Base>
)
export const IconoPapelera = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5" />
  </Base>
)
export const IconoEscudo = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M12 2.8 19.5 6v5.5c0 4.6-3.2 8.3-7.5 9.7-4.3-1.4-7.5-5.1-7.5-9.7V6L12 2.8Z" />
    <path d="m8.8 12 2.2 2.2 4.4-4.6" />
  </Base>
)
export const IconoAlerta = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M12 3.5 22 20.5H2L12 3.5Z" />
    <path d="M12 10v4.5M12 17.4v.1" />
  </Base>
)
export const IconoInfo = (p: P): React.JSX.Element => (
  <Base {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5.5M12 7.6v.1" />
  </Base>
)
export const IconoCheck = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </Base>
)
export const IconoDescargar = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M12 4v11M7 10.5l5 5 5-5M5 20h14" />
  </Base>
)
export const IconoCarpeta = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l2 2.2h8.8A1.5 1.5 0 0 1 21 8.7v9.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5v-12Z" />
  </Base>
)
export const IconoRecargar = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M20 11a8 8 0 1 0-2.3 5.7M20 4.5V11h-6.5" />
  </Base>
)
export const IconoBuscar = (p: P): React.JSX.Element => (
  <Base {...p}>
    <circle cx="10.5" cy="10.5" r="6" />
    <path d="m15 15 5 5" />
  </Base>
)
export const IconoLlave = (p: P): React.JSX.Element => (
  <Base {...p}>
    <circle cx="7.5" cy="14.5" r="4" />
    <path d="m10.5 11.5 9-9M16 6l2.5 2.5M13.5 8.5l2 2" />
  </Base>
)
export const IconoAltavoz = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4v-5Z" />
    <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />
  </Base>
)
export const IconoChip = (p: P): React.JSX.Element => (
  <Base {...p}>
    <rect x="6" y="6" width="12" height="12" rx="1.5" />
    <rect x="9.5" y="9.5" width="5" height="5" />
    <path d="M9 2.5V6M15 2.5V6M9 18v3.5M15 18v3.5M2.5 9H6M2.5 15H6M18 9h3.5M18 15h3.5" />
  </Base>
)
export const IconoPaleta = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M12 3a9 9 0 1 0 0 18c1.2 0 1.8-.9 1.4-2-.5-1.2.3-2.5 1.6-2.5H17a4 4 0 0 0 4-4C21 7 17 3 12 3Z" />
    <circle cx="7.5" cy="11" r="1.1" fill="currentColor" />
    <circle cx="10.5" cy="7.2" r="1.1" fill="currentColor" />
    <circle cx="15.5" cy="7.8" r="1.1" fill="currentColor" />
  </Base>
)
export const IconoEnchufe = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M9 3v4.5M15 3v4.5M6.5 7.5h11v3.5a5.5 5.5 0 0 1-11 0V7.5ZM12 16.5V21" />
  </Base>
)
export const IconoRed = (p: P): React.JSX.Element => (
  <Base {...p}>
    <circle cx="12" cy="5" r="2.2" />
    <circle cx="5" cy="18.5" r="2.2" />
    <circle cx="19" cy="18.5" r="2.2" />
    <path d="m11 7-5 9.5M13 7l5 9.5M7.2 18.5h9.6" />
  </Base>
)
export const IconoGeneral = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
    <circle cx="16" cy="7" r="2" />
    <circle cx="8" cy="17" r="2" />
  </Base>
)
export const IconoCerebro = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M12 4.5v15M12 7.5c-1-2-4.5-2.5-5.5 0-2.5 0-3.5 3-2 4.5-1.5 1.5-.5 4.5 2 4.5 1 2.5 4.5 2 5.5 0" />
    <path d="M12 7.5c1-2 4.5-2.5 5.5 0 2.5 0 3.5 3 2 4.5 1.5 1.5.5 4.5-2 4.5-1 2.5-4.5 2-5.5 0" />
  </Base>
)
export const IconoAcerca = IconoInfo
export const IconoEnlace = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
  </Base>
)
export const IconoEditar = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M4 20h4l11-11-4-4L4 16v4ZM13.5 6.5l4 4" />
  </Base>
)

/* ───── fase 2: contactos, mensajería, visión, música y navegador ───── */
export const IconoContactos = (p: P): React.JSX.Element => (
  <Base {...p}>
    <rect x="4" y="2.8" width="15" height="18.4" rx="2" />
    <circle cx="11.5" cy="9.6" r="2.7" />
    <path d="M7.3 17c.7-2.2 2.3-3.3 4.2-3.3s3.5 1.1 4.2 3.3M2.5 7h3M2.5 12h3M2.5 17h3" />
  </Base>
)
export const IconoWhatsapp = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M12 3.2a8.8 8.8 0 0 0-7.6 13.2L3.2 20.8l4.5-1.2A8.8 8.8 0 1 0 12 3.2Z" />
    <path d="M9 8.2c.3-.4.8-.4 1 0l.7 1.5c.1.3 0 .6-.2.8l-.5.5c.5 1.1 1.4 2 2.5 2.5l.5-.5c.2-.2.5-.3.8-.2l1.5.7c.4.2.4.7 0 1-.6.6-1.4 1-2.3.7-2.2-.7-3.9-2.4-4.6-4.6-.3-.9.1-1.8.6-2.4Z" />
  </Base>
)
export const IconoTelegram = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M21 4.2 2.8 11.3c-.6.2-.6 1.1 0 1.3l4.6 1.6 1.8 5.4c.2.5.8.6 1.1.3l2.6-2.4 4.6 3.4c.5.3 1.1.1 1.2-.5L21.9 5c.1-.6-.4-1-.9-.8Z" />
    <path d="m7.4 14.2 9.8-6.7-7 7.7" />
  </Base>
)
export const IconoMusica = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M9 18V5.5l11-2.3v12.3" />
    <circle cx="6.5" cy="18" r="2.6" />
    <circle cx="17.5" cy="15.5" r="2.6" />
    <path d="M9 9.2 20 7" />
  </Base>
)
export const IconoPantalla = (p: P): React.JSX.Element => (
  <Base {...p}>
    <rect x="2.5" y="4" width="19" height="12.5" rx="1.5" />
    <path d="M8.5 20.5h7M12 16.5v4" />
    <circle cx="12" cy="10.2" r="2.2" />
    <path d="M6.3 10.2c1.4-2.3 3.4-3.4 5.7-3.4s4.3 1.1 5.7 3.4c-1.4 2.3-3.4 3.4-5.7 3.4s-4.3-1.1-5.7-3.4Z" />
  </Base>
)
export const IconoCamara = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M3 8a1.5 1.5 0 0 1 1.5-1.5h2.8L9 4.3h6l1.7 2.2h2.8A1.5 1.5 0 0 1 21 8v10a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18V8Z" />
    <circle cx="12" cy="12.8" r="3.8" />
  </Base>
)
export const IconoDocumento = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M6 2.8h8.5L19 7.3v13.9H6V2.8Z" />
    <path d="M14.3 2.8v4.7H19M9 11.5h7M9 14.5h7M9 17.5h4.5" />
  </Base>
)
export const IconoImagen = (p: P): React.JSX.Element => (
  <Base {...p}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <circle cx="9" cy="9.5" r="1.8" />
    <path d="m3.5 17.5 5-4.5 3.5 3 3-2.5 5.5 4.5" />
  </Base>
)
export const IconoNavegador = (p: P): React.JSX.Element => (
  <Base {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18M12 3c2.5 2.6 3.6 5.6 3.6 9s-1.1 6.4-3.6 9c-2.5-2.6-3.6-5.6-3.6-9S9.5 5.6 12 3Z" />
  </Base>
)
export const IconoOjo = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M2.5 12C4.8 7.8 8.1 5.7 12 5.7s7.2 2.1 9.5 6.3c-2.3 4.2-5.6 6.3-9.5 6.3S4.8 16.2 2.5 12Z" />
    <circle cx="12" cy="12" r="3.2" />
    <circle cx="12" cy="12" r=".9" fill="currentColor" />
  </Base>
)
export const IconoClima = (p: P): React.JSX.Element => (
  <Base {...p}>
    <circle cx="9" cy="8.5" r="3.2" />
    <path d="M9 2.5v1.2M3 8.5h1.2M4.8 4.3l.9.9M13.2 4.3l-.9.9" />
    <path d="M8 19.5h9.5a3.5 3.5 0 0 0 .3-7 5 5 0 0 0-9.6 1A3 3 0 0 0 8 19.5Z" />
  </Base>
)
export const IconoTerminal = (p: P): React.JSX.Element => (
  <Base {...p}>
    <rect x="2.5" y="4" width="19" height="16" rx="2" />
    <path d="m6.5 9 3 3-3 3M11.5 15.5h6" />
  </Base>
)
export const IconoReloj = (p: P): React.JSX.Element => (
  <Base {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7v5l3.2 2" />
  </Base>
)
export const IconoClip = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="m20 11.5-7.8 7.8a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4L15 6.9" />
  </Base>
)
export const IconoUsuario = (p: P): React.JSX.Element => (
  <Base {...p}>
    <circle cx="12" cy="8.5" r="3.8" />
    <path d="M4.5 20.5c1.2-3.7 4-5.6 7.5-5.6s6.3 1.9 7.5 5.6" />
  </Base>
)
export const IconoRutinas = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M3.5 5.5h13M3.5 10.5h9M3.5 15.5h6" />
    <path d="M14.5 13.2v7.1l6-3.55-6-3.55Z" fill="currentColor" fillOpacity=".25" />
  </Base>
)
/* ───── registro de eventos ───── */
export const IconoRegistro = (p: P): React.JSX.Element => (
  <Base {...p}>
    <rect x="3.5" y="3.5" width="17" height="17" rx="2.5" />
    <path d="M3.5 13h3.2l1.8-3.5 2.6 6 2-4 1.2 1.5h6.2" />
    <path d="M7 7h4" strokeOpacity=".6" />
  </Base>
)
export const IconoCopiar = (p: P): React.JSX.Element => (
  <Base {...p}>
    <rect x="8.5" y="8.5" width="12" height="12" rx="2" />
    <path d="M15.5 8.5V5.5a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3" />
  </Base>
)
export const IconoPausa = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M8.5 5.5v13M15.5 5.5v13" strokeWidth={2.2} />
  </Base>
)
export const IconoReproducir = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M7.5 5v14l11-7-11-7Z" fill="currentColor" fillOpacity=".25" />
  </Base>
)
export const IconoCelular = (p: P): React.JSX.Element => (
  <Base {...p}>
    <rect x="6.5" y="2.5" width="11" height="19" rx="2.4" />
    <path d="M10.5 5.5h3M11 18.5h2" />
    <circle cx="12" cy="12" r="2.2" fill="currentColor" fillOpacity=".25" />
  </Base>
)
export const IconoWifi = (p: P): React.JSX.Element => (
  <Base {...p}>
    <path d="M2.5 9a14 14 0 0 1 19 0M5.5 12.3a9.5 9.5 0 0 1 13 0M8.6 15.5a5 5 0 0 1 6.8 0" />
    <circle cx="12" cy="19" r="1" fill="currentColor" />
  </Base>
)
export const IconoCorreo = (p: P): React.JSX.Element => (
  <Base {...p}>
    <rect x="2.5" y="5" width="19" height="14" rx="2.2" />
    <path d="m3.5 6.5 8.5 6.5 8.5-6.5" />
  </Base>
)
export const IconoCalendario = (p: P): React.JSX.Element => (
  <Base {...p}>
    <rect x="3" y="4.5" width="18" height="16.5" rx="2.2" />
    <path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
    <rect x="7" y="13" width="3.5" height="3.5" rx=".6" fill="currentColor" fillOpacity=".3" />
  </Base>
)
