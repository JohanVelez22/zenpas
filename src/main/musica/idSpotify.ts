/**
 * Id de la canción en Spotify. Abrir `spotify:track:<id>` en la app de escritorio la reproduce sin
 * pulsar teclas (probado en Spotify 1.3.13).
 */
const ID = /^[A-Za-z0-9]{22}$/

/** canciones que Zenpas pide por su cuenta (huevos de pascua) */
export const PISTAS_CONOCIDAS: Record<string, string> = {
  'back in black ac/dc': '08mG3Y1vljYA6bvDt4Wqkj',
  // sin el artista, el primer resultado de Spotify era el álbum y sonaba «Hells Bells»
  'back in black': '08mG3Y1vljYA6bvDt4Wqkj',
  'back in black de ac/dc': '08mG3Y1vljYA6bvDt4Wqkj',
  'ac/dc back in black': '08mG3Y1vljYA6bvDt4Wqkj'
}

export const claveConsulta = (c: string): string => c.trim().toLowerCase().replace(/\s+/g, ' ')

export interface PistaSpotify {
  id: string
  titulo?: string
}

export function idDeEnlace(enlace: string | undefined): string | null {
  const m = /(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/|spotify:track:)([A-Za-z0-9]{22})/.exec(enlace ?? '')
  return m ? m[1]! : null
}

/**
 * Id de Spotify de una canción conocida. Antes se averiguaba con Deezer + song.link, pero la API
 * pública de song.link se cerró (responde 401 PUBLIC_API_ACCESS_DEPRECATED): ahora la búsqueda pulsa
 * reproducir en la propia app (ver spotifyUia.ts).
 */
export async function buscarPistaSpotify(_f: typeof fetch, consulta: string, _signal?: AbortSignal): Promise<PistaSpotify | null> {
  const conocida = PISTAS_CONOCIDAS[claveConsulta(consulta)]
  return conocida && ID.test(conocida) ? { id: conocida } : null
}
