/**
 * Envío por WhatsApp Desktop (Windows) mediante automatización de la interfaz.
 *
 * Secuencias (todas con comprobación de foco antes de cada pulsación, ver automatizacion.ts):
 *
 * A) Con teléfono, solo texto:
 *    Start-Process 'whatsapp://send?phone=573001234567&text=<texto codificado>' → WhatsApp abre el chat con
 *    el texto ya escrito → se espera la ventana (1,5 s si ya estaba abierta, 6 s si arranca) → Enter.
 *    Si el enlace codificado supera ~1800 caracteres (límite práctico de ShellExecute para protocolos),
 *    se abre el chat sin texto y el mensaje se pega desde el portapapeles.
 *
 * B) Con teléfono y archivo:
 *    whatsapp://send?phone=... → [opcional: pegar mensaje + Enter] → el archivo al portapapeles
 *    (imagen: Clipboard.SetImage; otro: SetFileDropList) → Ctrl+V → 2,5 s para la vista previa →
 *    pegar el pie → Enter.
 *
 * C) Sin teléfono (contacto guardado solo por nombre) — MEJOR ESFUERZO:
 *    whatsapp: → Ctrl+F (buscar chats en la app de la Tienda; en la versión basada en web de 2025 el
 *    atajo equivalente es Ctrl+Alt+/, que depende de la distribución del teclado y por eso no se usa)
 *    → Ctrl+A → pegar el nombre → 1,8 s → Enter (abre el PRIMER resultado) → pegar mensaje → Enter.
 *    Si hay varios chats con nombres parecidos puede abrir otro distinto: por eso el resumen de
 *    confirmación lo advierte y conviene guardar el teléfono del contacto.
 *
 * Si WhatsApp Desktop no está instalado: se abre https://web.whatsapp.com/send?phone=...&text=... en el
 * navegador y el usuario pulsa Enviar (no se puede automatizar la web de forma fiable).
 */
import { APP_WHATSAPP, ejecutarPlan, VK, type Paso, type PlanAutomatizacion } from './automatizacion'
import { esImagen, type ContenidoEnvio, type DestinoMensaje, type ResultadoEnvio } from './envio'
import { urlWhatsAppEscritorio, urlWhatsAppWeb } from './enlaces'
import type { Entorno } from '../herramientas/tipos'
import { SOLO_WINDOWS } from '../herramientas/tipos'

/** Longitud máxima del enlace con texto; por encima se pega desde el portapapeles */
export const MAX_URL_CON_TEXTO = 1800

function pasosArchivo(c: ContenidoEnvio): Paso[] {
  const pasos: Paso[] = []
  if (c.textoAntes) pasos.push({ tipo: 'pegarTexto', texto: c.textoAntes }, { tipo: 'teclas', vks: [VK.ENTER] }, { tipo: 'esperar', ms: 900 })
  if (c.archivo) {
    pasos.push(esImagen(c.archivo) ? { tipo: 'pegarImagen', ruta: c.archivo } : { tipo: 'pegarArchivo', ruta: c.archivo })
    pasos.push({ tipo: 'esperar', ms: 2500 })
    if (c.pie) pasos.push({ tipo: 'pegarTexto', texto: c.pie })
    pasos.push({ tipo: 'teclas', vks: [VK.ENTER] }, { tipo: 'esperar', ms: 800 })
  }
  return pasos
}

/** Plan de automatización (función pura). modo 'abrir' solo abre el chat sin escribir nada. */
export function planWhatsApp(destino: DestinoMensaje, contenido: ContenidoEnvio, modo: 'enviar' | 'abrir' = 'enviar'): PlanAutomatizacion {
  const base = { app: APP_WHATSAPP, esperaAbiertaMs: 1500, esperaArranqueMs: 6000, limiteVentanaMs: 30_000 }
  const pasos: Paso[] = []

  if (destino.telefono) {
    if (modo === 'abrir') return { ...base, uri: urlWhatsAppEscritorio(destino.telefono), pasos }
    if (contenido.texto && !contenido.archivo) {
      const conTexto = urlWhatsAppEscritorio(destino.telefono, contenido.texto)
      if (conTexto.length <= MAX_URL_CON_TEXTO) {
        return { ...base, uri: conTexto, pasos: [{ tipo: 'esperar', ms: 400 }, { tipo: 'teclas', vks: [VK.ENTER] }, { tipo: 'esperar', ms: 600 }] }
      }
      pasos.push({ tipo: 'pegarTexto', texto: contenido.texto }, { tipo: 'teclas', vks: [VK.ENTER] }, { tipo: 'esperar', ms: 600 })
      return { ...base, uri: urlWhatsAppEscritorio(destino.telefono), pasos }
    }
    return { ...base, uri: urlWhatsAppEscritorio(destino.telefono), pasos: pasosArchivo(contenido) }
  }

  // sin teléfono: búsqueda del chat por nombre
  const nombre = destino.nombre.trim()
  if (!nombre) throw new Error('Falta el nombre o el teléfono del destinatario.')
  pasos.push(
    { tipo: 'teclas', vks: [VK.CTRL, VK.F] },
    { tipo: 'esperar', ms: 700 },
    { tipo: 'teclas', vks: [VK.CTRL, VK.A] },
    { tipo: 'pegarTexto', texto: nombre },
    { tipo: 'esperar', ms: 1800 },
    { tipo: 'teclas', vks: [VK.ENTER] },
    { tipo: 'esperar', ms: 1500 }
  )
  if (modo === 'enviar') {
    if (contenido.texto && !contenido.archivo) pasos.push({ tipo: 'pegarTexto', texto: contenido.texto }, { tipo: 'teclas', vks: [VK.ENTER] }, { tipo: 'esperar', ms: 600 })
    else pasos.push(...pasosArchivo(contenido))
  }
  return { ...base, uri: APP_WHATSAPP.uriInicio, pasos }
}

/** Envía (o abre el chat) por WhatsApp. No lanza por fallos esperables: devuelve ok:false con el motivo. */
export async function enviarWhatsApp(
  entorno: Entorno,
  destino: DestinoMensaje,
  contenido: ContenidoEnvio,
  opciones: { modo?: 'enviar' | 'abrir'; signal?: AbortSignal } = {}
): Promise<ResultadoEnvio> {
  const modo = opciones.modo ?? 'enviar'
  if (entorno.plataforma !== 'win32') return { ok: false, enviado: false, via: 'ninguna', mensaje: SOLO_WINDOWS }
  if (modo === 'enviar' && !contenido.texto && !contenido.archivo) return { ok: false, enviado: false, via: 'ninguna', mensaje: 'No hay nada que enviar: falta el mensaje o el archivo.' }

  const plan = planWhatsApp(destino, contenido, modo)
  let r
  try {
    r = await ejecutarPlan(entorno.ejecutor, plan, opciones.signal)
  } catch (e) {
    return {
      ok: false,
      enviado: false,
      via: 'escritorio',
      mensaje: `No pude completar el envío en WhatsApp: ${(e as Error).message} Revisa el chat antes de reintentarlo para no duplicar el mensaje.`
    }
  }

  if (r.estado === 'no_instalada') return alternativaWeb(entorno, destino, contenido, modo)

  const quien = destino.telefono ? destino.nombre : `el primer chat que coincide con «${destino.nombre}»`
  if (modo === 'abrir') return { ok: true, enviado: false, via: 'escritorio', mensaje: `Abrí el chat de WhatsApp con ${quien}.` }
  const que = contenido.archivo ? (contenido.textoAntes ? 'el mensaje y el archivo' : 'el archivo') : 'el mensaje'
  return {
    ok: true,
    enviado: true,
    via: 'escritorio',
    mensaje:
      `Envié ${que} por WhatsApp a ${quien}.` +
      (destino.telefono ? '' : ' Como el contacto no tiene teléfono guardado, busqué el chat por nombre: conviene guardar su número para mayor seguridad.')
  }
}

async function alternativaWeb(entorno: Entorno, destino: DestinoMensaje, contenido: ContenidoEnvio, modo: 'enviar' | 'abrir'): Promise<ResultadoEnvio> {
  if (!destino.telefono)
    return {
      ok: false,
      enviado: false,
      via: 'ninguna',
      mensaje: `WhatsApp Desktop no está instalado y ${destino.nombre} no tiene teléfono guardado, así que no puedo abrir WhatsApp Web. Pide al usuario el número o que instale WhatsApp desde Microsoft Store.`
    }
  const texto = modo === 'enviar' ? [contenido.textoAntes, contenido.texto ?? contenido.pie].filter(Boolean).join('\n\n') : ''
  await entorno.electron.abrirExterno(urlWhatsAppWeb(destino.telefono, texto || undefined))
  if (modo === 'abrir') return { ok: true, enviado: false, via: 'web', mensaje: `WhatsApp Desktop no está instalado: abrí el chat con ${destino.nombre} en WhatsApp Web.` }
  return {
    ok: true,
    enviado: false,
    via: 'web',
    mensaje:
      `WhatsApp Desktop no está instalado, así que abrí WhatsApp Web en el navegador con el chat de ${destino.nombre}` +
      (texto ? ' y el mensaje ya escrito. El mensaje AÚN NO se ha enviado: el usuario debe pulsar Enviar (o Enter).' : '.') +
      (contenido.archivo ? ` El archivo no se puede adjuntar automáticamente en la web: debe adjuntarlo con el clip (${contenido.archivo}).` : '')
  }
}
