/** Icono según el tipo de herramienta (ver estado/herramientas.ts). */
import type { ClaveIcono } from '../estado/herramientas'
import {
  IconoAltavoz,
  IconoBuscar,
  IconoCamara,
  IconoClima,
  IconoContactos,
  IconoDocumento,
  IconoHerramientas,
  IconoImagen,
  IconoMemoria,
  IconoMusica,
  IconoNavegador,
  IconoPantalla,
  IconoReloj,
  IconoTelegram,
  IconoTerminal,
  IconoWhatsapp,
  IconoExpandir
} from './Iconos'

type Icono = (p: { tam?: number }) => React.JSX.Element

const ICONOS: Record<ClaveIcono, Icono> = {
  whatsapp: IconoWhatsapp,
  telegram: IconoTelegram,
  musica: IconoMusica,
  pantalla: IconoPantalla,
  camara: IconoCamara,
  documento: IconoDocumento,
  imagen: IconoImagen,
  navegador: IconoNavegador,
  contacto: IconoContactos,
  web: IconoBuscar,
  app: IconoExpandir,
  clima: IconoClima,
  memoria: IconoMemoria,
  volumen: IconoAltavoz,
  terminal: IconoTerminal,
  reloj: IconoReloj,
  herramienta: IconoHerramientas
}

export function IconoHerramienta({ clave, tam = 16 }: { clave: ClaveIcono; tam?: number }): React.JSX.Element {
  const I = ICONOS[clave] ?? IconoHerramientas
  return <I tam={tam} />
}
