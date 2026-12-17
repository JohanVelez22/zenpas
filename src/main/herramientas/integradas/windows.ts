/** Energía, bloqueo, no molestar, Configuración de Windows y PowerShell libre. */
import type { JsonSchema } from '@shared/types'
import { ejecutarPowerShell, numeroPs } from '../powershell'
import { fallo, ok, SOLO_WINDOWS, type DependenciasIntegradas, type Herramienta } from '../tipos'

const SECCIONES: Record<string, string> = {
  inicio: 'ms-settings:',
  pantalla: 'ms-settings:display',
  sonido: 'ms-settings:sound',
  bluetooth: 'ms-settings:bluetooth',
  wifi: 'ms-settings:network-wifi',
  red: 'ms-settings:network',
  actualizaciones: 'ms-settings:windowsupdate',
  aplicaciones: 'ms-settings:appsfeatures',
  aplicaciones_predeterminadas: 'ms-settings:defaultapps',
  privacidad: 'ms-settings:privacy',
  microfono: 'ms-settings:privacy-microphone',
  camara: 'ms-settings:privacy-webcam',
  bateria: 'ms-settings:batterysaver',
  energia: 'ms-settings:powersleep',
  notificaciones: 'ms-settings:notifications',
  no_molestar: 'ms-settings:quiethours',
  fondo: 'ms-settings:personalization-background',
  temas: 'ms-settings:themes',
  colores: 'ms-settings:colors',
  almacenamiento: 'ms-settings:storagesense',
  idioma: 'ms-settings:regionlanguage',
  fecha_hora: 'ms-settings:dateandtime',
  raton: 'ms-settings:mousetouchpad',
  teclado: 'ms-settings:typing',
  impresoras: 'ms-settings:printers',
  cuentas: 'ms-settings:yourinfo',
  acerca_de: 'ms-settings:about',
  accesibilidad: 'ms-settings:easeofaccess',
  vpn: 'ms-settings:network-vpn',
  modo_avion: 'ms-settings:network-airplanemode',
  proyectar: 'ms-settings:project',
  juegos: 'ms-settings:gaming-gamebar'
}

export function herramientasWindows({ entorno }: DependenciasIntegradas): { herramientas: Herramienta[]; detener(): void } {
  let suspensionProgramada: ReturnType<typeof setTimeout> | null = null
  const esWindows = (): boolean => entorno.plataforma === 'win32'

  // Sin «default» en el esquema: el validador lo rellenaría siempre y no se sabría si el modelo pidió segundos o minutos.
  const retardo: JsonSchema = {
    type: 'object',
    properties: {
      retardo_minutos: { type: 'number', minimum: 0, maximum: 60, description: 'Minutos de espera ("en 10 minutos" → 10)' },
      retardo_segundos: { type: 'integer', minimum: 0, maximum: 3600, description: 'Segundos de espera (por defecto 60)' }
    }
  }
  /** segundos de espera: retardo_minutos tiene prioridad; por defecto 60 s; máximo 1 hora */
  const segundosDe = (args: Record<string, unknown>): number => {
    const min = args['retardo_minutos']
    const s = min !== undefined && min !== null ? Number(min) * 60 : Number(args['retardo_segundos'] ?? 60)
    return Number.isFinite(s) ? Math.max(0, Math.min(3600, Math.round(s))) : 60
  }
  const describirRetardo = (seg: number): string =>
    seg >= 60 && seg % 60 === 0 ? `${seg / 60} minuto${seg === 60 ? '' : 's'}` : `${seg} segundos`

  const apagarOReiniciar = (modo: 's' | 'r') => async (args: Record<string, unknown>, ctx: { signal: AbortSignal }) => {
    if (!esWindows()) return fallo(SOLO_WINDOWS)
    const seg = segundosDe(args)
    const accion = modo === 's' ? 'apagará' : 'reiniciará'
    const r = await entorno.ejecutor('shutdown.exe', [`/${modo}`, '/t', String(seg), '/c', `Zenpas: el equipo se ${accion} en ${describirRetardo(seg)}.`], { signal: ctx.signal })
    if (r.code !== 0) return fallo(`Windows no aceptó la orden: ${(r.stderr || r.stdout).trim() || 'código ' + r.code}`)
    return ok(`El equipo se ${accion} en ${describirRetardo(seg)}. Di "cancela el apagado" para detenerlo.`)
  }

  const herramientas: Herramienta[] = [
    {
      name: 'bloquear_pc',
      description: 'Bloquea el equipo (pantalla de inicio de sesión), como Win+L.',
      parameters: { type: 'object', properties: {} },
      risk: 'moderado',
      source: 'integrada',
      resumen: () => 'Bloquear el equipo',
      async run(_a, { signal }) {
        if (!esWindows()) return fallo(SOLO_WINDOWS)
        await entorno.ejecutor('rundll32.exe', ['user32.dll,LockWorkStation'], { signal })
        return ok('Equipo bloqueado.')
      }
    },
    {
      name: 'suspender',
      description: 'Suspende el equipo tras un retardo (por defecto 60 s; "en 10 minutos" → retardo_minutos=10). Se cancela con cancelar_apagado.',
      parameters: retardo,
      risk: 'peligroso',
      source: 'integrada',
      resumen: (a) => `Suspender el equipo dentro de ${describirRetardo(segundosDe(a))}`,
      async run(args) {
        if (!esWindows()) return fallo(SOLO_WINDOWS)
        const seg = segundosDe(args)
        if (suspensionProgramada) clearTimeout(suspensionProgramada)
        suspensionProgramada = setTimeout(() => {
          suspensionProgramada = null
          void ejecutarPowerShell(
            entorno.ejecutor,
            "Add-Type -AssemblyName System.Windows.Forms\n[void][System.Windows.Forms.Application]::SetSuspendState('Suspend', $false, $false)",
            { timeoutMs: 30_000 }
          ).catch((e) => console.error('[zenpas] no se pudo suspender', e))
        }, seg * 1000)
        if (seg > 5) entorno.electron.notificar('Zenpas', `El equipo se suspenderá en ${describirRetardo(seg)}.`)
        return ok(`El equipo se suspenderá en ${describirRetardo(seg)}. Di "cancela el apagado" para detenerlo.`)
      }
    },
    {
      name: 'apagar',
      description:
        'Apaga el equipo tras un retardo (por defecto 60 s; "en 10 minutos" → retardo_minutos=10, máximo 60). Se cierran todos los programas. Se cancela con cancelar_apagado.',
      parameters: retardo,
      risk: 'peligroso',
      source: 'integrada',
      resumen: (a) => `APAGAR el equipo dentro de ${describirRetardo(segundosDe(a))}`,
      run: apagarOReiniciar('s')
    },
    {
      name: 'reiniciar',
      description: 'Reinicia el equipo tras un retardo (por defecto 60 s; "en 5 minutos" → retardo_minutos=5). Se cancela con cancelar_apagado.',
      parameters: retardo,
      risk: 'peligroso',
      source: 'integrada',
      resumen: (a) => `REINICIAR el equipo dentro de ${describirRetardo(segundosDe(a))}`,
      run: apagarOReiniciar('r')
    },
    {
      name: 'cancelar_apagado',
      description: 'Cancela un apagado, reinicio o suspensión programados.',
      parameters: { type: 'object', properties: {} },
      risk: 'seguro',
      source: 'integrada',
      async run(_a, { signal }) {
        if (!esWindows()) return fallo(SOLO_WINDOWS)
        let algo = false
        if (suspensionProgramada) {
          clearTimeout(suspensionProgramada)
          suspensionProgramada = null
          algo = true
        }
        const r = await entorno.ejecutor('shutdown.exe', ['/a'], { signal })
        if (r.code === 0) algo = true
        return ok(algo ? 'Cancelado: el equipo no se apagará.' : 'No había ningún apagado programado.')
      }
    },
    {
      name: 'modo_no_molestar',
      description: 'Activa o desactiva el modo no molestar (silencia las notificaciones emergentes de Windows).',
      parameters: { type: 'object', properties: { activar: { type: 'boolean' } }, required: ['activar'] },
      risk: 'seguro',
      source: 'integrada',
      async run(args, { signal }) {
        if (!esWindows()) return fallo(SOLO_WINDOWS)
        const activar = Boolean(args['activar'])
        // ToastEnabled=0 silencia los avisos emergentes del usuario actual (HKCU, no requiere administrador)
        const valor = activar ? 0 : 1
        await ejecutarPowerShell(
          entorno.ejecutor,
          `$k = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\PushNotifications'
if (-not (Test-Path $k)) { New-Item -Path $k -Force | Out-Null }
Set-ItemProperty -Path $k -Name ToastEnabled -Type DWord -Value ${numeroPs(valor)}`,
          { signal, timeoutMs: 15_000 }
        )
        return ok(
          activar
            ? 'Modo no molestar activado: las notificaciones emergentes quedan silenciadas. (Si alguna app sigue avisando, puedo abrir los ajustes de notificaciones.)'
            : 'Modo no molestar desactivado: vuelven las notificaciones.'
        )
      }
    },
    {
      name: 'abrir_configuracion_windows',
      description: `Abre una sección de la Configuración de Windows. Secciones: ${Object.keys(SECCIONES).join(', ')}.`,
      parameters: { type: 'object', properties: { seccion: { type: 'string', enum: Object.keys(SECCIONES), default: 'inicio' } } },
      risk: 'seguro',
      source: 'integrada',
      async run(args) {
        if (!esWindows()) return fallo(SOLO_WINDOWS)
        const seccion = String(args['seccion'] ?? 'inicio')
        await entorno.electron.abrirExterno((Object.hasOwn(SECCIONES, seccion) ? SECCIONES[seccion] : undefined) ?? 'ms-settings:')
        return ok(`Abrí la configuración de ${seccion.replace(/_/g, ' ')}.`)
      }
    },
    {
      name: 'ejecutar_powershell',
      description:
        'Ejecuta un comando de PowerShell arbitrario y devuelve su salida. Úsalo solo cuando ninguna otra herramienta sirva. Siempre requiere la aprobación del usuario.',
      parameters: {
        type: 'object',
        properties: {
          comando: { type: 'string', minLength: 1, maxLength: 8000 },
          timeout_segundos: { type: 'integer', minimum: 1, maximum: 120, default: 30 }
        },
        required: ['comando']
      },
      risk: 'peligroso',
      source: 'integrada',
      defaultDisabled: true,
      timeoutMs: 125_000,
      resumen: (a) => `Ejecutar en PowerShell:\n${String(a['comando']).slice(0, 500)}`,
      async run(args, { signal }) {
        if (!esWindows()) return fallo(SOLO_WINDOWS)
        const timeoutMs = Number(args['timeout_segundos'] ?? 30) * 1000
        // El comando es arbitrario a propósito: la protección es la desactivación por defecto + confirmación obligatoria.
        const salida = await ejecutarPowerShell(entorno.ejecutor, `& { ${String(args['comando'])} } | Out-String -Width 200`, { signal, timeoutMs })
        const t = salida.trim()
        return ok(t ? (t.length > 6000 ? t.slice(0, 6000) + '\n… (salida recortada)' : t) : '(sin salida)')
      }
    }
  ]

  return {
    herramientas,
    detener() {
      if (suspensionProgramada) clearTimeout(suspensionProgramada)
      suspensionProgramada = null
    }
  }
}
