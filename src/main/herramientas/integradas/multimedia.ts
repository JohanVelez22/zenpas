/** Volumen, teclas multimedia, brillo y simulación de teclado en Windows. */
import { ejecutarPowerShell, escaparSendKeys, literalPs, numeroPs } from '../powershell'
import { esperarAtenuador } from '../../voz/atenuadorActual'
import { fallo, ok, SOLO_WINDOWS, type DependenciasIntegradas, type Entorno, type Herramienta } from '../tipos'

/* ───────────── C# auxiliar: audio (CoreAudio) y pulsación de teclas (keybd_event) ───────────── */

export const TIPO_AUDIO = `
if (-not ('ZenpasAudio' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  int f(); int g(); int h(); int i();
  int SetMasterVolumeLevelScalar(float fLevel, Guid pguidEventContext);
  int j();
  int GetMasterVolumeLevelScalar(out float pfLevel);
  int k(); int l(); int m(); int n();
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, Guid pguidEventContext);
  int GetMute(out bool pbMute);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref Guid id, int clsCtx, int activationParams, out IAudioEndpointVolume aev); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int f(); int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorComObject { }
public static class ZenpasAudio {
  static IAudioEndpointVolume Vol() {
    var enumerator = new MMDeviceEnumeratorComObject() as IMMDeviceEnumerator;
    IMMDevice dev = null;
    Marshal.ThrowExceptionForHR(enumerator.GetDefaultAudioEndpoint(0, 1, out dev));
    IAudioEndpointVolume epv = null;
    var epvid = typeof(IAudioEndpointVolume).GUID;
    Marshal.ThrowExceptionForHR(dev.Activate(ref epvid, 23, 0, out epv));
    return epv;
  }
  public static float Volume {
    get { float v = -1; Marshal.ThrowExceptionForHR(Vol().GetMasterVolumeLevelScalar(out v)); return v; }
    set { Marshal.ThrowExceptionForHR(Vol().SetMasterVolumeLevelScalar(value, Guid.Empty)); }
  }
  public static bool Mute {
    get { bool m; Marshal.ThrowExceptionForHR(Vol().GetMute(out m)); return m; }
    set { Marshal.ThrowExceptionForHR(Vol().SetMute(value, Guid.Empty)); }
  }
}
'@
}
`

export const TIPO_TECLAS = `
if (-not ('ZenpasTeclas' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ZenpasTeclas {
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  static bool Extendida(byte k) {
    return (k >= 0x21 && k <= 0x2E) || k == 0x5B || k == 0x5C || (k >= 0xA6 && k <= 0xB7) || k == 0x6F || k == 0x90;
  }
  public static void Pulsar(byte[] teclas) {
    foreach (var k in teclas) keybd_event(k, 0, Extendida(k) ? 1u : 0u, UIntPtr.Zero);
    System.Threading.Thread.Sleep(30);
    for (int i = teclas.Length - 1; i >= 0; i--) keybd_event(teclas[i], 0, (Extendida(teclas[i]) ? 1u : 0u) | 2u, UIntPtr.Zero);
  }
}
'@
}
`

/**
 * Control de reproducción por la API de Windows (GlobalSystemMediaTransportControls), la misma que usan
 * los controles multimedia de la barra de tareas. A diferencia de las teclas multimedia, llega a Brave,
 * Chrome, Edge, Spotify… aunque el navegador ignore las teclas o las dirija a otra pestaña.
 * Imprime «OK|<app>|<qué hizo>» o «SIN_SESION».
 */
export type AccionMedios = 'reproducir_pausar' | 'pausar' | 'reanudar' | 'siguiente' | 'anterior' | 'detener'

export function scriptControlMedios(accion: AccionMedios): string {
  return `
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Esperar($op, [Type]$tipo) { $t = $asTask.MakeGenericMethod($tipo).Invoke($null, @($op)); [void]$t.Wait(5000); $t.Result }
$T = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$mgr = Esperar ($T::RequestAsync()) $T
$sesiones = @($mgr.GetSessions())
if ($sesiones.Count -eq 0) { 'SIN_SESION'; exit 0 }
$sonando = @($sesiones | Where-Object { $_.GetPlaybackInfo().PlaybackStatus -eq 'Playing' })
$actual = if ($sonando.Count) { $sonando[0] } else { $mgr.GetCurrentSession() }
if (-not $actual) { $actual = $sesiones[0] }
function Pausar($lista) {
  foreach ($s in $lista) { [void](Esperar ($s.TryPauseAsync()) ([bool])) }
  # algunas webs (TikTok, reproductores propios) dicen que sí pero siguen sonando: se comprueba
  Start-Sleep -Milliseconds 700
  $siguen = @($lista | Where-Object { $_.GetPlaybackInfo().PlaybackStatus -eq 'Playing' })
  foreach ($s in $siguen) { [void](Esperar ($s.TryTogglePlayPauseAsync()) ([bool])) }
  if ($siguen.Count) { Start-Sleep -Milliseconds 700; $siguen = @($siguen | Where-Object { $_.GetPlaybackInfo().PlaybackStatus -eq 'Playing' }) }
  if ($siguen.Count) { "NO_PAUSO|$($siguen[0].SourceAppUserModelId)" } else { "OK|$($lista[0].SourceAppUserModelId)|pausa" }
}
$accion = '${accion}'
switch ($accion) {
  'reproducir_pausar' {
    if ($sonando.Count) { Pausar $sonando }
    else { [void](Esperar ($actual.TryPlayAsync()) ([bool])); "OK|$($actual.SourceAppUserModelId)|reanuda" }
  }
  'pausar' {
    if ($sonando.Count) { Pausar $sonando }
    else { "OK|$($actual.SourceAppUserModelId)|ya_pausado" }
  }
  'reanudar' {
    if ($sonando.Count) { "OK|$($sonando[0].SourceAppUserModelId)|ya_sonando" }
    else { [void](Esperar ($actual.TryPlayAsync()) ([bool])); "OK|$($actual.SourceAppUserModelId)|reanuda" }
  }
  'siguiente' { [void](Esperar ($actual.TrySkipNextAsync()) ([bool])); "OK|$($actual.SourceAppUserModelId)|siguiente" }
  'anterior' { [void](Esperar ($actual.TrySkipPreviousAsync()) ([bool])); "OK|$($actual.SourceAppUserModelId)|anterior" }
  'detener' {
    $objetivo = if ($sonando.Count) { $sonando } else { @($actual) }
    foreach ($s in $objetivo) { if (-not (Esperar ($s.TryStopAsync()) ([bool]))) { [void](Esperar ($s.TryPauseAsync()) ([bool])) } }
    "OK|$($actual.SourceAppUserModelId)|detener"
  }
}
`
}

/** «brave.exe» / «Spotify.exe» / «Microsoft.ZuneMusic_…!Microsoft.ZuneMusic» → nombre legible */
export function nombreAppMedios(id: string): string {
  const base = id.split(/[\\/!]/).pop() ?? id
  const limpio = base.replace(/\.exe$/i, '').replace(/_.*$/, '')
  const conocidos: Record<string, string> = { brave: 'Brave', chrome: 'Chrome', msedge: 'Edge', firefox: 'Firefox', spotify: 'Spotify', 'microsoft.zunemusic': 'Reproductor multimedia', vlc: 'VLC', opera: 'Opera' }
  return conocidos[limpio.toLowerCase()] ?? limpio
}

/** Script que pulsa una combinación de teclas virtuales (códigos VK ya validados como enteros 1..254) */
export function scriptPulsar(vks: number[]): string {
  const lista = vks.map((v) => {
    if (!Number.isInteger(v) || v < 1 || v > 254) throw new Error('Código de tecla no válido.')
    return String(v)
  })
  return `${TIPO_TECLAS}\n[ZenpasTeclas]::Pulsar([byte[]](${lista.join(',')}))`
}

/* ───────────────────────── Combinaciones de teclas ───────────────────────── */

const MODIFICADORES: Record<string, number> = {
  ctrl: 0x11, control: 0x11, shift: 0x10, mayus: 0x10, mayusculas: 0x10, alt: 0x12, win: 0x5b, windows: 0x5b, meta: 0x5b, super: 0x5b
}
const TECLAS: Record<string, number> = {
  enter: 0x0d, intro: 0x0d, return: 0x0d, tab: 0x09, tabulador: 0x09, esc: 0x1b, escape: 0x1b, espacio: 0x20, space: 0x20,
  backspace: 0x08, retroceso: 0x08, borrar: 0x08, delete: 0x2e, supr: 0x2e, suprimir: 0x2e, insert: 0x2d, insertar: 0x2d,
  home: 0x24, inicio: 0x24, end: 0x23, fin: 0x23, pageup: 0x21, repag: 0x21, pagedown: 0x22, avpag: 0x22,
  left: 0x25, izquierda: 0x25, up: 0x26, arriba: 0x26, right: 0x27, derecha: 0x27, down: 0x28, abajo: 0x28,
  printscreen: 0x2c, imprpant: 0x2c, capslock: 0x14, bloqmayus: 0x14,
  volumenarriba: 0xaf, volumenabajo: 0xae, silencio: 0xad, playpause: 0xb3, siguiente: 0xb0, anterior: 0xb1, stop: 0xb2
}

/** Convierte "ctrl+shift+esc" o "alt+f4" en códigos de tecla virtual. Lanza un Error en español si no es válida. */
export function parsearCombinacion(texto: string): number[] {
  const partes = texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/\s*\+\s*/)
    .map((p) => p.replace(/\s+/g, ''))
    .filter(Boolean)
  if (!partes.length || partes.length > 5) throw new Error('Combinación de teclas vacía o demasiado larga.')
  const vks: number[] = []
  for (const p of partes) {
    let vk: number | undefined = MODIFICADORES[p] ?? TECLAS[p]
    if (vk === undefined && /^[a-z]$/.test(p)) vk = p.toUpperCase().charCodeAt(0)
    if (vk === undefined && /^[0-9]$/.test(p)) vk = p.charCodeAt(0)
    if (vk === undefined && /^f([1-9]|1[0-9]|2[0-4])$/.test(p)) vk = 0x6f + Number(p.slice(1))
    if (vk === undefined) throw new Error(`No conozco la tecla «${p}».`)
    vks.push(vk)
  }
  // Ctrl+Alt+Supr está reservada por Windows y no se puede simular
  if (vks.includes(0x11) && vks.includes(0x12) && vks.includes(0x2e)) throw new Error('Windows no permite simular Ctrl+Alt+Supr.')
  return vks
}

/* ───────────────────────── Herramientas ───────────────────────── */

function soloWindows(entorno: Entorno): boolean {
  return entorno.plataforma === 'win32'
}

export function herramientasMultimedia({ entorno }: DependenciasIntegradas): Herramienta[] {
  return [
    {
      name: 'control_volumen',
      description:
        'Controla el volumen general de Windows. acciones: subir, bajar (cantidad en puntos porcentuales, por defecto 10), establecer (cantidad = porcentaje 0-100), silenciar, activar_sonido, consultar.',
      parameters: {
        type: 'object',
        properties: {
          accion: { type: 'string', enum: ['subir', 'bajar', 'establecer', 'silenciar', 'activar_sonido', 'consultar'] },
          cantidad: { type: 'number', minimum: 0, maximum: 100, description: 'Puntos a subir/bajar o porcentaje a establecer' }
        },
        required: ['accion']
      },
      risk: 'seguro',
      source: 'integrada',
      timeoutMs: 20_000,
      async run(args, { signal }) {
        if (!soloWindows(entorno)) return fallo(SOLO_WINDOWS)
        // si Zenpas bajó la música para escuchar, primero se devuelve (si no, «sube el volumen» partiría del 30 %)
        await esperarAtenuador()
        const accion = String(args['accion'])
        if (accion === 'establecer' && args['cantidad'] === undefined) return fallo('Indica el porcentaje de volumen (0-100).')
        const cantidad = Math.round(Number(args['cantidad'] ?? 10))
        const script = `${TIPO_AUDIO}
$accion = ${literalPs(accion)}
$valor = ${numeroPs(cantidad)}
switch ($accion) {
  'subir' { [ZenpasAudio]::Mute = $false; [ZenpasAudio]::Volume = [float][Math]::Min([double]1.0, [double]([ZenpasAudio]::Volume + $valor / 100)) }
  'bajar' { [ZenpasAudio]::Volume = [float][Math]::Max([double]0.0, [double]([ZenpasAudio]::Volume - $valor / 100)) }
  'establecer' { [ZenpasAudio]::Mute = $false; [ZenpasAudio]::Volume = [float]($valor / 100) }
  'silenciar' { [ZenpasAudio]::Mute = $true }
  'activar_sonido' { [ZenpasAudio]::Mute = $false }
}
Write-Output ('{0}|{1}' -f [Math]::Round([ZenpasAudio]::Volume * 100), [ZenpasAudio]::Mute)`
        let salida: string
        try {
          salida = await ejecutarPowerShell(entorno.ejecutor, script, { signal, timeoutMs: 20_000 })
        } catch (e) {
          // alternativa: teclas multimedia (cada pulsación son 2 puntos)
          const vk = accion === 'subir' ? 0xaf : accion === 'bajar' ? 0xae : accion === 'silenciar' || accion === 'activar_sonido' ? 0xad : 0
          if (!vk) return fallo(`No pude cambiar el volumen: ${(e as Error).message}`)
          const veces = vk === 0xad ? 1 : Math.max(1, Math.min(50, Math.round(cantidad / 2)))
          const pulsar = `${TIPO_TECLAS}\nfor ($i = 0; $i -lt ${veces}; $i++) { [ZenpasTeclas]::Pulsar([byte[]](${vk})) }`
          await ejecutarPowerShell(entorno.ejecutor, pulsar, { signal, timeoutMs: 20_000 })
          return ok('Ajusté el volumen con las teclas multimedia.')
        }
        const [nivel, silencio] = salida.split('|')
        const silenciado = /true/i.test(silencio ?? '')
        return ok(silenciado ? `El sonido está silenciado (volumen ${nivel} %).` : `Volumen al ${nivel} %.`, { volumen: Number(nivel), silenciado })
      }
    },
    {
      name: 'control_multimedia',
      description: 'Controla la reproducción de música o vídeo (Spotify, YouTube, etc.) (Spotify, Brave, Chrome…): pausar, reanudar (reproducir/play), reproducir_pausar (alternar), siguiente, anterior, detener. Usa pausar o reanudar cuando el usuario sea explícito.',
      parameters: { type: 'object', properties: { accion: { type: 'string', enum: ['pausar', 'reanudar', 'reproducir_pausar', 'siguiente', 'anterior', 'detener'] } }, required: ['accion'] },
      risk: 'seguro',
      source: 'integrada',
      timeoutMs: 15_000,
      async run(args, { signal }) {
        if (!soloWindows(entorno)) return fallo(SOLO_WINDOWS)
        const mapa: Record<string, [number, string]> = {
          reproducir_pausar: [0xb3, 'Pausé o reanudé la reproducción.'],
          pausar: [0xb3, 'Pausé la reproducción.'],
          reanudar: [0xb3, 'Reanudé la reproducción.'],
          siguiente: [0xb0, 'Pasé a la siguiente pista.'],
          anterior: [0xb1, 'Volví a la pista anterior.'],
          detener: [0xb2, 'Detuve la reproducción.']
        }
        const accion = String(args['accion']) as AccionMedios
        if (!mapa[accion]) return fallo('Acción multimedia no válida.')
        const [vk, msg] = mapa[accion]!
        // primero la API de controles multimedia de Windows (llega al navegador o a Spotify de verdad)
        try {
          const salida = await ejecutarPowerShell(entorno.ejecutor, scriptControlMedios(accion), { signal, timeoutMs: 12_000 })
          const linea = salida.split(/\r?\n/).map((l) => l.trim()).find((l) => l.startsWith('OK|'))
          if (linea) {
            const [, app = '', hecho = ''] = linea.split('|')
            const donde = app ? ` en ${nombreAppMedios(app)}` : ''
            const textos: Record<string, string> = { pausa: `Pausé la reproducción${donde}.`, reanuda: `Reanudé la reproducción${donde}.`, siguiente: `Pasé a la siguiente pista${donde}.`, anterior: `Volví a la pista anterior${donde}.`, detener: `Detuve la reproducción${donde}.`, ya_pausado: `No había nada sonando${donde}; ya estaba en pausa.`, ya_sonando: `Ya está sonando${donde}.` }
            return ok(textos[hecho] ?? msg)
          }
          const noPauso = /NO_PAUSO\|([^\r\n]*)/.exec(salida)
          if (noPauso) {
            const app = nombreAppMedios(noPauso[1] ?? '')
            return fallo(`${app || 'La aplicación'} no respondió a la pausa: sigue sonando. Puede que esa página no admita los controles multimedia de Windows; páusala desde la propia ventana.`)
          }
          if (/SIN_SESION/.test(salida)) return fallo('No hay nada reproduciéndose que pueda controlar.')
        } catch (e) {
          if (signal?.aborted) throw e
          console.warn('[zenpas] controles multimedia de Windows no disponibles; uso las teclas', e)
        }
        await ejecutarPowerShell(entorno.ejecutor, scriptPulsar([vk]), { signal, timeoutMs: 15_000 })
        return ok(msg)
      }
    },
    {
      name: 'brillo_pantalla',
      description: 'Consulta o cambia el brillo de la pantalla (portátiles y tabletas; muchos monitores externos no lo permiten). acciones: establecer (porcentaje), subir, bajar, consultar.',
      parameters: {
        type: 'object',
        properties: {
          accion: { type: 'string', enum: ['establecer', 'subir', 'bajar', 'consultar'], default: 'establecer' },
          cantidad: { type: 'number', minimum: 0, maximum: 100, description: 'Porcentaje (establecer) o puntos (subir/bajar, por defecto 10)' }
        },
        required: ['accion']
      },
      risk: 'seguro',
      source: 'integrada',
      timeoutMs: 20_000,
      async run(args, { signal }) {
        if (!soloWindows(entorno)) return fallo(SOLO_WINDOWS)
        const accion = String(args['accion'])
        if (accion === 'establecer' && args['cantidad'] === undefined) return fallo('Indica el porcentaje de brillo (0-100).')
        const cantidad = Math.round(Number(args['cantidad'] ?? 10))
        const script = `
$accion = ${literalPs(accion)}
$valor = ${numeroPs(cantidad)}
$info = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $info) { throw 'Tu pantalla no permite ajustar el brillo desde Windows (es habitual en monitores externos).' }
$actual = [int]$info.CurrentBrightness
switch ($accion) {
  'subir' { $obj = [Math]::Min(100, $actual + $valor) }
  'bajar' { $obj = [Math]::Max(0, $actual - $valor) }
  'establecer' { $obj = [Math]::Max(0, [Math]::Min(100, $valor)) }
  default { $obj = $actual }
}
if ($obj -ne $actual) {
  Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods | Select-Object -First 1 | Invoke-CimMethod -MethodName WmiSetBrightness -Arguments @{ Timeout = [uint32]1; Brightness = [byte]$obj } | Out-Null
}
Write-Output $obj`
        const salida = await ejecutarPowerShell(entorno.ejecutor, script, { signal, timeoutMs: 20_000 })
        return ok(`Brillo al ${salida.trim()} %.`, { brillo: Number(salida) })
      }
    },
    {
      name: 'escribir_texto',
      description: 'Escribe texto en la ventana que tiene el foco, como si el usuario lo tecleara (máx. 2000 caracteres). Útil para dictado.',
      parameters: { type: 'object', properties: { texto: { type: 'string', minLength: 1, maxLength: 2000 } }, required: ['texto'] },
      risk: 'moderado',
      source: 'integrada',
      timeoutMs: 60_000,
      resumen: (a) => `Escribir en la ventana activa: «${String(a['texto']).slice(0, 80)}${String(a['texto']).length > 80 ? '…' : ''}»`,
      async run(args, { signal }) {
        if (!soloWindows(entorno)) return fallo(SOLO_WINDOWS)
        const texto = escaparSendKeys(String(args['texto']))
        const script = `Add-Type -AssemblyName System.Windows.Forms\nStart-Sleep -Milliseconds 300\n[System.Windows.Forms.SendKeys]::SendWait(${literalPs(texto)})`
        await ejecutarPowerShell(entorno.ejecutor, script, { signal, timeoutMs: 60_000 })
        return ok('Texto escrito en la ventana activa.')
      }
    },
    {
      name: 'enviar_teclas',
      description:
        'Pulsa una combinación de teclas en la ventana activa, p. ej. "ctrl+c", "ctrl+v", "alt+tab", "alt+f4", "win+d", "enter", "ctrl+shift+esc". Se puede repetir con "veces".',
      parameters: {
        type: 'object',
        properties: {
          combinacion: { type: 'string', description: 'Teclas separadas por +', minLength: 1, maxLength: 60 },
          veces: { type: 'integer', minimum: 1, maximum: 20, default: 1 }
        },
        required: ['combinacion']
      },
      risk: 'moderado',
      source: 'integrada',
      timeoutMs: 20_000,
      resumen: (a) => `Pulsar ${String(a['combinacion'])}${Number(a['veces'] ?? 1) > 1 ? ` ${a['veces']} veces` : ''}`,
      async run(args, { signal }) {
        if (!soloWindows(entorno)) return fallo(SOLO_WINDOWS)
        let vks: number[]
        try {
          vks = parsearCombinacion(String(args['combinacion']))
        } catch (e) {
          return fallo((e as Error).message)
        }
        const veces = Math.max(1, Math.min(20, Number(args['veces'] ?? 1)))
        const script = `${TIPO_TECLAS}\nfor ($i = 0; $i -lt ${veces}; $i++) { [ZenpasTeclas]::Pulsar([byte[]](${vks.join(',')})); Start-Sleep -Milliseconds 60 }`
        await ejecutarPowerShell(entorno.ejecutor, script, { signal, timeoutMs: 20_000 })
        return ok(`Pulsé ${String(args['combinacion'])}${veces > 1 ? ` ${veces} veces` : ''}.`)
      }
    }
  ]
}
