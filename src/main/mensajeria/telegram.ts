/**
 * Envío por Telegram Desktop (Windows) mediante automatización de la interfaz.
 *
 * Secuencia:
 *   Start-Process 'tg://resolve?domain=<usuario>' (o 'tg://resolve?phone=<número sin +>') → Telegram abre
 *   el chat con el cuadro de escritura enfocado → espera la ventana (1,5 s si ya estaba abierta, 6 s si
 *   arranca) → [texto] pegar desde el portapapeles + Enter.
 *   [archivo] imagen o archivo al portapapeles → Ctrl+V → Telegram muestra el diálogo «Enviar como foto /
 *   archivo» con el pie enfocado → 2 s → pegar el pie → Enter.
 *
 * Limitaciones: tg://resolve?phone= solo funciona si ese número está entre tus contactos de Telegram o
 * permite que lo encuentren por teléfono. Sin usuario ni teléfono no se intenta nada.
 *
 * Si Telegram Desktop no está instalado: se abre https://t.me/<usuario> (o https://t.me/+<número>) en el
 * navegador y se copia el mensaje al portapapeles para que el usuario lo pegue y lo envíe.
 */
import { APP_TELEGRAM, ejecutarPlan, VK, type Paso, type PlanAutomatizacion } from './automatizacion'
import { esImagen, type ContenidoEnvio, type DestinoMensaje, type ResultadoEnvio } from './envio'
import { urlTelegramEscritorio, urlTelegramWeb } from './enlaces'
import { SOLO_WINDOWS, type Entorno } from '../herramientas/tipos'

function destinoUrl(d: DestinoMensaje): { usuario?: string; telefono?: string } {
  return d.telegramUser ? { usuario: d.telegramUser } : { telefono: d.telefono }
}

/** Plan de automatización (función pura). */
export function planTelegram(destino: DestinoMensaje, contenido: ContenidoEnvio, modo: 'enviar' | 'abrir' = 'enviar'): PlanAutomatizacion {
  if (!destino.telegramUser && !destino.telefono) throw new Error('Falta el usuario o el teléfono de Telegram.')
  const pasos: Paso[] = []
  if (modo === 'enviar') {
    pasos.push({ tipo: 'esperar', ms: 500 })
    if (contenido.textoAntes) pasos.push({ tipo: 'pegarTexto', texto: contenido.textoAntes }, { tipo: 'teclas', vks: [VK.ENTER] }, { tipo: 'esperar', ms: 900 })
    if (contenido.archivo) {
      pasos.push(esImagen(contenido.archivo) ? { tipo: 'pegarImagen', ruta: contenido.archivo } : { tipo: 'pegarArchivo', ruta: contenido.archivo })
      pasos.push({ tipo: 'esperar', ms: 2000 })
      if (contenido.pie) pasos.push({ tipo: 'pegarTexto', texto: contenido.pie })
      pasos.push({ tipo: 'teclas', vks: [VK.ENTER] }, { tipo: 'esperar', ms: 800 })
    } else if (contenido.texto) {
      pasos.push({ tipo: 'pegarTexto', texto: contenido.texto }, { tipo: 'teclas', vks: [VK.ENTER] }, { tipo: 'esperar', ms: 600 })
    }
  }
  return { app: APP_TELEGRAM, uri: urlTelegramEscritorio(destinoUrl(destino)), pasos, esperaAbiertaMs: 1500, esperaArranqueMs: 6000, limiteVentanaMs: 30_000 }
}

export async function enviarTelegram(
  entorno: Entorno,
  destino: DestinoMensaje,
  contenido: ContenidoEnvio,
  opciones: { modo?: 'enviar' | 'abrir'; signal?: AbortSignal } = {}
): Promise<ResultadoEnvio> {
  const modo = opciones.modo ?? 'enviar'
  if (entorno.plataforma !== 'win32') return { ok: false, enviado: false, via: 'ninguna', mensaje: SOLO_WINDOWS }
  if (!destino.telegramUser && !destino.telefono)
    return { ok: false, enviado: false, via: 'ninguna', mensaje: `${destino.nombre} no tiene usuario de Telegram ni teléfono guardado. Pide al usuario su @usuario de Telegram.` }
  if (modo === 'enviar' && !contenido.texto && !contenido.archivo) return { ok: false, enviado: false, via: 'ninguna', mensaje: 'No hay nada que enviar: falta el mensaje o el archivo.' }

  let r
  try {
    r = await ejecutarPlan(entorno.ejecutor, planTelegram(destino, contenido, modo), opciones.signal)
  } catch (e) {
    return {
      ok: false,
      enviado: false,
      via: 'escritorio',
      mensaje: `No pude completar el envío en Telegram: ${(e as Error).message} Revisa el chat antes de reintentarlo para no duplicar el mensaje.`
    }
  }

  if (r.estado === 'no_instalada') {
    const url = urlTelegramWeb(destinoUrl(destino))
    await entorno.electron.abrirExterno(url)
    if (modo === 'abrir') return { ok: true, enviado: false, via: 'web', mensaje: `Telegram Desktop no está instalado: abrí ${url} en el navegador.` }
    const texto = [contenido.textoAntes, contenido.texto ?? contenido.pie].filter(Boolean).join('\n\n')
    if (texto) await entorno.electron.escribirPortapapeles(texto)
    return {
      ok: true,
      enviado: false,
      via: 'web',
      mensaje:
        `Telegram Desktop no está instalado, así que abrí ${url} en el navegador.` +
        (texto ? ' Copié el mensaje al portapapeles: el usuario debe pegarlo (Ctrl+V) y pulsar Enter. AÚN NO se ha enviado.' : '') +
        (contenido.archivo ? ` El archivo debe adjuntarlo a mano (${contenido.archivo}).` : '')
    }
  }

  const quien = destino.telegramUser ? `${destino.nombre} (@${destino.telegramUser})` : destino.nombre
  if (modo === 'abrir') return { ok: true, enviado: false, via: 'escritorio', mensaje: `Abrí el chat de Telegram con ${quien}.` }
  const que = contenido.archivo ? (contenido.textoAntes ? 'el mensaje y el archivo' : 'el archivo') : 'el mensaje'
  return { ok: true, enviado: true, via: 'escritorio', mensaje: `Envié ${que} por Telegram a ${quien}.` }
}
