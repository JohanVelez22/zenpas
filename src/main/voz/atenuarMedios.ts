/**
 * Bajar la música mientras Zenpas escucha una orden (como hacen Alexa o Siri) y devolverla después.
 *
 * Caso real (PC de Johan): con «Back in Black» sonando, el micrófono recogía la canción, el detector de
 * voz no encontraba el silencio del final y grababa los 10 s completos, y Whisper oía «Bousa Iron Man».
 *
 * Se baja el volumen general (CoreAudio) al 30 % de lo que estaba y se devuelve al terminar de escuchar.
 * Si mientras tanto el usuario cambió el volumen a mano, no se toca. El volumen original se guarda en
 * disco para devolverlo al arrancar si Zenpas se cerró con la música bajada.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ejecutarPowerShell } from '../herramientas/powershell'
import { TIPO_AUDIO } from '../herramientas/integradas/multimedia'
import type { Ejecutor } from '../herramientas/powershell'

/** a qué fracción del volumen se baja */
export const FACTOR_ATENUACION = 0.3
/** por debajo de este volumen no merece la pena bajarlo */
const MINIMO = 0.12
/** pausa antes de devolver el volumen (el ruido hace que deje de escuchar y vuelva a hacerlo enseguida) */
export const ESPERA_RESTAURAR_MS = 1500

export function scriptAtenuar(): string {
  return `${TIPO_AUDIO}
$v = [ZenpasAudio]::Volume
if ($v -gt ${MINIMO} -and -not [ZenpasAudio]::Mute) {
  $n = [Math]::Max(0.06, $v * ${FACTOR_ATENUACION})
  [ZenpasAudio]::Volume = [float]$n
  "BAJADO|$($v.ToString([Globalization.CultureInfo]::InvariantCulture))|$($n.ToString([Globalization.CultureInfo]::InvariantCulture))"
} else { 'SIN_CAMBIO' }
`
}

export function scriptRestaurar(original: number, bajado: number): string {
  const f = (x: number): string => x.toFixed(4)
  return `${TIPO_AUDIO}
$v = [ZenpasAudio]::Volume
# si el usuario lo cambió mientras Zenpas escuchaba («sube el volumen»), se respeta
if ([Math]::Abs($v - ${f(bajado)}) -lt 0.02) { [ZenpasAudio]::Volume = [float]${f(original)}; 'RESTAURADO' } else { 'CAMBIADO' }
`
}

export interface AtenuadorMedios {
  /** baja la música (si no estaba bajada ya) */
  atenuar(): Promise<void>
  /** la devuelve como estaba (tras una breve pausa, salvo `inmediato`) */
  restaurar(inmediato?: boolean): Promise<void>
  /** espera a que termine lo que esté en marcha (las órdenes de volumen lo esperan para no pisarse) */
  listo(): Promise<void>
}

export function crearAtenuador(opciones: {
  ejecutor: Ejecutor
  dataDir: string
  plataforma: NodeJS.Platform
  log?: (texto: string) => void
}): AtenuadorMedios {
  const archivo = join(opciones.dataDir, 'volumen-atenuado.json')
  let estado: { original: number; bajado: number } | null = null
  let deseado = false
  /** la vuelta del volumen espera un poco: si oye ruido y sigue escuchando, no sube y baja otra vez */
  let pendiente: { temporizador: ReturnType<typeof setTimeout>; fin: () => void } | null = null
  const cancelarPendiente = (): boolean => {
    if (!pendiente) return false
    clearTimeout(pendiente.temporizador)
    pendiente.fin()
    pendiente = null
    return true
  }
  let cola: Promise<void> = Promise.resolve()
  const enCola = (f: () => Promise<void>): Promise<void> => {
    cola = cola.then(f, f).catch(() => undefined)
    return cola
  }
  const ps = (script: string): Promise<string> =>
    ejecutarPowerShell(opciones.ejecutor, script, { timeoutMs: 8_000 }).then((r) => r.trim().split(/\r?\n/).pop() ?? '')

  const restaurarAhora = async (): Promise<void> => {
    if (!estado) return
    const { original, bajado } = estado
    estado = null
    try {
      const r = await ps(scriptRestaurar(original, bajado))
      opciones.log?.(r === 'RESTAURADO' ? `Música devuelta al ${Math.round(original * 100)} %` : 'Volumen cambiado mientras escuchaba: no lo toco')
    } catch (e) {
      opciones.log?.(`No pude devolver el volumen: ${String(e)}`)
    }
    try {
      rmSync(archivo, { force: true })
    } catch {
      /* sin importancia */
    }
  }

  // si Zenpas se cerró con la música bajada, se devuelve al arrancar
  if (opciones.plataforma === 'win32' && existsSync(archivo)) {
    try {
      const g = JSON.parse(readFileSync(archivo, 'utf8')) as { original?: unknown; bajado?: unknown }
      if (typeof g.original === 'number' && typeof g.bajado === 'number') {
        estado = { original: g.original, bajado: g.bajado }
        void enCola(restaurarAhora)
      } else rmSync(archivo, { force: true })
    } catch {
      /* archivo roto: se ignora */
    }
  }

  return {
    atenuar() {
      if (opciones.plataforma !== 'win32') return Promise.resolve()
      deseado = true
      cancelarPendiente()
      return enCola(async () => {
        if (!deseado || estado) return
        try {
          const r = await ps(scriptAtenuar())
          const m = /^BAJADO\|([\d.]+)\|([\d.]+)$/.exec(r)
          if (!m) return
          estado = { original: Number(m[1]), bajado: Number(m[2]) }
          try {
            writeFileSync(archivo, JSON.stringify(estado))
          } catch {
            /* sin importancia */
          }
          opciones.log?.(`Música bajada mientras escucho (del ${Math.round(estado.original * 100)} % al ${Math.round(estado.bajado * 100)} %)`)
          // si ya terminó de escuchar mientras se bajaba, se devuelve enseguida
          if (!deseado) await restaurarAhora()
        } catch (e) {
          opciones.log?.(`No pude bajar la música: ${String(e)}`)
        }
      })
    },
    restaurar(inmediato = false) {
      deseado = false
      cancelarPendiente()
      if (inmediato || !estado) return enCola(restaurarAhora)
      return new Promise<void>((fin) => {
        const temporizador = setTimeout(() => {
          pendiente = null
          void enCola(restaurarAhora).then(fin)
        }, ESPERA_RESTAURAR_MS)
        pendiente = { temporizador, fin }
      })
    },
    listo() {
      // una orden de volumen no espera a la pausa: se devuelve ya
      if (cancelarPendiente() && !deseado) void enCola(restaurarAhora)
      return cola
    }
  }
}

