/** Reproducción de música (YouTube, YouTube Music y Spotify). */
export {
  buscarEnYouTube,
  crearReproductorMusica,
  planSpotify,
  SECUENCIA_SPOTIFY,
  SERVICIOS,
  spotifyEstaSonando,
  type ReproductorMusica,
  type ResultadoMusica,
  type ServicioMusica
} from './musica'
export { extraerObjetoJson, extraerYtInitialData, primerVideo, videosDeResultados, type VideoYouTube } from './youtube'
export { uriBusquedaSpotify, urlBusquedaSpotifyWeb, urlBusquedaYouTube, urlVideoYouTube } from './enlaces'
export { crearHerramientasMusica, type DependenciasMusica } from './herramientas'
