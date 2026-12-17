/** Enlaces de búsqueda y reproducción de YouTube, YouTube Music y Spotify (funciones puras). */

/** Página de resultados de YouTube filtrada a «solo vídeos» (sp=EgIQAQ==, sin canales ni listas). */
export function urlBusquedaYouTube(consulta: string): string {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(consulta.trim())}&sp=EgIQAQ%253D%253D`
}

export function urlVideoYouTube(videoId: string, servicio: 'youtube' | 'youtube_music' = 'youtube'): string {
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) throw new Error('Identificador de vídeo no válido.')
  return servicio === 'youtube_music' ? `https://music.youtube.com/watch?v=${videoId}` : `https://www.youtube.com/watch?v=${videoId}`
}

/** spotify:search:<consulta> para la app de escritorio (la consulta va codificada como URL). */
export function uriBusquedaSpotify(consulta: string): string {
  return `spotify:search:${encodeURIComponent(consulta.trim())}`
}

export function urlBusquedaSpotifyWeb(consulta: string): string {
  return `https://open.spotify.com/search/${encodeURIComponent(consulta.trim())}`
}
