/**
 * Escribir lo que dicta el usuario en el Bloc de notas o en Word («escribe en el bloc de notas…»,
 * «abre Word y escribe una carta…»).
 *
 * - Word: por automatización COM (Word.Application): documento nuevo o el abierto, sin depender del foco.
 * - Bloc de notas: se abre una ventana (o pestaña en Windows 11), se trae al frente y se pega el texto
 *   desde el portapapeles (rápido y con tildes y saltos de línea), que luego se restaura.
 *
 * Antes solo existía escribir_texto, que teclea en la ventana activa: como la ventana activa era Zenpas,
 * el texto acababa en el propio Zenpas.
 */
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { ejecutarPowerShell, literalPs } from '../powershell'
import { fallo, ok, SOLO_WINDOWS, type DependenciasIntegradas, type Herramienta } from '../tipos'
import { normalizar } from '../../memoria/texto'
import { TIPO_TECLAS } from './multimedia'
import { carpetaBase, rutaPermitida } from './archivos'
import { nombreArchivoSeguro } from './personal'
import { corregirFechas } from './fechasTexto'
import type { Entorno } from '../tipos'

export type DestinoEscritura = 'bloc' | 'word'

export function destinoEscritura(app: string): DestinoEscritura | null {
  const n = normalizar(app)
  if (/^(?:el |un )?(?:bloc(?: de notas)?|notepad|blog de notas|notas)$/.test(n)) return 'bloc'
  if (/^(?:microsoft )?word$|^(?:un )?documento(?: de word)?$/.test(n)) return 'word'
  return null
}

/** formato de Word.SaveAs2: 17 = PDF, 16 = .docx */
function guardarWordPs(ruta: string): string {
  const formato = /\.pdf$/i.test(ruta) ? 17 : 16
  return `try { $d.SaveAs2(${literalPs(ruta)}, ${formato}) } catch { "NO_GUARDADO|$($_.Exception.Message)"; exit 0 }\n`
}

/** Guarda el documento activo de Word (lo que se acaba de dictar) en `ruta`. */
export function scriptGuardarWord(ruta: string): string {
  return `
$ErrorActionPreference = 'Stop'
try { $w = [Runtime.InteropServices.Marshal]::GetActiveObject('Word.Application') } catch { 'NO_WORD'; exit 0 }
if ($w.Documents.Count -eq 0) { 'NO_DOC'; exit 0 }
$d = $w.ActiveDocument
${guardarWordPs(ruta)}'OK'
`
}

/** Word por COM: documento nuevo (o el activo), escribe cada línea como párrafo y lo trae al frente. */
export function scriptWord(texto: string, nuevo: boolean, guardarEn?: string): string {
  return `
$ErrorActionPreference = 'Stop'
$texto = ${literalPs(texto)}
try { $w = [Runtime.InteropServices.Marshal]::GetActiveObject('Word.Application') } catch { $w = $null }
if (-not $w) {
  try { $w = New-Object -ComObject Word.Application } catch { 'NO_WORD'; exit 0 }
}
$w.Visible = $true
if (${nuevo ? '$true' : '$false'} -or $w.Documents.Count -eq 0) { $d = $w.Documents.Add() } else { $d = $w.ActiveDocument }
$s = $w.Selection
[void]$s.EndKey(6)
$lineas = $texto -split "\\r?\\n"
for ($i = 0; $i -lt $lineas.Count; $i++) {
  if ($lineas[$i]) { $s.TypeText($lineas[$i]) }
  if ($i -lt $lineas.Count - 1) { $s.TypeParagraph() }
}
${guardarEn ? guardarWordPs(guardarEn) : ''}try { $w.Activate() } catch { }
try { (New-Object -ComObject WScript.Shell).AppActivate($d.Windows.Item(1).Caption) | Out-Null } catch { }
'OK'
`
}

const API_BLOC = `Add-Type -Namespace ZpBloc -Name Api -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr h); [DllImport("user32.dll")] public static extern bool ShowWindowAsync(System.IntPtr h, int n); [DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, System.IntPtr p); [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId(); [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool f); [DllImport("user32.dll")] public static extern bool BringWindowToTop(System.IntPtr h); [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte sc, uint f, System.UIntPtr e);'`

/** trae al frente la ventana $h (con los trucos de foco de Windows) o termina con NO_FOCO */
const FOCO_BLOC = `[void][ZpBloc.Api]::ShowWindowAsync($h, 9)
# Windows solo deja cambiar el foco a quien tiene la última entrada: se pulsa y suelta Alt y se enlaza
# la cola de entrada con la de la ventana que tiene el foco (caso real: «no me dejó traerlo al frente»)
for ($i = 0; $i -lt 10; $i++) {
  [ZpBloc.Api]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
  [ZpBloc.Api]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
  $fg = [ZpBloc.Api]::GetForegroundWindow()
  $hiloFg = [ZpBloc.Api]::GetWindowThreadProcessId($fg, [IntPtr]::Zero)
  $hiloYo = [ZpBloc.Api]::GetCurrentThreadId()
  $enlazado = $false
  if ($hiloFg -and $hiloFg -ne $hiloYo) { $enlazado = [ZpBloc.Api]::AttachThreadInput($hiloYo, $hiloFg, $true) }
  [void][ZpBloc.Api]::BringWindowToTop($h)
  [void][ZpBloc.Api]::SetForegroundWindow($h)
  if ($enlazado) { [void][ZpBloc.Api]::AttachThreadInput($hiloYo, $hiloFg, $false) }
  try { (New-Object -ComObject WScript.Shell).AppActivate($v.Id) | Out-Null } catch { }
  Start-Sleep -Milliseconds 200
  if ([ZpBloc.Api]::GetForegroundWindow() -eq $h) { break }
}
if ([ZpBloc.Api]::GetForegroundWindow() -ne $h) { 'NO_FOCO'; exit 0 }
`

/** Bloc de notas: abre, trae al frente y pega con Ctrl+V; el portapapeles se restaura después. */
export function scriptBloc(texto: string): string {
  return `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
${TIPO_TECLAS}
${API_BLOC}
$texto = ${literalPs(texto)}
$antes = @(Get-Process notepad -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
$inicio = Get-Date
Start-Process notepad.exe
$v = $null
for ($i = 0; $i -lt 40 -and -not $v; $i++) {
  Start-Sleep -Milliseconds 250
  # Windows 11 abre una pestaña nueva en la ventana que ya hubiera: vale cualquiera con ventana
  $cands = @(Get-Process notepad -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 })
  $v = $cands | Where-Object { $antes -notcontains $_.Id } | Select-Object -First 1
  if (-not $v -and $i -ge 6) { $v = $cands | Sort-Object StartTime -Descending | Select-Object -First 1 }
}
if (-not $v) { 'NO_VENTANA'; exit 0 }
$h = $v.MainWindowHandle
${FOCO_BLOC}Start-Sleep -Milliseconds 350
# si el Bloc de notas ya estaba abierto, Windows 11 puede dejar el foco en una pestaña con texto:
# Ctrl+N abre una pestaña (o ventana) nueva y vacía para no escribir encima de lo del usuario
if ($antes.Count -gt 0) {
  [ZenpasTeclas]::Pulsar([byte[]](0x11, 0x4E))
  Start-Sleep -Milliseconds 700
}
$previo = $null
try { $previo = [System.Windows.Forms.Clipboard]::GetText() } catch { }
[System.Windows.Forms.Clipboard]::SetText(($texto -replace "\\r?\\n", "\`r\`n"))
[ZenpasTeclas]::Pulsar([byte[]](0x11, 0x56))
Start-Sleep -Milliseconds 500
if ($previo) { try { [System.Windows.Forms.Clipboard]::SetText($previo) } catch { } } else { try { [System.Windows.Forms.Clipboard]::Clear() } catch { } }
"OK|$([int64]$h)"
`
}

/**
 * Guarda la pestaña del Bloc de notas en la que escribió Zenpas: Ctrl+S y, en el cuadro «Guardar como»,
 * escribe la ruta en el campo «Nombre» (UI Automation, AutomationId 1001) y pulsa «Guardar» (Id 1).
 * Solo si la pestaña activa sigue sin título: nunca guarda encima de un archivo del usuario.
 */
export function scriptGuardarBloc(hwnd: number, ruta: string): string {
  return `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
${TIPO_TECLAS}
${API_BLOC}
$ruta = ${literalPs(ruta)}
$h = [IntPtr]${Math.trunc(hwnd)}
$v = Get-Process notepad -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -eq $h } | Select-Object -First 1
if (-not $v) { $v = Get-Process notepad -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Sort-Object StartTime -Descending | Select-Object -First 1; if ($v) { $h = $v.MainWindowHandle } }
if (-not $v) { 'NO_VENTANA'; exit 0 }
$titulo = $v.MainWindowTitle
if ($titulo -notmatch 'Sin t.tulo|Untitled') { "NO_SIN_TITULO|$titulo"; exit 0 }
${FOCO_BLOC}Start-Sleep -Milliseconds 300
[ZenpasTeclas]::Pulsar([byte[]](0x11, 0x53))
$A = [System.Windows.Automation.AutomationElement]
$T = [System.Windows.Automation.TreeScope]
$campo = $null; $dlg = $null
for ($i = 0; $i -lt 30 -and -not $campo; $i++) {
  Start-Sleep -Milliseconds 250
  $ventanas = $A::RootElement.FindAll($T::Children, (New-Object System.Windows.Automation.PropertyCondition($A::ProcessIdProperty, $v.Id)))
  foreach ($vent in $ventanas) {
    $c = $vent.FindFirst($T::Descendants, (New-Object System.Windows.Automation.PropertyCondition($A::AutomationIdProperty, '1001')))
    if ($c) { $campo = $c; $dlg = $vent; break }
  }
}
if (-not $campo) { 'NO_DIALOGO'; exit 0 }
$campo.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($ruta)
Start-Sleep -Milliseconds 300
$boton = $dlg.FindFirst($T::Descendants, (New-Object System.Windows.Automation.AndCondition(
  (New-Object System.Windows.Automation.PropertyCondition($A::AutomationIdProperty, '1')),
  (New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)))))
if ($boton) { $boton.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() } else { [ZenpasTeclas]::Pulsar([byte[]](0x0D)) }
for ($i = 0; $i -lt 20; $i++) { Start-Sleep -Milliseconds 250; if (Test-Path -LiteralPath $ruta) { 'OK'; exit 0 } }
'NO_GUARDADO'
`
}

/** Abre un archivo ya guardado en el Bloc de notas (escribir y guardar de una vez). */
export function scriptAbrirEnBloc(ruta: string): string {
  return `
$ErrorActionPreference = 'Stop'
Start-Process notepad.exe -ArgumentList ('"' + ${literalPs(ruta)} + '"')
'OK'
`
}

/** la última pestaña del Bloc de notas en la que escribió Zenpas (para «guárdalo») */
let ultimoBloc: { hwnd: number; texto: string } | null = null
export function olvidarUltimoBloc(): void {
  ultimoBloc = null
}

/**
 * Ruta donde guardar lo dictado: carpeta del usuario (Documentos por defecto), nombre seguro y la
 * extensión que toque; nunca sobrescribe (si ya existe, «compras (2).txt»).
 */
export async function rutaGuardado(
  entorno: Entorno,
  nombre: string,
  carpeta: string | undefined,
  destino: DestinoEscritura
): Promise<string | { error: string }> {
  const base = carpetaBase(entorno, carpeta?.trim() ? carpeta : 'documentos')
  if (!base) return { error: `No sé qué carpeta es «${String(carpeta)}». Usa documentos, escritorio o descargas.` }
  let ext = extname(nombre.trim()).replace(/^\./, '').toLowerCase()
  const validas = destino === 'word' ? ['docx', 'pdf'] : ['txt', 'md', 'csv', 'log']
  if (!validas.includes(ext)) ext = destino === 'word' ? 'docx' : 'txt'
  const sinExt = nombreArchivoSeguro(nombre.trim().replace(/\.(?:docx?|pdf|txt|md|csv|log)$/i, ''), 100)
  await mkdir(base, { recursive: true })
  let ruta = join(base, `${sinExt}.${ext}`)
  for (let i = 2; existsSync(ruta) && i < 1000; i++) ruta = join(base, `${sinExt} (${i}).${ext}`)
  if (!rutaPermitida(entorno, ruta)) return { error: 'Esa carpeta no está permitida.' }
  return ruta
}

const PROP_NOMBRE = {
  type: 'string',
  maxLength: 120,
  description: 'Nombre del archivo si el usuario pide guardarlo («guárdalo como compras»), p. ej. "compras"'
} as const
const PROP_CARPETA = {
  type: 'string',
  maxLength: 300,
  description: 'Dónde guardarlo si lo dice: documentos (por defecto), escritorio, descargas, "escritorio/Carpeta"…'
} as const

export function herramientasEscritura({ entorno }: DependenciasIntegradas): Herramienta[] {
  const ps = (script: string, signal: AbortSignal): Promise<string> =>
    ejecutarPowerShell(entorno.ejecutor, script, { signal, timeoutMs: 55_000 }).then((r) => r.trim().split(/\r?\n/).pop() ?? '')
  const mostrar = (ruta: string): void => entorno.electron.mostrarTrabajo?.(ruta, 'abrir')

  /** plan B del Bloc de notas: guardar el texto que escribió Zenpas directamente en el archivo */
  const guardarTextoDirecto = async (ruta: string, texto: string): Promise<void> => {
    await writeFile(ruta, texto.replace(/\r?\n/g, '\r\n'), { encoding: 'utf8', flag: 'wx' })
  }

  return [
    {
      name: 'escribir_en_aplicacion',
      description:
        'Escribe un texto en el Bloc de notas o en Word: abre la aplicación (un documento nuevo por defecto) y escribe en ella. ' +
        'Úsala cuando el usuario diga «escribe en el bloc de notas…», «abre Word y escribe…», «anota en un bloc…» o dicte un texto. ' +
        'Si dicta un texto («escribe: reunión el lunes»), escríbelo TAL CUAL, sin añadir ni ampliar nada; solo si pide que lo redactes ' +
        '(«una carta», «una lista de…»), redáctalo tú, corto. ' +
        'Si además pide guardarlo («…y guárdalo como compras»), pon el nombre en guardar_como (y la carpeta si la dice). ' +
        'Para guardar un archivo sin abrir nada usa crear_archivo.',
      parameters: {
        type: 'object',
        properties: {
          aplicacion: { type: 'string', enum: ['bloc de notas', 'word'], description: 'Dónde escribir' },
          texto: { type: 'string', minLength: 1, maxLength: 20_000, description: 'Lo que hay que escribir, con saltos de línea si hace falta' },
          nuevo: { type: 'boolean', default: true, description: 'Word: documento nuevo (true) o seguir en el abierto (false)' },
          guardar_como: PROP_NOMBRE,
          carpeta: PROP_CARPETA
        },
        required: ['aplicacion', 'texto']
      },
      risk: 'moderado',
      source: 'integrada',
      timeoutMs: 60_000,
      resumen: (a) => {
        const t = String(a['texto'] ?? '')
        const guardar = a['guardar_como'] ? ` y guardarlo como «${String(a['guardar_como'])}»` : ''
        return `Escribir en ${String(a['aplicacion']) === 'word' ? 'Word' : 'el Bloc de notas'}: «${t.slice(0, 80)}${t.length > 80 ? '…' : ''}»${guardar}`
      },
      async run(args, { signal }) {
        if (entorno.plataforma !== 'win32') return fallo(SOLO_WINDOWS)
        const destino = destinoEscritura(String(args['aplicacion'] ?? ''))
        if (!destino) return fallo('Solo sé escribir en el Bloc de notas o en Word.')
        // «lunes 16» cuando el lunes es el 14: manda el día de la semana
        const texto = corregirFechas(String(args['texto'] ?? '').replace(/\r\n/g, '\n'), new Date(entorno.ahora()))
        if (!texto.trim()) return fallo('No hay nada que escribir.')
        const nombre = destino === 'word' ? 'Word' : 'el Bloc de notas'
        const guardarComo = String(args['guardar_como'] ?? '').trim()
        let ruta: string | null = null
        if (guardarComo) {
          const r = await rutaGuardado(entorno, guardarComo, args['carpeta'] as string | undefined, destino)
          if (typeof r !== 'string') return fallo(r.error)
          ruta = r
        }
        // Bloc de notas y guardar: se escribe el archivo y se abre (sin depender del foco ni del cuadro «Guardar»)
        if (destino === 'bloc' && ruta) {
          await guardarTextoDirecto(ruta, texto)
          const salida = await ps(scriptAbrirEnBloc(ruta), signal).catch(() => '')
          mostrar(ruta)
          ultimoBloc = null
          return ok(
            `Escribí el texto y lo guardé en ${ruta}${salida === 'OK' ? '; está abierto en el Bloc de notas' : ''}.`,
            { ruta }
          )
        }
        const script = destino === 'word' ? scriptWord(texto, args['nuevo'] !== false, ruta ?? undefined) : scriptBloc(texto)
        const salida = await ps(script, signal)
        if (salida.startsWith('OK')) {
          if (destino === 'bloc') {
            const hwnd = Number(salida.split('|')[1])
            ultimoBloc = Number.isFinite(hwnd) && hwnd > 0 ? { hwnd, texto } : null
          }
          if (ruta) {
            mostrar(ruta)
            return ok(`Escribí el texto en Word y lo guardé en ${ruta}.`, { ruta })
          }
          return ok(`Escribí el texto en ${nombre} (${texto.length} caracteres).`)
        }
        if (salida.startsWith('NO_GUARDADO')) return fallo(`Escribí el texto en Word pero no pude guardarlo: ${salida.split('|')[1] ?? ''}`.trim())
        if (salida === 'NO_WORD') return fallo('Word no está instalado en este equipo. Puedo escribirlo en el Bloc de notas.')
        if (salida === 'NO_VENTANA') return fallo('No se abrió la ventana del Bloc de notas.')
        if (salida === 'NO_FOCO') return fallo('Abrí el Bloc de notas pero Windows no me dejó traerlo al frente; no escribí nada.')
        return fallo(`No pude escribir en ${nombre}.${salida ? ` Detalle: ${salida.slice(0, 200)}` : ''}`)
      }
    },
    {
      name: 'guardar_en_aplicacion',
      description:
        'Guarda en un archivo lo que acabas de escribir en el Bloc de notas o en Word con escribir_en_aplicacion ' +
        '(«guárdalo», «guárdalo como compras en el escritorio»). Si no dice nombre, invéntalo corto a partir del contenido. ' +
        'Por defecto en Documentos. Devuelve la ruta.',
      parameters: {
        type: 'object',
        properties: {
          aplicacion: { type: 'string', enum: ['bloc de notas', 'word'], description: 'Dónde está lo escrito' },
          nombre: { ...PROP_NOMBRE, minLength: 1 },
          carpeta: PROP_CARPETA
        },
        required: ['aplicacion', 'nombre']
      },
      risk: 'moderado',
      source: 'integrada',
      timeoutMs: 45_000,
      resumen: (a) =>
        `Guardar lo de ${String(a['aplicacion']) === 'word' ? 'Word' : 'el Bloc de notas'} como «${String(a['nombre'] ?? '')}»${a['carpeta'] ? ` en ${String(a['carpeta'])}` : ''}`,
      async run(args, { signal }) {
        if (entorno.plataforma !== 'win32') return fallo(SOLO_WINDOWS)
        const destino = destinoEscritura(String(args['aplicacion'] ?? ''))
        if (!destino) return fallo('Solo sé guardar lo del Bloc de notas o de Word.')
        const r = await rutaGuardado(entorno, String(args['nombre'] ?? 'nota'), args['carpeta'] as string | undefined, destino)
        if (typeof r !== 'string') return fallo(r.error)
        const ruta = r
        if (destino === 'word') {
          const salida = await ps(scriptGuardarWord(ruta), signal)
          if (salida === 'OK') {
            mostrar(ruta)
            return ok(`Guardé el documento de Word en ${ruta}.`, { ruta })
          }
          if (salida === 'NO_WORD' || salida === 'NO_DOC') return fallo('No hay ningún documento de Word abierto que guardar.')
          return fallo(`No pude guardar el documento de Word.${salida.includes('|') ? ` Detalle: ${salida.split('|')[1]}` : ''}`)
        }
        const previo = ultimoBloc
        if (!previo) {
          return fallo(
            'No tengo ningún Bloc de notas en el que haya escrito yo ahora. Dime el texto y lo guardo en un archivo (crear_archivo), ' +
              'o guárdalo tú con Ctrl+G.'
          )
        }
        const salida = await ps(scriptGuardarBloc(previo.hwnd, ruta), signal).catch(() => '')
        if (salida === 'OK') {
          ultimoBloc = null
          mostrar(ruta)
          return ok(`Guardé el Bloc de notas en ${ruta}.`, { ruta })
        }
        // plan B: el cuadro «Guardar» no respondió (o la pestaña ya no es la mía): guardo el texto que escribí
        await guardarTextoDirecto(ruta, previo.texto)
        ultimoBloc = null
        mostrar(ruta)
        return ok(`Guardé lo que escribí en el Bloc de notas en ${ruta} (la pestaña abierta sigue sin guardar; puedes cerrarla).`, {
          ruta
        })
      }
    }
  ]
}
