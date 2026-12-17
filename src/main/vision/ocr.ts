/**
 * OCR nativo de Windows (Windows.Media.Ocr, WinRT) a través de Windows PowerShell 5.1.
 *
 * Las operaciones asíncronas de WinRT (IAsyncOperation<T>) se esperan convirtiéndolas en Task con
 * `System.WindowsRuntimeSystemExtensions.AsTask`, la técnica habitual desde PowerShell.
 *
 * Seguridad: la única entrada variable es la ruta del PNG, que se inserta con `literalPs()` (literal
 * entre comillas simples, sin expansión) y el script viaja con -EncodedCommand.
 */
import { ejecutarPowerShell, literalPs, type Ejecutor } from '../herramientas/powershell'

export interface ResultadoOcr {
  /** etiqueta del idioma usado, p. ej. es-ES */
  idioma: string
  lineas: string[]
}

export interface DependenciasOcr {
  ejecutor: Ejecutor
  plataforma: NodeJS.Platform
  signal?: AbortSignal
  /** idioma preferido (prefijo ISO: es, en…); por defecto es y después en */
  idioma?: string
  timeoutMs?: number
}

/** Genera el script de OCR. Exportado para poder verificar el escape en las pruebas. */
export function scriptOcr(rutaPng: string, idiomaPreferido = 'es'): string {
  const idioma = /^[a-z]{2,3}$/i.test(idiomaPreferido) ? idiomaPreferido.toLowerCase() : 'es'
  return `
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Storage.FileAccessMode, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrResult, Windows.Media.Ocr, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]

$asTaskGenerico = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
} | Select-Object -First 1
if (-not $asTaskGenerico) { throw 'No se pudo preparar el puente con WinRT.' }
function Esperar($operacion, [Type]$tipo) {
  $tarea = $asTaskGenerico.MakeGenericMethod($tipo).Invoke($null, @($operacion))
  if (-not $tarea.Wait(25000)) { throw 'El OCR de Windows tardó demasiado.' }
  $tarea.Result
}

$ruta = ${literalPs(rutaPng)}
$preferido = ${literalPs(idioma)}
if (-not [System.IO.File]::Exists($ruta)) { throw 'No se encontró la imagen para el OCR.' }

$motor = $null
$idiomas = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages
foreach ($prefijo in @($preferido, 'es', 'en')) {
  $elegido = $idiomas | Where-Object { $_.LanguageTag -like ($prefijo + '*') } | Select-Object -First 1
  if ($elegido) { $motor = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($elegido); if ($motor) { break } }
}
if (-not $motor) { $motor = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
if (-not $motor) { throw 'Windows no tiene ningún idioma de OCR instalado. Añádelo en Configuración > Hora e idioma > Idioma.' }

$flujo = $null
try {
  $archivo = Esperar ([Windows.Storage.StorageFile]::GetFileFromPathAsync($ruta)) ([Windows.Storage.StorageFile])
  $flujo = Esperar ($archivo.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $decodificador = Esperar ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($flujo)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $mapa = Esperar ($decodificador.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $resultado = Esperar ($motor.RecognizeAsync($mapa)) ([Windows.Media.Ocr.OcrResult])
  $lineas = @()
  foreach ($linea in $resultado.Lines) { $lineas += [string]$linea.Text }
  [pscustomobject]@{ idioma = [string]$motor.RecognizerLanguage.LanguageTag; lineas = $lineas } | ConvertTo-Json -Compress -Depth 3
} finally {
  if ($flujo) { $flujo.Dispose() }
}
`
}

/** Interpreta la salida JSON del script (tolera que PowerShell convierta un array de 1 en cadena). */
export function interpretarSalidaOcr(salida: string): ResultadoOcr {
  const inicio = salida.indexOf('{')
  if (inicio === -1) throw new Error('El OCR de Windows no devolvió ningún resultado.')
  let j: { idioma?: unknown; lineas?: unknown }
  try {
    j = JSON.parse(salida.slice(inicio)) as typeof j
  } catch {
    throw new Error('No se pudo interpretar el resultado del OCR de Windows.')
  }
  const crudo = Array.isArray(j.lineas) ? j.lineas : typeof j.lineas === 'string' ? [j.lineas] : []
  const lineas = crudo.map((l) => String(l ?? '').trim()).filter(Boolean)
  return { idioma: typeof j.idioma === 'string' ? j.idioma : '', lineas }
}

/** Aplica el OCR de Windows a una imagen PNG/JPG en disco. */
export async function ocrImagen(rutaPng: string, deps: DependenciasOcr): Promise<ResultadoOcr> {
  if (deps.plataforma !== 'win32') throw new Error('El OCR solo está disponible en Windows.')
  const salida = await ejecutarPowerShell(deps.ejecutor, scriptOcr(rutaPng, deps.idioma), {
    timeoutMs: deps.timeoutMs ?? 40_000,
    signal: deps.signal
  })
  return interpretarSalidaOcr(salida)
}
