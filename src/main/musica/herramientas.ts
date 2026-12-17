/** Herramienta del asistente para reproducir música. */
import type { SettingsStore } from '../contratos'
import { fallo, ok, type Entorno, type Herramienta } from '../herramientas/tipos'
import { crearReproductorMusica, SERVICIOS, type ReproductorMusica, type ServicioMusica } from './musica'

export interface DependenciasMusica {
  entorno: Entorno
  settings: SettingsStore
}

export function crearHerramientasMusica(deps: DependenciasMusica & { reproductor?: ReproductorMusica }): Herramienta[] {
  const reproductor = deps.reproductor ?? crearReproductorMusica(deps.entorno, deps.settings.dataDir, () => deps.settings.get().musicService ?? 'auto')
  return [
    {
      name: 'reproducir_musica',
      description:
        'Busca y reproduce una canción, artista, álbum o lista. Servicios: youtube (abre el primer vídeo en el navegador), ' +
        'youtube_music o spotify (app de escritorio si está instalada; el inicio automático es de mejor esfuerzo). ' +
        'Pon «servicio» SOLO si el usuario nombra uno («en YouTube», «en Spotify»); si no lo nombra, omítelo y se usa el ' +
        'predeterminado de los ajustes (Spotify si está instalado). Para pausar o pasar de pista usa control_multimedia.',
      parameters: {
        type: 'object',
        properties: {
          consulta: { type: 'string', minLength: 1, maxLength: 200, description: 'Qué reproducir, p. ej. "Despacito Luis Fonsi" o "música para concentrarse"' },
          servicio: { type: 'string', enum: SERVICIOS, description: 'Solo si el usuario lo dijo: youtube, youtube_music o spotify' }
        },
        required: ['consulta']
      },
      risk: 'seguro',
      source: 'integrada',
      timeoutMs: 90_000,
      resumen: (a) => `Reproducir «${String(a['consulta'])}»${a['servicio'] ? ` en ${String(a['servicio'])}` : ''}`,
      async run(args, { signal }) {
        const servicio = SERVICIOS.includes(args['servicio'] as ServicioMusica) ? (args['servicio'] as ServicioMusica) : undefined
        const r = await reproductor.reproducir(String(args['consulta'] ?? ''), servicio, signal)
        const data = { servicio: r.servicio, titulo: r.titulo, url: r.url, reproduciendo: r.reproduciendo }
        if (!r.ok) return fallo(r.mensaje)
        // abierto pero sin sonar: se avisa al modelo sin rodeos (decía «ya está en Spotify, listo para escuchar»)
        return ok(r.reproduciendo ? r.mensaje : `${r.mensaje} (NO está sonando: díselo así al usuario, no digas que ya suena.)`, data)
      }
    }
  ]
}
