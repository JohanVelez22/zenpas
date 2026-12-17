/**
 * Automatización de apps de escritorio de Windows (WhatsApp, Telegram, Spotify) con PowerShell.
 *
 * Cómo funciona un «plan»:
 *   1. Comprueba que la app está instalada (protocolo registrado en HKCR, paquete de la Tienda o ventana
 *      abierta). Si no lo está, el script imprime ZENPAS:{"estado":"no_instalada"} y termina sin tocar nada.
 *   2. Guarda el portapapeles del usuario (texto, lista de archivos o imagen).
 *   3. Abre el enlace profundo (Start-Process 'whatsapp://send?...') o la app.
 *   4. Espera (con límite de tiempo) a que aparezca la ventana del proceso y la trae al primer plano con
 *      SetForegroundWindow + AttachThreadInput (user32), restaurándola si está minimizada.
 *   5. Ejecuta los pasos: pegar texto/imagen/archivo desde el portapapeles (Ctrl+V), pulsar teclas, esperar.
 *      ANTES de cada pegado o pulsación comprueba que la ventana sigue en primer plano; si el usuario
 *      cambió de ventana, se detiene con un error para no escribir nunca en otra aplicación.
 *   6. Restaura el portapapeles del usuario.
 *
 * Seguridad: todo el texto variable (mensaje, nombre, ruta, URI) se inserta con literalPs() (literal de
 * comillas simples: PowerShell no interpreta $, $(), ` ni comillas dentro) y el script viaja con
 * -EncodedCommand. Las teclas son códigos VK numéricos validados. El texto se pega desde el portapapeles
 * en lugar de teclearlo con SendKeys: así se respetan acentos, emoji y saltos de línea (que con SendKeys
 * se convertirían en Enter y enviarían el mensaje a trozos).
 */
import { ejecutarPowerShell, literalPs, numeroPs, type Ejecutor } from '../herramientas/powershell'

/* ───────────────────────── Apps conocidas ───────────────────────── */

export interface AppEscritorio {
  /** nombre visible en los mensajes */
  nombre: string
  /** nombres de proceso (sin .exe) cuyas ventanas cuentan como la app */
  procesos: string[]
  /** texto del título si la app es UWP alojada en ApplicationFrameHost */
  titulo: string
  /** protocolos que registra la app (HKEY_CLASSES_ROOT\<protocolo>) */
  protocolos: string[]
  /** patrón de Get-AppxPackage -Name para la versión de Microsoft Store */
  paqueteAppx: string
  /** URI que abre la app sin más (para la búsqueda por nombre) */
  uriInicio: string
}

export const APP_WHATSAPP: AppEscritorio = {
  nombre: 'WhatsApp',
  // «WhatsApp» (app nativa de la Tienda), «WhatsApp.Root» (versión WebView2 de 2025) y la antigua de escritorio
  procesos: ['WhatsApp', 'WhatsApp.Root', 'WhatsAppDesktop'],
  titulo: 'WhatsApp',
  protocolos: ['whatsapp'],
  paqueteAppx: '*WhatsAppDesktop*',
  uriInicio: 'whatsapp:'
}

export const APP_TELEGRAM: AppEscritorio = {
  nombre: 'Telegram',
  procesos: ['Telegram'],
  titulo: 'Telegram',
  protocolos: ['tg'],
  paqueteAppx: '*TelegramDesktop*',
  uriInicio: 'tg://'
}

export const APP_SPOTIFY: AppEscritorio = {
  nombre: 'Spotify',
  procesos: ['Spotify'],
  titulo: 'Spotify',
  protocolos: ['spotify'],
  paqueteAppx: '*SpotifyMusic*',
  uriInicio: 'spotify:'
}

/* ───────────────────────── Teclas (códigos VK) ───────────────────────── */

export const VK = {
  ENTER: 0x0d,
  CTRL: 0x11,
  ALT: 0x12,
  SHIFT: 0x10,
  ESC: 0x1b,
  TAB: 0x09,
  ABAJO: 0x28,
  A: 0x41,
  F: 0x46,
  K: 0x4b,
  L: 0x4c,
  V: 0x56
} as const

/* ───────────────────────── Plan ───────────────────────── */

export type Paso =
  | { tipo: 'pegarTexto'; texto: string }
  | { tipo: 'pegarImagen'; ruta: string }
  | { tipo: 'pegarArchivo'; ruta: string }
  | { tipo: 'teclas'; vks: number[] }
  | { tipo: 'esperar'; ms: number }

export interface PlanAutomatizacion {
  app: AppEscritorio
  /** enlace profundo a abrir con Start-Process; si falta se abre app.uriInicio */
  uri?: string
  pasos: Paso[]
  /** espera tras encontrar la ventana: si la app ya estaba abierta / si se acaba de arrancar */
  esperaAbiertaMs?: number
  esperaArranqueMs?: number
  /** tiempo máximo para que aparezca la ventana */
  limiteVentanaMs?: number
}

export interface ResultadoAutomatizacion {
  estado: 'ok' | 'no_instalada'
  /** título de la ventana antes y después (Spotify lo usa para saber si empezó a sonar) */
  tituloAntes?: string
  tituloDespues?: string
  /** true si la app no estaba abierta y hubo que arrancarla */
  arrancada?: boolean
}

const TIPO_VENTANAS = `
if (-not ('ZenpasVentanas' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Diagnostics;
using System.Runtime.InteropServices;
public static class ZenpasVentanas {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool unir);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);

  public static IntPtr Buscar(string[] procesos, string titulo) {
    IntPtr mejor = IntPtr.Zero;
    long area = 0;
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h)) return true;
      int largo = GetWindowTextLength(h);
      if (largo == 0) return true;
      StringBuilder sb = new StringBuilder(largo + 1);
      GetWindowText(h, sb, sb.Capacity);
      string t = sb.ToString();
      uint pid;
      GetWindowThreadProcessId(h, out pid);
      string nombre;
      try { nombre = Process.GetProcessById((int)pid).ProcessName; } catch { return true; }
      bool coincide = false;
      foreach (string p in procesos) if (string.Equals(nombre, p, StringComparison.OrdinalIgnoreCase)) coincide = true;
      if (!coincide && string.Equals(nombre, "ApplicationFrameHost", StringComparison.OrdinalIgnoreCase) && titulo.Length > 0 && t.IndexOf(titulo, StringComparison.OrdinalIgnoreCase) >= 0) coincide = true;
      if (!coincide) return true;
      RECT r;
      if (!GetWindowRect(h, out r)) return true;
      long a = (long)(r.Right - r.Left) * (long)(r.Bottom - r.Top);
      if (a > area) { area = a; mejor = h; }
      return true;
    }, IntPtr.Zero);
    return mejor;
  }

  public static string Titulo(IntPtr h) {
    if (h == IntPtr.Zero) return "";
    int largo = GetWindowTextLength(h);
    StringBuilder sb = new StringBuilder(largo + 1);
    GetWindowText(h, sb, sb.Capacity);
    return sb.ToString();
  }

  public static bool EnPrimerPlano(IntPtr h) { return h != IntPtr.Zero && GetForegroundWindow() == h; }

  public static bool Activar(IntPtr h) {
    if (h == IntPtr.Zero) return false;
    if (IsIconic(h)) ShowWindow(h, 9);
    if (GetForegroundWindow() == h) return true;
    uint pid;
    uint hiloPrimerPlano = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
    uint yo = GetCurrentThreadId();
    bool unido = hiloPrimerPlano != 0 && hiloPrimerPlano != yo && AttachThreadInput(yo, hiloPrimerPlano, true);
    BringWindowToTop(h);
    SetForegroundWindow(h);
    if (unido) AttachThreadInput(yo, hiloPrimerPlano, false);
    if (GetForegroundWindow() == h) return true;
    // Windows bloquea el robo de foco; una pulsación de Alt lo desbloquea (técnica documentada en AllowSetForegroundWindow)
    keybd_event(0x12, 0, 0, UIntPtr.Zero);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
    SetForegroundWindow(h);
    return GetForegroundWindow() == h;
  }

  static bool Extendida(byte k) {
    return (k >= 0x21 && k <= 0x2E) || k == 0x5B || k == 0x5C || (k >= 0xA6 && k <= 0xB7) || k == 0x6F || k == 0x90;
  }

  public static void Pulsar(byte[] teclas) {
    foreach (byte k in teclas) keybd_event(k, 0, Extendida(k) ? 1u : 0u, UIntPtr.Zero);
    System.Threading.Thread.Sleep(40);
    for (int i = teclas.Length - 1; i >= 0; i--) keybd_event(teclas[i], 0, (Extendida(teclas[i]) ? 1u : 0u) | 2u, UIntPtr.Zero);
  }
}
'@
}
`

const FUNCIONES = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
if ([System.Threading.Thread]::CurrentThread.GetApartmentState() -ne 'STA') { throw 'PowerShell no se inició en modo STA; no puedo usar el portapapeles.' }
${TIPO_VENTANAS}
$script:h = [IntPtr]::Zero
function Zp-Buscar { [ZenpasVentanas]::Buscar([string[]]$zpProcesos, $zpTitulo) }
function Zp-EsperarVentana([int]$ms) {
  $fin = (Get-Date).AddMilliseconds($ms)
  do {
    $v = Zp-Buscar
    if ($v -ne [IntPtr]::Zero) { return $v }
    Start-Sleep -Milliseconds 400
  } while ((Get-Date) -lt $fin)
  return [IntPtr]::Zero
}
function Zp-AsegurarFoco {
  if ([ZenpasVentanas]::EnPrimerPlano($script:h)) { return }
  $nueva = Zp-Buscar
  if ($nueva -ne [IntPtr]::Zero) { $script:h = $nueva }
  for ($i = 0; $i -lt 4; $i++) {
    if ([ZenpasVentanas]::Activar($script:h)) { Start-Sleep -Milliseconds 250; return }
    Start-Sleep -Milliseconds 350
  }
  throw ('La ventana de ' + $zpNombre + ' no está en primer plano; me detuve para no escribir en otra aplicación.')
}
function Zp-PonerEnPortapapeles($dato) {
  [System.Windows.Forms.Clipboard]::SetDataObject($dato, $true, 10, 100)
}
function Zp-GuardarPortapapeles {
  $c = @{ tipo = 'nada'; valor = $null }
  try {
    if ([System.Windows.Forms.Clipboard]::ContainsText()) { $c = @{ tipo = 'texto'; valor = [System.Windows.Forms.Clipboard]::GetText() } }
    elseif ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) { $c = @{ tipo = 'archivos'; valor = [System.Windows.Forms.Clipboard]::GetFileDropList() } }
    elseif ([System.Windows.Forms.Clipboard]::ContainsImage()) { $c = @{ tipo = 'imagen'; valor = [System.Windows.Forms.Clipboard]::GetImage() } }
  } catch { $c = @{ tipo = 'nada'; valor = $null } }
  return $c
}
function Zp-RestaurarPortapapeles($c) {
  try {
    switch ($c.tipo) {
      'texto' { Zp-PonerEnPortapapeles ([string]$c.valor) }
      'archivos' { $d = New-Object System.Windows.Forms.DataObject; $d.SetFileDropList($c.valor); Zp-PonerEnPortapapeles $d }
      'imagen' { $d = New-Object System.Windows.Forms.DataObject; $d.SetImage($c.valor); Zp-PonerEnPortapapeles $d }
      default { [System.Windows.Forms.Clipboard]::Clear() }
    }
  } catch { }
}
function Zp-Teclas([int[]]$vks) {
  Zp-AsegurarFoco
  [ZenpasVentanas]::Pulsar([byte[]]$vks)
  Start-Sleep -Milliseconds 120
}
function Zp-Pegar {
  Zp-AsegurarFoco
  [ZenpasVentanas]::Pulsar([byte[]](0x11, 0x56))
  Start-Sleep -Milliseconds 450
}
function Zp-PegarTexto([string]$t) {
  if ([string]::IsNullOrEmpty($t)) { return }
  Zp-PonerEnPortapapeles $t
  Zp-Pegar
}
function Zp-PegarImagen([string]$ruta) {
  $img = [System.Drawing.Image]::FromFile($ruta)
  try { $bmp = New-Object System.Drawing.Bitmap $img } finally { $img.Dispose() }
  $d = New-Object System.Windows.Forms.DataObject
  $d.SetImage($bmp)
  Zp-PonerEnPortapapeles $d
  Zp-Pegar
}
function Zp-PegarArchivo([string]$ruta) {
  $lista = New-Object System.Collections.Specialized.StringCollection
  [void]$lista.Add($ruta)
  $d = New-Object System.Windows.Forms.DataObject
  $d.SetFileDropList($lista)
  Zp-PonerEnPortapapeles $d
  Zp-Pegar
}
function Zp-Instalada {
  foreach ($p in $zpProtocolos) { if (Test-Path -LiteralPath ('Registry::HKEY_CLASSES_ROOT\\' + $p)) { return $true } }
  try { if (Get-AppxPackage -Name $zpPaquete -ErrorAction SilentlyContinue | Select-Object -First 1) { return $true } } catch { }
  return ((Zp-Buscar) -ne [IntPtr]::Zero)
}
function Zp-Fin($datos) { Write-Output ('ZENPAS:' + ($datos | ConvertTo-Json -Compress)) }
`

function vksPs(vks: number[]): string {
  if (!Array.isArray(vks) || !vks.length || vks.length > 6) throw new Error('Combinación de teclas no válida.')
  return vks
    .map((v) => {
      if (!Number.isInteger(v) || v < 1 || v > 254) throw new Error('Código de tecla no válido.')
      return String(v)
    })
    .join(',')
}

function msPs(ms: number, max = 60_000): string {
  return numeroPs(Math.max(0, Math.min(max, Math.round(ms))))
}

function lineaPaso(p: Paso): string {
  switch (p.tipo) {
    case 'pegarTexto':
      return `Zp-PegarTexto ${literalPs(p.texto)}`
    case 'pegarImagen':
      return `Zp-PegarImagen ${literalPs(p.ruta)}`
    case 'pegarArchivo':
      return `Zp-PegarArchivo ${literalPs(p.ruta)}`
    case 'teclas':
      return `Zp-Teclas @(${vksPs(p.vks)})`
    case 'esperar':
      return `Start-Sleep -Milliseconds ${msPs(p.ms)}`
    default:
      throw new Error('Paso de automatización desconocido.')
  }
}

const listaPs = (xs: string[]): string => `@(${xs.map((x) => literalPs(x)).join(', ')})`

/** Genera el script completo de un plan (función pura; probada en los tests). */
export function scriptAutomatizacion(plan: PlanAutomatizacion): string {
  const { app } = plan
  const usaPortapapeles = plan.pasos.some((p) => p.tipo.startsWith('pegar'))
  const pasos = plan.pasos.map(lineaPaso).join('\n  ')
  return `
$zpNombre = ${literalPs(app.nombre)}
$zpProcesos = ${listaPs(app.procesos)}
$zpTitulo = ${literalPs(app.titulo)}
$zpProtocolos = ${listaPs(app.protocolos)}
$zpPaquete = ${literalPs(app.paqueteAppx)}
$zpUri = ${literalPs(plan.uri ?? app.uriInicio)}
${FUNCIONES}
if (-not (Zp-Instalada)) { Zp-Fin @{ estado = 'no_instalada' }; return }
$zpEstabaAbierta = (Zp-Buscar) -ne [IntPtr]::Zero
$zpTituloAntes = [ZenpasVentanas]::Titulo((Zp-Buscar))
$zpCopia = $null
${usaPortapapeles ? '$zpCopia = Zp-GuardarPortapapeles' : ''}
try {
  Start-Process -FilePath $zpUri
  $script:h = Zp-EsperarVentana ${msPs(plan.limiteVentanaMs ?? 25_000, 90_000)}
  if ($script:h -eq [IntPtr]::Zero) { throw ('No apareció la ventana de ' + $zpNombre + ' a tiempo.') }
  if ($zpEstabaAbierta) { Start-Sleep -Milliseconds ${msPs(plan.esperaAbiertaMs ?? 1500)} } else { Start-Sleep -Milliseconds ${msPs(plan.esperaArranqueMs ?? 5000)} }
  $nueva = Zp-Buscar
  if ($nueva -ne [IntPtr]::Zero) { $script:h = $nueva }
  Zp-AsegurarFoco
  ${pasos}
  Start-Sleep -Milliseconds 300
  Zp-Fin @{ estado = 'ok'; tituloAntes = $zpTituloAntes; tituloDespues = [ZenpasVentanas]::Titulo($script:h); arrancada = (-not $zpEstabaAbierta) }
} finally {
  if ($zpCopia) { Start-Sleep -Milliseconds 400; Zp-RestaurarPortapapeles $zpCopia }
}
`
}

/** Extrae la línea ZENPAS:{...} de la salida del script */
export function parsearResultado(salida: string): ResultadoAutomatizacion {
  const linea = String(salida ?? '')
    .split(/\r?\n/)
    .reverse()
    .find((l) => l.trim().startsWith('ZENPAS:'))
  if (!linea) throw new Error('La automatización no devolvió ningún resultado.')
  let datos: Record<string, unknown>
  try {
    datos = JSON.parse(linea.trim().slice('ZENPAS:'.length)) as Record<string, unknown>
  } catch {
    throw new Error('Respuesta de la automatización no válida.')
  }
  const estado = datos['estado'] === 'no_instalada' ? 'no_instalada' : datos['estado'] === 'ok' ? 'ok' : null
  if (!estado) throw new Error('Respuesta de la automatización no válida.')
  const r: ResultadoAutomatizacion = { estado }
  if (typeof datos['tituloAntes'] === 'string') r.tituloAntes = datos['tituloAntes']
  if (typeof datos['tituloDespues'] === 'string') r.tituloDespues = datos['tituloDespues']
  if (typeof datos['arrancada'] === 'boolean') r.arrancada = datos['arrancada']
  return r
}

/** Tiempo máximo razonable para ejecutar un plan */
export function limitePlanMs(plan: PlanAutomatizacion): number {
  const esperas = plan.pasos.reduce((s, p) => s + (p.tipo === 'esperar' ? p.ms : p.tipo === 'teclas' ? 400 : 1500), 0)
  return Math.min(120_000, 20_000 + (plan.limiteVentanaMs ?? 25_000) + (plan.esperaArranqueMs ?? 5000) + esperas)
}

/* ───────────────────────── Ejecución serializada ───────────────────────── */

let cola: Promise<unknown> = Promise.resolve()

/**
 * Ejecuta un plan. Las automatizaciones se serializan: dos envíos simultáneos se pelearían por el
 * foco y el portapapeles.
 */
export function ejecutarPlan(ejecutor: Ejecutor, plan: PlanAutomatizacion, signal?: AbortSignal): Promise<ResultadoAutomatizacion> {
  const script = scriptAutomatizacion(plan)
  const tarea = cola.then(async () => {
    if (signal?.aborted) throw new Error('Cancelado.')
    const salida = await ejecutarPowerShell(ejecutor, script, { signal, timeoutMs: limitePlanMs(plan) })
    return parsearResultado(salida)
  })
  cola = tarea.catch(() => undefined)
  return tarea
}
