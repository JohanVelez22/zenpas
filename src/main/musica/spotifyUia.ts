/**
 * Pulsar «Reproducir» en los resultados de búsqueda de Spotify Desktop con UI Automation (la
 * accesibilidad de Windows), sin mover el ratón ni pulsar teclas.
 *
 * Spotify es una app Chromium: expone sus botones a los lectores de pantalla con nombres como
 * «Reproducir Despacito de Luis Fonsi» (o «Play Despacito by Luis Fonsi» en inglés). El script busca
 * esos botones en la ventana de Spotify, elige el que más palabras comparte con lo pedido (el primero,
 * que es el resultado principal, si empatan) y lo invoca. Spotify 1.3.13 (el de Johan) llama
 * «Reproducir» a secas al botón verde del resultado principal: si no hay botones con nombre se usa
 * el «Reproducir» más alto fuera de la barra inferior (la del reproductor reanudaría otra canción).
 *
 * Antes de buscar botones el script escribe la consulta en el cuadro de búsqueda con UI Automation
 * (ValuePattern.SetValue sobre el ComboBox «¿Qué quieres reproducir?»): en Spotify 1.3.13 las teclas
 * (Ctrl+L, pegar, Enter) ya no llegan al cuadro. Si Spotify está minimizado se muestra sin activarlo
 * (SW_SHOWNOACTIVATE): minimizado no dibuja los resultados nuevos.
 *
 * Se usa cuando no se conoce el id de la canción (con el id basta abrir `spotify:track:<id>`).
 */
import { literalPs } from '../herramientas/powershell'

const VACIAS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'en', 'y', 'the', 'a', 'of', 'by', 'cancion', 'tema', 'spotify', 'musica', 'algo', 'pon', 'ponme'])

/** palabras significativas de la búsqueda (sin tildes ni palabras vacías) */
export function palabrasClave(consulta: string): string[] {
  return [
    ...new Set(
      consulta
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .split(/[^a-z0-9ñ]+/)
        .filter((p) => p.length > 1 && !VACIAS.has(p))
    )
  ].slice(0, 12)
}

/**
 * Script de PowerShell que pulsa el botón de reproducir del mejor resultado. Escribe una línea:
 * `OK|<nombre del botón>`, `NO_BOTON|<n.º de botones vistos>` o `NO_VENTANA`.
 */
export function scriptReproducirResultado(consulta: string): string {
  const palabras = palabrasClave(consulta)
  const texto = consulta.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200)
  return `
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -Namespace ZpSpotify -Name Api -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindowAsync(System.IntPtr h, int n); [DllImport("user32.dll")] public static extern bool IsIconic(System.IntPtr h);'
$ErrorActionPreference = 'Stop'
$palabras = @(${palabras.map((p) => literalPs(p)).join(', ')})
$consulta = ${literalPs(texto)}
function Zp-Normal([string]$t) {
  $d = $t.ToLowerInvariant().Normalize([Text.NormalizationForm]::FormD)
  return ([regex]::Replace($d, '\\p{Mn}', ''))
}
$p = Get-Process Spotify -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $p) { 'NO_VENTANA'; exit 0 }
# minimizado, Spotify no dibuja los resultados: se muestra sin quitarle el foco a nadie (SW_SHOWNOACTIVATE)
if ([ZpSpotify.Api]::IsIconic($p.MainWindowHandle)) { [void][ZpSpotify.Api]::ShowWindowAsync($p.MainWindowHandle, 4); Start-Sleep -Milliseconds 600 }
$A = [System.Windows.Automation.AutomationElement]
$raiz = $A::FromHandle($p.MainWindowHandle)
# escribe la consulta en el cuadro de búsqueda (las teclas ya no llegan a él en Spotify 1.3.x)
$escrita = $false
$campoUsado = $null
$condValor = New-Object System.Windows.Automation.PropertyCondition($A::IsValuePatternAvailableProperty, $true)
for ($j = 0; $j -lt 8 -and -not $escrita; $j++) {
  if ($j -gt 0) { Start-Sleep -Milliseconds 500 }
  $campos = $raiz.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condValor)
  # el cuadro de búsqueda de Spotify es un ComboBox «¿Qué quieres reproducir?» / «What do you want to play?».
  # Ojo: Chromium expone antes un Edit de solo lectura «Address and search bar» que hay que saltarse
  $buenos = @()
  $otros = @()
  foreach ($c in $campos) {
    $t = $c.Current.ControlType
    if ($t -ne [System.Windows.Automation.ControlType]::ComboBox -and $t -ne [System.Windows.Automation.ControlType]::Edit) { continue }
    $n = Zp-Normal ([string]$c.Current.Name)
    if ($n -match 'address|direccion|url') { continue }
    try { if ($c.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.IsReadOnly) { continue } } catch { continue }
    if ($n -match 'que quieres|reproducir|what do you want|play') { $buenos += $c }
    elseif ($t -eq [System.Windows.Automation.ControlType]::ComboBox -or $n -match 'buscar|search') { $otros += $c }
  }
  foreach ($campo in @($buenos + $otros)) {
    try {
      $campo.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($consulta)
      $escrita = $true
      $campoUsado = $campo
      break
    } catch { }
  }
}
$cond = New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)
$cands = @()
$vistos = 0
# zona del reproductor (barra inferior): su «Reproducir» reanuda la última canción, no la buscada
$ventana = $raiz.Current.BoundingRectangle
$limiteBarra = $ventana.Bottom - 130
# los resultados tardan en cargar tras pegar la búsqueda, y la primera consulta despierta la
# accesibilidad de Chromium: se reintenta hasta ~11 s; a mitad se vuelve a escribir la búsqueda
# (caso real: 2 de 5 sin botones, la búsqueda del enlace spotify:search: pisaba la escrita)
for ($i = 0; $i -lt 16 -and $cands.Count -eq 0; $i++) {
  Start-Sleep -Milliseconds 700
  if ($i -eq 7 -and $campoUsado) { try { $campoUsado.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($consulta) } catch { } }
  $botones = $raiz.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
  $vistos = $botones.Count
  $orden = 0
  $conNombre = @()
  $simples = @()
  foreach ($b in $botones) {
    $n = ([string]$b.Current.Name).Trim()
    if ($n -notmatch '^(Reproducir|Play)\\b') { continue }
    $r = $b.Current.BoundingRectangle
    if ($b.Current.IsOffscreen -or $r.Width -le 0 -or $r.Top -ge $limiteBarra) { continue }
    if ($n -match '^(Reproducir|Play)\\s+\\S') {
      $nn = Zp-Normal $n
      $puntos = 0
      foreach ($w in $palabras) { if ($nn -match ('\\b' + [regex]::Escape($w) + '\\b')) { $puntos++ } }
      $coinciden = $puntos
      if ($puntos -gt 0) {
        $sinVerbo = $nn -replace '^(reproducir|play)\\s+', ''
        $sinArtista = $sinVerbo -replace '\\s+(de|by)\\s+.+$', ''
        # las filas de canción llevan el artista («Back In Black de AC/DC»); la tarjeta del álbum se llama
        # igual que la canción sin él y ponía otra («Hells Bells»): se prefiere la canción
        if ($sinVerbo -match '\\s(de|by)\\s') { $puntos += 2 }
        if ($sinArtista -eq (Zp-Normal $consulta) -or $sinVerbo -eq (Zp-Normal $consulta)) { $puntos += 1 }
        # tipo de resultado: la fila (DataItem) lleva un texto «Canción…» o «Álbum…»; caso real: «Back in
        # Black» pulsaba la tarjeta del álbum (sonaba «Hells Bells») y la fila «Canción» sí era la buena
        $fila = $null
        $nodo = $b
        for ($k = 0; $k -lt 6 -and $nodo; $k++) {
          $nodo = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($nodo)
          if ($nodo -and $nodo.Current.ControlType -eq [System.Windows.Automation.ControlType]::DataItem) { $fila = $nodo; break }
        }
        if ($fila) {
          $tipo = ''
          foreach ($h in $fila.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) {
            $hn = Zp-Normal ([string]$h.Current.Name)
            if ($hn -match '^(cancion|song)\\b') { $tipo = 'cancion'; break }
            if ($hn -match '^(album|playlist|lista|artista|artist|podcast|episodio|episode|perfil|profile)\\b') { $tipo = 'otro'; break }
          }
          if ($tipo -eq 'cancion') { $puntos += 3 } elseif ($tipo -eq 'otro') { $puntos -= 3 }
        }
        # versiones en vivo, remasterizadas o karaoke solo si se piden
        if ($sinVerbo -match '\\b(live|en vivo|karaoke|remaster|instrumental|cover)\\b' -and (Zp-Normal $consulta) -notmatch '\\b(live|en vivo|karaoke|remaster|instrumental|cover)\\b') { $puntos -= 2 }
      }
      if ($coinciden -gt 0 -or $palabras.Count -eq 0) { $conNombre += [pscustomobject]@{ B = $b; Nombre = $n; Puntos = $puntos; Orden = $orden; Y = $r.Top; Ancho = $r.Width } }
    } else {
      # Spotify 1.3.x llama «Reproducir» a secas al botón verde del resultado principal
      $simples += [pscustomobject]@{ B = $b; Nombre = $n; Puntos = 0; Orden = $orden; Y = $r.Top; Ancho = $r.Width }
    }
    $orden++
  }
  if ($conNombre.Count -gt 0) { $cands = $conNombre }
  elseif ($simples.Count -gt 0 -and $i -ge 2) {
    # el más arriba es el del resultado principal; entre los de la misma fila, el más ancho (verde)
    $cands = @($simples | Sort-Object @{ Expression = { [math]::Round($_.Y / 40) } }, @{ Expression = 'Ancho'; Descending = $true } | Select-Object -First 1)
  }
}
if ($cands.Count -eq 0) { 'NO_BOTON|' + $vistos + '|cuadro=' + $escrita; exit 0 }
$mejor = $cands | Sort-Object @{ Expression = 'Puntos'; Descending = $true }, @{ Expression = 'Orden'; Descending = $false } | Select-Object -First 1
$hecho = $false
try {
  $mejor.B.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
  $hecho = $true
} catch { }
if (-not $hecho) {
  try {
    $mejor.B.GetCurrentPattern([System.Windows.Automation.LegacyIAccessiblePattern]::Pattern).DoDefaultAction()
    $hecho = $true
  } catch { }
}
if ($hecho) { 'OK|' + $mejor.Nombre } else { 'NO_BOTON|' + $vistos }
`
}

export type ResultadoUia = { estado: 'ok'; boton: string } | { estado: 'no_boton' | 'no_ventana' | 'error'; detalle?: string }

export function leerResultadoUia(salida: string): ResultadoUia {
  const linea = salida.trim().split(/\r?\n/).pop() ?? ''
  if (linea.startsWith('OK|')) return { estado: 'ok', boton: linea.slice(3) }
  if (linea.startsWith('NO_BOTON')) return { estado: 'no_boton', detalle: linea.slice(9) }
  if (linea === 'NO_VENTANA') return { estado: 'no_ventana' }
  return { estado: 'error', detalle: linea.slice(0, 200) }
}

/**
 * Minimiza Spotify sin activarlo (la música sigue sonando y Zenpas queda a la vista).
 * SW_SHOWMINNOACTIVE = 7.
 */
export const SCRIPT_MINIMIZAR_SPOTIFY = `
Add-Type -Namespace ZpVentana -Name Api -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindowAsync(System.IntPtr h, int n);'
$p = Get-Process Spotify -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if ($p) { [void][ZpVentana.Api]::ShowWindowAsync($p.MainWindowHandle, 7); 'OK' } else { 'NO_VENTANA' }
`
