/**
 * Respondedor de cámara del renderer: cuando el proceso principal pide un fotograma, abre la cámara,
 * espera a que la autoexposición se estabilice, toma una sola imagen PNG y APAGA la cámara de
 * inmediato (privacidad). Nunca se guarda ni se muestra el vídeo.
 */

const ESPERA_AUTOEXPOSICION_MS = 600
const TIEMPO_MAXIMO_MS = 12_000

function esperar(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

function conTiempoMaximo<T>(p: Promise<T>, ms: number, mensaje: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(mensaje)), ms)
    p.then(
      (v) => {
        clearTimeout(t)
        resolve(v)
      },
      (e) => {
        clearTimeout(t)
        reject(e)
      }
    )
  })
}

function detener(stream: MediaStream | null): void {
  if (!stream) return
  for (const pista of stream.getTracks()) {
    try {
      pista.stop()
    } catch {
      /* ya estaba detenida */
    }
  }
}

/** Traduce los errores de getUserMedia a mensajes claros en español. */
export function mensajeErrorCamara(e: unknown): string {
  const nombre = (e as { name?: string } | null)?.name ?? ''
  switch (nombre) {
    case 'NotAllowedError':
    case 'SecurityError':
    case 'PermissionDeniedError':
      return 'Permiso de cámara denegado. Permite el acceso en Configuración de Windows > Privacidad y seguridad > Cámara.'
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return 'No se encontró ninguna cámara conectada.'
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'La cámara está en uso por otra aplicación o no responde.'
    default:
      return e instanceof Error && e.message ? `No se pudo usar la cámara: ${e.message}` : 'No se pudo usar la cámara.'
  }
}

/** Espera a que el vídeo tenga dimensiones y al menos un fotograma decodificado. */
async function esperarFotograma(video: HTMLVideoElement): Promise<void> {
  if (video.readyState < 2 || !video.videoWidth) {
    await new Promise<void>((resolve) => {
      const listo = (): void => {
        if (video.readyState >= 2 && video.videoWidth) {
          video.removeEventListener('loadeddata', listo)
          video.removeEventListener('resize', listo)
          resolve()
        }
      }
      video.addEventListener('loadeddata', listo)
      video.addEventListener('resize', listo)
      listo()
    })
  }
  // tiempo para que la autoexposición y el balance de blancos se ajusten
  await esperar(ESPERA_AUTOEXPOSICION_MS)
  // y un fotograma nuevo tras la espera, si el navegador lo permite
  const v = video as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number }
  if (typeof v.requestVideoFrameCallback === 'function') {
    await conTiempoMaximo(new Promise<void>((r) => v.requestVideoFrameCallback!(() => r())), 1000, 'sin fotograma').catch(() => undefined)
  }
}

/** Toma un único fotograma PNG de la cámara y la apaga. */
export async function capturarFotogramaCamara(): Promise<ArrayBuffer> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Este equipo no permite acceder a la cámara.')
  let stream: MediaStream | null = null
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 }, audio: false })
    video.srcObject = stream
    await video.play()
    await esperarFotograma(video)
    const ancho = video.videoWidth
    const alto = video.videoHeight
    if (!ancho || !alto) throw new Error('La cámara no envió ninguna imagen.')
    const canvas = document.createElement('canvas')
    canvas.width = ancho
    canvas.height = alto
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('No se pudo preparar la imagen.')
    ctx.drawImage(video, 0, 0, ancho, alto)
    // privacidad: la cámara se apaga en cuanto tenemos el fotograma
    detener(stream)
    stream = null
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'))
    canvas.width = 0
    canvas.height = 0
    if (!blob) throw new Error('No se pudo codificar la imagen de la cámara.')
    return await blob.arrayBuffer()
  } finally {
    detener(stream)
    video.pause()
    video.srcObject = null
  }
}

/**
 * Se suscribe a las peticiones de cámara del proceso principal. Las capturas se hacen de una en una.
 * Devuelve una función para cancelar la suscripción.
 */
export function instalarRespondedorCamara(): () => void {
  const api = typeof window !== 'undefined' ? (window as Partial<Window>).zenpas?.vision : undefined
  if (!api) return () => undefined
  let cola: Promise<void> = Promise.resolve()
  let activo = true

  const atender = async (id: string): Promise<void> => {
    let png: ArrayBuffer | null = null
    let error: string | undefined
    try {
      png = await conTiempoMaximo(capturarFotogramaCamara(), TIEMPO_MAXIMO_MS, 'La cámara tardó demasiado en responder.')
    } catch (e) {
      error = e instanceof Error && e.message.startsWith('La cámara tardó') ? e.message : mensajeErrorCamara(e)
    }
    if (!activo) return
    try {
      await api.respondCamera(id, png, error)
    } catch (e) {
      console.warn('[zenpas/camara] no se pudo responder al proceso principal', e)
    }
  }

  const quitar = api.onCameraRequest((req) => {
    if (!req || typeof req.id !== 'string') return
    cola = cola.then(() => atender(req.id))
  })
  return () => {
    activo = false
    quitar()
  }
}
