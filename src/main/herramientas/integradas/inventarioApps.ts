/**
 * Inventario de las aplicaciones instaladas en el equipo, para que Zenpas sepa qué puede abrir.
 *
 * Junta tres fuentes de Windows:
 *   1. Get-StartApps: todo lo del menú Inicio, incluidas las apps de la Tienda (se abren por su AppID).
 *   2. Accesos directos .lnk del menú Inicio (si Get-StartApps falla).
 *   3. Programas instalados del registro (Uninstall) con un .exe que existe: apps que no ponen acceso
 *      en el menú Inicio (p. ej. algunas instaladas por usuario).
 *
 * Se guarda en disco (apps-instaladas.json) para tenerlo desde el arranque y se refresca en segundo plano.
 */
import { join } from 'node:path'
import { normalizar } from '../../memoria/texto'
import { escribirJsonAtomico, leerJson } from '../../memoria/persistencia'
import { ejecutarPowerShell } from '../powershell'
import type { Entorno } from '../tipos'

export interface AppInstalada {
  /** nombre visible («Brave», «Spotify», «Visual Studio Code») */
  Name: string
  /** AppID del menú Inicio, ruta del .lnk o ruta del .exe */
  AppID: string
  tipo?: 'lnk' | 'exe'
}

export const SCRIPT_INVENTARIO = `
$ErrorActionPreference = 'SilentlyContinue'
$r = New-Object System.Collections.Generic.List[object]
try { foreach ($a in @(Get-StartApps)) { $r.Add([pscustomobject]@{ Name = $a.Name; AppID = $a.AppID }) } } catch { }
if ($r.Count -eq 0) {
  $dirs = @("$env:ProgramData\\Microsoft\\Windows\\Start Menu\\Programs", "$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs")
  foreach ($l in @(Get-ChildItem -Path $dirs -Recurse -Filter *.lnk)) { $r.Add([pscustomobject]@{ Name = $l.BaseName; AppID = $l.FullName; tipo = 'lnk' }) }
}
$claves = @('HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', 'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*')
foreach ($e in @(Get-ItemProperty -Path $claves)) {
  if (-not $e.DisplayName -or $e.SystemComponent -eq 1 -or $e.ParentKeyName) { continue }
  $exe = $null
  if ($e.DisplayIcon) { $exe = ([string]$e.DisplayIcon).Trim('"') -replace ',\\s*-?\\d+$', '' }
  if (-not $exe -or $exe -notmatch '\\.exe$' -or $exe -match 'unins|setup|install|update' -or -not (Test-Path -LiteralPath $exe)) { continue }
  $r.Add([pscustomobject]@{ Name = [string]$e.DisplayName; AppID = $exe; tipo = 'exe' })
}
$r | ConvertTo-Json -Compress
`

/**
 * Apps conocidas que conviene que el cerebro tenga presentes (si están instaladas), con el nombre con que
 * se suelen pedir. El orden es el del prompt.
 */
const CONOCIDAS: [string, RegExp][] = [
  ['Brave', /^brave( browser)?$/],
  ['Google Chrome', /^google chrome$/],
  ['Microsoft Edge', /^microsoft edge$/],
  ['Firefox', /^(mozilla )?firefox$/],
  ['Opera', /^opera( gx)?( browser)?$/],
  ['Spotify', /^spotify$/],
  ['WhatsApp', /^whatsapp$/],
  ['Telegram', /^telegram( desktop)?$/],
  ['Discord', /^discord$/],
  ['Zoom', /^zoom( workplace)?$/],
  ['Microsoft Teams', /^(microsoft )?teams/],
  ['Slack', /^slack$/],
  ['Word', /^word$/],
  ['Excel', /^excel$/],
  ['PowerPoint', /^powerpoint$/],
  ['Outlook', /^outlook/],
  ['OneNote', /^onenote$/],
  ['Notion', /^notion$/],
  ['Obsidian', /^obsidian$/],
  ['Visual Studio Code', /^visual studio code$/],
  ['Visual Studio', /^visual studio 20\d\d$/],
  ['Cursor', /^cursor$/],
  ['Claude', /^claude$/],
  ['ChatGPT', /^chatgpt$/],
  ['LM Studio', /^lm studio$/],
  ['Ollama', /^ollama$/],
  ['WolfCore Dev', /^wolfcore/],
  ['Git Bash', /^git bash$/],
  ['GitHub Desktop', /^github desktop$/],
  ['Docker Desktop', /^docker desktop$/],
  ['VMware', /^vmware workstation/],
  ['VirtualBox', /^(oracle )?virtualbox/],
  ['Android Studio', /^android studio$/],
  ['Unity Hub', /^unity hub$/],
  ['Blender', /^blender/],
  ['Photoshop', /photoshop/],
  ['Illustrator', /illustrator/],
  ['Premiere Pro', /premiere pro/],
  ['After Effects', /after effects/],
  ['Figma', /^figma$/],
  ['Canva', /^canva$/],
  ['CapCut', /^capcut$/],
  ['DaVinci Resolve', /^davinci resolve$/],
  ['OBS Studio', /^obs studio/],
  ['VLC', /^vlc media player$/],
  ['Steam', /^steam$/],
  ['Epic Games', /^epic games launcher$/],
  ['Xbox', /^xbox$/],
  ['Battle.net', /^battle\.net$/],
  ['Riot Client', /^riot client$/],
  ['NVIDIA App', /^nvidia (app|geforce experience)$/],
  ['WinRAR', /^winrar$/],
  ['7-Zip', /^7-zip file manager$/],
  ['AnyDesk', /^anydesk$/],
  ['Google Drive', /^google drive$/],
  ['OneDrive', /^onedrive$/],
  ['Dropbox', /^dropbox$/],
  ['Netflix', /^netflix$/],
  ['Prime Video', /^prime video/],
  ['Disney+', /^disney\+$/]
]

/** Apps conocidas presentes en la lista, con su nombre habitual (sin duplicados, en orden fijo). */
export function appsDestacadas(apps: readonly Pick<AppInstalada, 'Name'>[]): string[] {
  const nombres = apps.map((a) => a.Name.toLowerCase().trim())
  return CONOCIDAS.filter(([, re]) => nombres.some((n) => re.test(n))).map(([n]) => n)
}

/** Lista sin duplicados ni desinstaladores, con preferencia por el menú Inicio frente al registro. */
export function depurarApps(apps: readonly AppInstalada[]): AppInstalada[] {
  const vistos = new Map<string, AppInstalada>()
  for (const a of apps) {
    if (!a || typeof a.Name !== 'string' || typeof a.AppID !== 'string' || !a.Name.trim() || !a.AppID.trim()) continue
    const n = normalizar(a.Name)
    if (!n || /desinstal|uninstall|readme|leeme|release notes|notas de la version/.test(n)) continue
    const previa = vistos.get(n)
    // el menú Inicio (AppID o .lnk) abre mejor que un .exe del registro
    if (!previa || (previa.tipo === 'exe' && a.tipo !== 'exe')) vistos.set(n, { Name: a.Name.trim(), AppID: a.AppID.trim(), ...(a.tipo ? { tipo: a.tipo } : {}) })
  }
  return [...vistos.values()].sort((x, y) => x.Name.localeCompare(y.Name, 'es'))
}

export interface InventarioApps {
  /** lista actual (la refresca si tiene más de 10 min) */
  listar(signal?: AbortSignal): Promise<AppInstalada[]>
  /** lo último conocido, sin esperar (para el prompt) */
  conocidas(): AppInstalada[]
  /** apps conocidas instaladas, para el prompt del cerebro */
  destacadas(): string[]
  /** vuelve a leer el equipo */
  refrescar(signal?: AbortSignal): Promise<AppInstalada[]>
}

const VIGENCIA_MS = 10 * 60_000

export function crearInventarioApps(entorno: Entorno, dataDir?: string): InventarioApps {
  const archivo = dataDir ? join(dataDir, 'apps-instaladas.json') : null
  const guardado = archivo ? leerJson<{ apps?: unknown }>(archivo, {}) : {}
  let apps: AppInstalada[] = Array.isArray(guardado?.apps) ? depurarApps(guardado.apps as AppInstalada[]) : []
  let leidoEn = 0
  let enCurso: Promise<AppInstalada[]> | null = null

  const refrescar = (signal?: AbortSignal): Promise<AppInstalada[]> => {
    if (entorno.plataforma !== 'win32') return Promise.resolve(apps)
    enCurso ??= (async () => {
      try {
        const salida = await ejecutarPowerShell(entorno.ejecutor, SCRIPT_INVENTARIO, { timeoutMs: 30_000, signal })
        const j = JSON.parse(salida || '[]') as AppInstalada | AppInstalada[]
        const nuevas = depurarApps(Array.isArray(j) ? j : [j])
        if (nuevas.length) {
          apps = nuevas
          leidoEn = entorno.ahora()
          if (archivo) {
            try {
              escribirJsonAtomico(archivo, { apps })
            } catch {
              /* sin disco: se queda en memoria */
            }
          }
        }
        return apps
      } finally {
        enCurso = null
      }
    })()
    return enCurso
  }

  return {
    async listar(signal) {
      if (apps.length && entorno.ahora() - leidoEn < VIGENCIA_MS) return apps
      try {
        return await refrescar(signal)
      } catch (e) {
        // si falla la lectura se usa lo guardado de la vez anterior
        if (apps.length) return apps
        throw e
      }
    },
    conocidas: () => apps,
    destacadas: () => appsDestacadas(apps),
    refrescar
  }
}

let actual: InventarioApps | null = null
/** el inventario de esta sesión (para el prompt del cerebro) */
export function inventarioActual(): InventarioApps | null {
  return actual
}
export function establecerInventario(inv: InventarioApps | null): void {
  actual = inv
}
