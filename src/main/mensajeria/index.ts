/** Contactos y mensajería (WhatsApp y Telegram de escritorio en Windows). */
export {
  createContactStore,
  buscarEnContactos,
  normalizarUsuarioTelegram,
  puntuarNombre,
  tokensNombre,
  validarContacto,
  UMBRAL_CONTACTO,
  type CandidatoContacto,
  type ContactStore,
  type ContactoNuevo,
  type ResultadoBusquedaContacto
} from './contactos'
export {
  digitosTelefono,
  ErrorTelefono,
  formatearTelefono,
  intentarNormalizarTelefono,
  limpiarCodigoPais,
  normalizarTelefono,
  pareceTelefono
} from './telefono'
export { urlTelegramEscritorio, urlTelegramWeb, urlWhatsAppEscritorio, urlWhatsAppWeb } from './enlaces'
export {
  APP_SPOTIFY,
  APP_TELEGRAM,
  APP_WHATSAPP,
  ejecutarPlan,
  limitePlanMs,
  parsearResultado,
  scriptAutomatizacion,
  VK,
  type AppEscritorio,
  type Paso,
  type PlanAutomatizacion,
  type ResultadoAutomatizacion
} from './automatizacion'
export { componerContenido, esImagen, type ContenidoEnvio, type DestinoMensaje, type ResultadoEnvio } from './envio'
export { enviarWhatsApp, planWhatsApp } from './whatsapp'
export { enviarTelegram, planTelegram } from './telegram'
export { crearHerramientasMensajeria, resolverDestinatario, resumenEnvio, type DependenciasMensajeria, type Resolucion } from './herramientas'
