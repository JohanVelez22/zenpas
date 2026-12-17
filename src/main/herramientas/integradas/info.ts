/** Información del sistema, procesos, portapapeles y capturas de pantalla. */
import { mkdir, readFile, readdir, statfs, writeFile } from 'node:fs/promises'
import { cpus, freemem, hostname, networkInterfaces, totalmem, uptime } from 'node:os'
import { join, parse } from 'node:path'
import { ejecutarPowerShell, literalPs, numeroPs } from '../powershell'
import { fallo, ok, type DependenciasIntegradas, type Entorno, type Herramienta } from '../tipos'

const GB = 1024 ** 3

function duracion(segundos: number): string {
  const d = Math.floor(segundos / 86400)
  const h = Math.floor((segundos % 86400) / 3600)
  const m = Math.floor((segundos % 3600) / 60)
  const partes = []
  if (d) partes.push(`${d} día${d === 1 ? '' : 's'}`)
  if (h) partes.push(`${h} h`)
  partes.push(`${m} min`)
  return partes.join(' ')
}

async function usoCpu(ms = 400): Promise<number> {
  const muestra = (): { idle: number; total: number } =>
    cpus().reduce(
      (acc, c) => {
        const t = c.times
        acc.idle += t.idle
        acc.total += t.user + t.nice + t.sys + t.idle + t.irq
        return acc
      },
      { idle: 0, total: 0 }
    )
  const a = muestra()
  await new Promise((r) => setTimeout(r, ms))
  const b = muestra()
  const total = b.total - a.total
  return total > 0 ? Math.round((1 - (b.idle - a.idle) / total) * 100) : 0
}

async function bateria(entorno: Entorno, signal: AbortSignal): Promise<string | null> {
  try {
    if (entorno.plataforma === 'win32') {
      const s = await ejecutarPowerShell(
        entorno.ejecutor,
        `$b = Get-CimInstance -ClassName Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1
if ($b) { Write-Output ('{0}|{1}' -f $b.EstimatedChargeRemaining, $b.BatteryStatus) }`,
        { signal, timeoutMs: 10_000 }
      )
      if (!s) return null
      const [carga, estado] = s.split('|')
      // BatteryStatus 2 = conectado a la corriente; 6-9 cargando
      const cargando = ['2', '6', '7', '8', '9'].includes((estado ?? '').trim())
      return `${carga} %${cargando ? ' (enchufado)' : ' (con batería)'}`
    }
    if (entorno.plataforma === 'linux') {
      const dir = '/sys/class/power_supply'
      const bats = (await readdir(dir)).filter((d) => d.startsWith('BAT'))
      if (!bats.length) return null
      const cap = (await readFile(join(dir, bats[0]!, 'capacity'), 'utf8')).trim()
      const est = (await readFile(join(dir, bats[0]!, 'status'), 'utf8')).trim()
      return `${cap} % (${est === 'Charging' ? 'cargando' : est === 'Discharging' ? 'con batería' : est.toLowerCase()})`
    }
  } catch {
    /* sin batería o sin permisos */
  }
  return null
}

interface Proceso {
  nombre: string
  pid: number
  memoriaMB: number
}

async function listarProcesos(entorno: Entorno, signal: AbortSignal, n: number): Promise<Proceso[]> {
  if (entorno.plataforma === 'win32') {
    const s = await ejecutarPowerShell(
      entorno.ejecutor,
      `Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First ${numeroPs(n)} @{n='nombre';e={$_.ProcessName}}, @{n='pid';e={$_.Id}}, @{n='memoriaMB';e={[Math]::Round($_.WorkingSet64/1MB)}} | ConvertTo-Json -Compress`,
      { signal, timeoutMs: 15_000 }
    )
    const j = JSON.parse(s || '[]') as Proceso | Proceso[]
    return Array.isArray(j) ? j : [j]
  }
  const r = await entorno.ejecutor('ps', ['-eo', 'pid=,rss=,comm=', '--sort=-rss'], { signal, timeoutMs: 10_000 })
  return r.stdout
    .split('\n')
    .map((l) => l.trim().split(/\s+/))
    .filter((p) => p.length >= 3)
    .slice(0, n)
    .map(([pid, rss, ...nombre]) => ({ pid: Number(pid), memoriaMB: Math.round(Number(rss) / 1024), nombre: nombre.join(' ') }))
}

/** Procesos que nunca se deben cerrar (cerrarlos cuelga o reinicia Windows) */
const PROTEGIDOS = new Set(['system', 'idle', 'csrss', 'wininit', 'winlogon', 'lsass', 'services', 'smss', 'svchost', 'dwm', 'fontdrvhost', 'registry', 'memory compression', 'lsaiso', 'sihost', 'ctfmon', 'audiodg', 'init', 'systemd', 'msmpeng'])

export function herramientasInfo({ entorno }: DependenciasIntegradas): Herramienta[] {
  return [
    {
      name: 'info_sistema',
      description: 'Informa del estado del equipo: uso de CPU, memoria RAM, espacio en disco, batería, red (IP local) y tiempo encendido.',
      parameters: {
        type: 'object',
        properties: { apartado: { type: 'string', enum: ['todo', 'cpu', 'memoria', 'disco', 'bateria', 'red', 'tiempo_encendido'], default: 'todo' } }
      },
      risk: 'seguro',
      source: 'integrada',
      timeoutMs: 20_000,
      async run(args, { signal }) {
        const ap = String(args['apartado'] ?? 'todo')
        const quiere = (x: string): boolean => ap === 'todo' || ap === x
        const lineas: string[] = []
        const datos: Record<string, unknown> = {}
        if (quiere('cpu')) {
          const uso = await usoCpu()
          const c = cpus()
          datos['cpu'] = { modelo: c[0]?.model?.trim(), nucleos: c.length, uso }
          lineas.push(`CPU: ${c[0]?.model?.trim() ?? 'desconocida'} (${c.length} núcleos), uso ${uso} %`)
        }
        if (quiere('memoria')) {
          const total = totalmem()
          const libre = freemem()
          datos['memoria'] = { totalGB: +(total / GB).toFixed(1), usadaGB: +((total - libre) / GB).toFixed(1) }
          lineas.push(`RAM: ${((total - libre) / GB).toFixed(1)} de ${(total / GB).toFixed(1)} GB en uso (${Math.round(((total - libre) / total) * 100)} %)`)
        }
        if (quiere('disco')) {
          const raiz = entorno.plataforma === 'win32' ? parse(entorno.rutas.inicio).root || 'C:\\' : '/'
          try {
            const s = await statfs(raiz)
            const total = s.blocks * s.bsize
            const libre = s.bavail * s.bsize
            datos['disco'] = { unidad: raiz, totalGB: +(total / GB).toFixed(0), libreGB: +(libre / GB).toFixed(1) }
            lineas.push(`Disco ${raiz}: ${(libre / GB).toFixed(1)} GB libres de ${(total / GB).toFixed(0)} GB`)
          } catch {
            lineas.push('Disco: no disponible')
          }
        }
        if (quiere('bateria')) {
          const b = await bateria(entorno, signal)
          lineas.push(`Batería: ${b ?? 'no hay batería (equipo de sobremesa)'}`)
        }
        if (quiere('red')) {
          const ips: string[] = []
          for (const [nombre, ifs] of Object.entries(networkInterfaces()))
            for (const i of ifs ?? []) if (i.family === 'IPv4' && !i.internal) ips.push(`${i.address} (${nombre})`)
          datos['red'] = ips
          lineas.push(`Red: ${ips.length ? ips.join(', ') : 'sin conexión'} · equipo ${hostname()}`)
        }
        if (quiere('tiempo_encendido')) lineas.push(`Encendido desde hace ${duracion(uptime())}`)
        return ok(lineas.join('\n'), datos)
      }
    },
    {
      name: 'procesos',
      description: 'Lista los programas en ejecución que más memoria usan (nombre, PID y MB).',
      parameters: { type: 'object', properties: { cantidad: { type: 'integer', minimum: 1, maximum: 30, default: 10 } } },
      risk: 'seguro',
      source: 'integrada',
      timeoutMs: 20_000,
      async run(args, { signal }) {
        const lista = await listarProcesos(entorno, signal, Number(args['cantidad'] ?? 10))
        return ok(lista.map((p) => `${p.nombre} (PID ${p.pid}): ${p.memoriaMB} MB`).join('\n') || 'No hay procesos que mostrar.', lista)
      }
    },
    {
      name: 'cerrar_proceso',
      description: 'Cierra a la fuerza un programa por su nombre (p. ej. "chrome") o por su PID. Se pierden los cambios sin guardar. No permite cerrar procesos críticos de Windows.',
      parameters: {
        type: 'object',
        properties: {
          nombre: { type: 'string', description: 'Nombre del proceso sin .exe', maxLength: 100 },
          pid: { type: 'integer', minimum: 1 }
        }
      },
      risk: 'peligroso',
      source: 'integrada',
      timeoutMs: 20_000,
      resumen: (a) => (a['pid'] ? `Cerrar a la fuerza el proceso con PID ${a['pid']}` : `Cerrar a la fuerza todos los procesos «${String(a['nombre'])}»`),
      async run(args, { signal }) {
        const pid = args['pid'] !== undefined ? Number(args['pid']) : undefined
        const nombre = args['nombre'] ? String(args['nombre']).trim().replace(/\.exe$/i, '') : undefined
        if (!pid && !nombre) return fallo('Indica el nombre del programa o su PID.')
        if (pid === process.pid || pid === process.ppid) return fallo('No puedo cerrarme a mí mismo.')
        // Get-Process -Name admite comodines (* ? [ ]) y pkill usa expresiones regulares: «*» o «.*» cerrarían
        // TODOS los programas del usuario (y Zenpas). Solo se aceptan nombres literales.
        if (nombre !== undefined && !/^[\p{L}\p{N} ._()&+#@'-]{1,100}$/u.test(nombre))
          return fallo(`«${nombre}» no es un nombre de programa válido (sin comodines). Usa el nombre exacto, p. ej. "chrome", o su PID.`)
        if (nombre && (PROTEGIDOS.has(nombre.toLowerCase()) || /zenpas/i.test(nombre))) return fallo(`«${nombre}» es un proceso protegido y no lo cerraré.`)
        if (entorno.plataforma === 'win32') {
          const script = pid
            ? `$p = Get-Process -Id ${numeroPs(pid)} -ErrorAction Stop
if (@(${[...PROTEGIDOS].map(literalPs).join(',')}) -contains $p.ProcessName.ToLower()) { throw 'Proceso protegido.' }
Stop-Process -Id $p.Id -Force; Write-Output $p.ProcessName`
            : `$ps = @(Get-Process -Name ${literalPs(nombre)} -ErrorAction SilentlyContinue)
if ($ps.Count -eq 0) { throw 'No hay ningún proceso con ese nombre.' }
$ps | Stop-Process -Force; Write-Output $ps.Count`
          const s = await ejecutarPowerShell(entorno.ejecutor, script, { signal, timeoutMs: 20_000 })
          return ok(pid ? `Cerré ${s} (PID ${pid}).` : `Cerré ${s} proceso(s) «${nombre}».`)
        }
        const r = pid
          ? await entorno.ejecutor('kill', ['-TERM', String(pid)], { signal })
          : await entorno.ejecutor('pkill', ['-x', '--', nombre!.replace(/[.()+]/g, '\\$&')], { signal })
        return r.code === 0 ? ok('Proceso cerrado.') : fallo('No se encontró el proceso o no tengo permiso para cerrarlo.')
      }
    },
    {
      name: 'portapapeles_leer',
      description: 'Lee el texto que hay ahora mismo en el portapapeles.',
      parameters: { type: 'object', properties: {} },
      risk: 'moderado',
      source: 'integrada',
      resumen: () => 'Leer el contenido del portapapeles',
      async run() {
        const t = await entorno.electron.leerPortapapeles()
        if (!t) return ok('El portapapeles está vacío o no contiene texto.')
        return ok(t.length > 6000 ? t.slice(0, 6000) + '… (recortado)' : t)
      }
    },
    {
      name: 'portapapeles_escribir',
      description: 'Copia un texto al portapapeles para que el usuario pueda pegarlo.',
      parameters: { type: 'object', properties: { texto: { type: 'string', maxLength: 100_000 } }, required: ['texto'] },
      risk: 'seguro',
      source: 'integrada',
      async run(args) {
        await entorno.electron.escribirPortapapeles(String(args['texto']))
        return ok('Texto copiado al portapapeles.')
      }
    },
    {
      name: 'captura_pantalla',
      description: 'Hace una captura de la pantalla principal y la guarda como PNG en Imágenes\\Zenpas. Devuelve la ruta del archivo.',
      parameters: { type: 'object', properties: { abrir: { type: 'boolean', default: false, description: 'Abrir la imagen al terminar' } } },
      risk: 'moderado',
      source: 'integrada',
      timeoutMs: 20_000,
      resumen: () => 'Hacer una captura de pantalla',
      async run(args) {
        const png = await entorno.electron.capturarPantalla()
        if (!png.length) return fallo('No se pudo capturar la pantalla.')
        const carpeta = join(entorno.rutas.imagenes, 'Zenpas')
        await mkdir(carpeta, { recursive: true })
        const fecha = new Date(entorno.ahora())
        const p2 = (n: number): string => String(n).padStart(2, '0')
        const nombre = `Captura ${fecha.getFullYear()}-${p2(fecha.getMonth() + 1)}-${p2(fecha.getDate())} ${p2(fecha.getHours())}.${p2(fecha.getMinutes())}.${p2(fecha.getSeconds())}.png`
        const ruta = join(carpeta, nombre)
        await writeFile(ruta, png)
        if (args['abrir']) await entorno.electron.abrirRuta(ruta)
        return ok(`Captura guardada en ${ruta}`, { ruta })
      }
    }
  ]
}
