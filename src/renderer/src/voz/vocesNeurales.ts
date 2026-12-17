/**
 * Catálogo curado de voces neurales Piper en español para el motor 'neural-local'.
 *
 * Los modelos (.onnx + .onnx.json) se descargan una sola vez desde Hugging Face y se guardan
 * en el almacenamiento privado del navegador (OPFS, o IndexedDB si no hay OPFS). Después, la
 * síntesis es 100 % local: sin internet y sin claves.
 *
 * Los ids coinciden con los de piper-voices (y con PATH_MAP de @mintplex-labs/piper-tts-web),
 * salvo las variantes de locutor de modelos multi-locutor, que llevan el sufijo `#<locutor>`.
 */

export type GeneroVoz = 'masculina' | 'femenina'
export type CalidadVoz = 'x_low' | 'low' | 'medium' | 'high'

export interface VozNeural {
  /** id que se guarda en settings.voice.neuralVoice */
  id: string
  /** nombre amigable para la interfaz */
  nombre: string
  acento: string
  genero: GeneroVoz
  calidad: CalidadVoz
  /** tamaño aproximado del modelo en MB (sin el fonemizador común, ~18 MB una sola vez) */
  tamanoMB: number
  /** nombre del modelo Piper (archivo `<modelo>.onnx`) */
  modelo: string
  /** ruta dentro del repositorio piper-voices */
  ruta: string
  /** índice de locutor en modelos multi-locutor */
  locutor?: number
  /** el espejo de diffusionstudio no tiene todas las voces: solo el repositorio oficial */
  soloOficial?: boolean
  /** sugerencia para la interfaz */
  recomendada?: 'jarvis' | 'femenina'
  descripcion: string
}

/** Espejo usado por @mintplex-labs/piper-tts-web (HF_BASE). */
export const HF_PIPER_ESPEJO = 'https://huggingface.co/diffusionstudio/piper-voices/resolve/main'
/** Repositorio oficial de Rhasspy. */
export const HF_PIPER_OFICIAL = 'https://huggingface.co/rhasspy/piper-voices/resolve/main'

/**
 * Fonemizador espeak-ng compilado a WASM (el mismo que usa piper-tts-web, WASM_BASE).
 * Común a todas las voces; se descarga y guarda una vez.
 */
const BASE_FONEMIZADOR = 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize'
export const RECURSOS_FONEMIZADOR = {
  wasm: { nombre: 'piper_phonemize.wasm', urls: [`${BASE_FONEMIZADOR}.wasm`] },
  datos: { nombre: 'piper_phonemize.data', urls: [`${BASE_FONEMIZADOR}.data`], bytesAprox: 18_077_249 }
} as const

export const VOZ_NEURAL_PREDETERMINADA = 'es_MX-claude-high'

const MB = 1_000_000

export const VOCES_NEURALES: readonly VozNeural[] = [
  {
    id: 'es_ES-davefx-medium',
    nombre: 'Dave',
    acento: 'España',
    genero: 'masculina',
    calidad: 'medium',
    tamanoMB: 63,
    modelo: 'es_ES-davefx-medium',
    ruta: 'es/es_ES/davefx/medium',
    recomendada: 'jarvis',
    descripcion: 'Masculina, grave y serena. La más parecida a un mayordomo tipo JARVIS.'
  },
  {
    id: 'es_MX-claude-high',
    nombre: 'Claude',
    acento: 'México',
    genero: 'femenina',
    calidad: 'high',
    tamanoMB: 63,
    modelo: 'es_MX-claude-high',
    ruta: 'es/es_MX/claude/high',
    recomendada: 'femenina',
    descripcion: 'Femenina, clara y natural. Calidad alta.'
  },
  {
    id: 'es_AR-daniela-high',
    nombre: 'Daniela',
    acento: 'Argentina',
    genero: 'femenina',
    calidad: 'high',
    tamanoMB: 114,
    modelo: 'es_AR-daniela-high',
    ruta: 'es/es_AR/daniela/high',
    soloOficial: true,
    descripcion: 'Femenina, cálida y expresiva. Calidad alta.'
  },
  {
    id: 'es_MX-ald-medium',
    nombre: 'Ald',
    acento: 'México',
    genero: 'masculina',
    calidad: 'medium',
    tamanoMB: 63,
    modelo: 'es_MX-ald-medium',
    ruta: 'es/es_MX/ald/medium',
    descripcion: 'Masculina, neutra y cercana.'
  },
  {
    id: 'es_ES-sharvard-medium',
    nombre: 'Sharvard (él)',
    acento: 'España',
    genero: 'masculina',
    calidad: 'medium',
    tamanoMB: 77,
    modelo: 'es_ES-sharvard-medium',
    ruta: 'es/es_ES/sharvard/medium',
    locutor: 0,
    descripcion: 'Masculina, dicción cuidada. Comparte modelo con «Sharvard (ella)».'
  },
  {
    id: 'es_ES-sharvard-medium#1',
    nombre: 'Sharvard (ella)',
    acento: 'España',
    genero: 'femenina',
    calidad: 'medium',
    tamanoMB: 77,
    modelo: 'es_ES-sharvard-medium',
    ruta: 'es/es_ES/sharvard/medium',
    locutor: 1,
    descripcion: 'Femenina, dicción cuidada. Comparte modelo con «Sharvard (él)».'
  },
  {
    id: 'es_ES-carlfm-x_low',
    nombre: 'Carlfm (ligera)',
    acento: 'España',
    genero: 'masculina',
    calidad: 'x_low',
    tamanoMB: 28,
    modelo: 'es_ES-carlfm-x_low',
    ruta: 'es/es_ES/carlfm/x_low',
    descripcion: 'Masculina, muy ligera y rápida; para equipos modestos.'
  }
]

export function buscarVozNeural(id: string | undefined | null): VozNeural | undefined {
  if (!id) return undefined
  return VOCES_NEURALES.find((v) => v.id === id) ?? VOCES_NEURALES.find((v) => v.modelo === id && v.locutor === undefined)
}

/** Voz configurada o, si no existe en el catálogo, la predeterminada. */
export function resolverVozNeural(id: string | undefined | null): VozNeural {
  return buscarVozNeural(id) ?? buscarVozNeural(VOZ_NEURAL_PREDETERMINADA)!
}

/** Descripción de los archivos de un modelo, lista para enviar al worker. */
export interface ArchivosModelo {
  modelo: string
  onnx: { nombre: string; urls: string[]; bytesAprox: number }
  config: { nombre: string; urls: string[] }
}

export function archivosModelo(voz: VozNeural): ArchivosModelo {
  const bases = voz.soloOficial ? [HF_PIPER_OFICIAL] : [HF_PIPER_ESPEJO, HF_PIPER_OFICIAL]
  const archivo = `${voz.ruta}/${voz.modelo}.onnx`
  return {
    modelo: voz.modelo,
    onnx: { nombre: `${voz.modelo}.onnx`, urls: bases.map((b) => `${b}/${archivo}`), bytesAprox: voz.tamanoMB * MB },
    config: { nombre: `${voz.modelo}.onnx.json`, urls: bases.map((b) => `${b}/${archivo}.json`) }
  }
}

const limitar = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v))

/** Velocidad de habla → length_scale de Piper (relativo al del modelo): length_scale = 1 / rate. */
export function escalaLongitudDesdeVelocidad(rate: number | undefined): number {
  const r = Number.isFinite(rate) && (rate as number) > 0 ? (rate as number) : 1
  return 1 / limitar(r, 0.5, 2)
}

export interface ParametrosSintesis {
  /** multiplicador del length_scale del modelo */
  escalaLongitud: number
  /** playbackRate del AudioBufferSourceNode (desplaza el tono) */
  velocidadReproduccion: number
}

/**
 * Parámetros para velocidad y tono. Piper no tiene control de tono: se reproduce a otra
 * velocidad (tono más grave/agudo) y se compensa la duración con el length_scale para que
 * la velocidad percibida siga siendo la pedida. El tono se limita a ±15 % para que no suene
 * artificial.
 */
export function parametrosSintesis(rate: number | undefined, pitch: number | undefined): ParametrosSintesis {
  const p = Number.isFinite(pitch) && (pitch as number) > 0 ? limitar(pitch as number, 0.85, 1.15) : 1
  return { escalaLongitud: escalaLongitudDesdeVelocidad(rate) * p, velocidadReproduccion: p }
}
