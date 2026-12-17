/** Descripción breve del equipo para la cabecera del informe (sin datos personales). */
import { arch, cpus, freemem, release, totalmem, type } from 'node:os'

/** «10.0.22631» → «Windows 11 (compilación 22631)». Windows 11 conserva el 10.0 y empieza en la 22000. */
export function nombreWindows(version: string): string {
  const [mayor, , compilacion] = version.split('.')
  const build = Number(compilacion)
  if (mayor === '10' && Number.isFinite(build)) return `${build >= 22000 ? 'Windows 11' : 'Windows 10'} (compilación ${build})`
  if (mayor === '6') return `Windows ${version.startsWith('6.3') ? '8.1' : version.startsWith('6.2') ? '8' : '7'} (${version})`
  return `Windows ${version}`
}

const gb = (b: number): string => (b / 1024 ** 3).toFixed(1)

export function describirSistema(): string[] {
  const so = process.platform === 'win32' ? nombreWindows(release()) : `${type()} ${release()}`
  const listaCpu = cpus()
  const modelo = (listaCpu[0]?.model ?? 'desconocida').replace(/\s+/g, ' ').trim()
  const versiones = process.versions as NodeJS.ProcessVersions & { electron?: string; chrome?: string }
  const motor = [versiones.electron ? `Electron ${versiones.electron}` : null, `Node ${versiones.node}`].filter(Boolean).join(' · ')
  return [`Sistema: ${so} · ${arch()}`, `CPU: ${modelo} (${listaCpu.length} núcleos)`, `RAM: ${gb(totalmem())} GB (${gb(freemem())} GB libres)`, `Motor: ${motor}`]
}
