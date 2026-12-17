/**
 * Memoria de la tarjeta gráfica dedicada leída de Windows, para cuando el motor local no la da
 * (caso real: RTX 4050 Laptop de 6 GB y la pantalla de Visión decía «sin tarjeta gráfica dedicada»).
 * El registro guarda el tamaño exacto en 64 bits (HardwareInformation.qwMemorySize); Win32_VideoController
 * se queda en 4 GB como máximo, así que solo se usa si no hay nada mejor.
 */
import { ejecutarPowerShell, type Ejecutor } from '../herramientas/powershell'

export const SCRIPT_VRAM = `
$clave = 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}'
$max = 0
Get-ChildItem $clave -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -match '^\\d{4}$' } | ForEach-Object {
  $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
  $v = $p.'HardwareInformation.qwMemorySize'
  if (-not $v) { $v = $p.'HardwareInformation.MemorySize' }
  if ($v -is [byte[]]) { $v = [BitConverter]::ToUInt32($v, 0) }
  if ($v -and [double]$v -gt $max) { $max = [double]$v }
}
if ($max -le 0) { $max = (Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Measure-Object -Property AdapterRAM -Maximum).Maximum }
"VRAM=$max"
`

/** GB de la gráfica con más memoria (las integradas reservan ≤ 2 GB y no cuentan), o undefined. */
export function parsearVram(salida: string): number | undefined {
  const m = /VRAM=([\d.,E+]+)/i.exec(salida)
  if (!m) return undefined
  const bytes = Number(m[1]!.replace(',', '.'))
  if (!Number.isFinite(bytes) || bytes <= 0) return undefined
  const gb = bytes / 1024 ** 3
  return gb >= 2.5 ? gb : undefined
}

export async function vramWindows(ejecutor: Ejecutor): Promise<number | undefined> {
  if (process.platform !== 'win32') return undefined
  try {
    return parsearVram(await ejecutarPowerShell(ejecutor, SCRIPT_VRAM, { timeoutMs: 10_000 }))
  } catch {
    return undefined
  }
}
