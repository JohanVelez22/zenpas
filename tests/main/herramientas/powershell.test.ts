import { describe, expect, it } from 'vitest'
import {
  argumentosPowerShell,
  codificarComando,
  ejecutarPowerShell,
  escaparSendKeys,
  limpiarErrorPs,
  literalPs,
  nombreParametroValido,
  numeroPs,
  type Ejecutor
} from '../../../src/main/herramientas/powershell'
import { parsearCombinacion, scriptPulsar } from '../../../src/main/herramientas/integradas/multimedia'

const decodificar = (b64: string): string => Buffer.from(b64, 'base64').toString('utf16le')

describe('escape de argumentos PowerShell', () => {
  it('encierra en comillas simples y duplica las comillas', () => {
    expect(literalPs('hola')).toBe("'hola'")
    expect(literalPs("O'Brien")).toBe("'O''Brien'")
  })

  it('neutraliza intentos de inyección', () => {
    const ataque = "x'; Remove-Item C:\\ -Recurse; '"
    const lit = literalPs(ataque)
    // tras quitar las comillas de los extremos, toda comilla simple va duplicada (no cierra el literal)
    const interior = lit.slice(1, -1)
    expect(interior.replace(/''/g, '')).not.toMatch(/'/)
    expect(lit).toBe("'x''; Remove-Item C:\\ -Recurse; '''")
  })

  it('duplica también las comillas tipográficas que PowerShell trata como simples', () => {
    for (const c of ['\u2018', '\u2019', '\u201A', '\u201B']) {
      expect(literalPs(`a${c}b`)).toBe(`'a${c}${c}b'`)
    }
  })

  it('no interpreta variables ni subexpresiones ($ queda como texto dentro de comillas simples)', () => {
    expect(literalPs('$(calc.exe) $env:USERPROFILE `n')).toBe("'$(calc.exe) $env:USERPROFILE `n'")
  })

  it('elimina caracteres NUL y convierte cualquier valor en texto', () => {
    expect(literalPs('a\0b')).toBe("'ab'")
    expect(literalPs(undefined)).toBe("''")
    expect(literalPs(12)).toBe("'12'")
  })

  it('numeroPs solo acepta números finitos', () => {
    expect(numeroPs('42')).toBe('42')
    expect(() => numeroPs('1; calc')).toThrow()
    expect(() => numeroPs(Infinity)).toThrow()
  })

  it('valida nombres de parámetro', () => {
    expect(nombreParametroValido('Nombre')).toBe(true)
    expect(nombreParametroValido('a-b')).toBe(false)
    expect(nombreParametroValido('x; calc')).toBe(false)
  })

  it('usa -EncodedCommand en UTF-16LE y nunca una shell', async () => {
    let recibido: { archivo: string; args: string[] } | null = null
    const ejecutor: Ejecutor = async (archivo, args) => {
      recibido = { archivo, args }
      return { stdout: ' listo \n', stderr: '', code: 0 }
    }
    const salida = await ejecutarPowerShell(ejecutor, `Write-Output ${literalPs("á'é")}`)
    expect(salida).toBe('listo')
    expect(recibido!.archivo).toBe('powershell.exe')
    const i = recibido!.args.indexOf('-EncodedCommand')
    expect(i).toBeGreaterThan(-1)
    expect(decodificar(recibido!.args[i + 1]!)).toContain("Write-Output 'á''é'")
    expect(recibido!.args).toContain('-NonInteractive')
    expect(codificarComando('a')).toBe(Buffer.from('a', 'utf16le').toString('base64'))
    expect(argumentosPowerShell('x')[0]).toBe('-NoProfile')
  })

  it('convierte errores de PowerShell en mensajes legibles', async () => {
    const ejecutor: Ejecutor = async () => ({
      stdout: '',
      stderr: 'No se encontró el proceso.\nEn línea: 1 Carácter: 1\n+ CategoryInfo : ObjectNotFound\n+ FullyQualifiedErrorId : X',
      code: 1
    })
    await expect(ejecutarPowerShell(ejecutor, 'x')).rejects.toThrow('No se encontró el proceso.')
    expect(limpiarErrorPs('Error real\n+ CategoryInfo : x')).toBe('Error real')
  })
})

describe('SendKeys y combinaciones de teclas', () => {
  it('escapa los caracteres especiales de SendKeys', () => {
    expect(escaparSendKeys('a+b^c%d~e(f)g{h}i[j]')).toBe('a{+}b{^}c{%}d{~}e{(}f{)}g{{}h{}}i{[}j{]}')
    expect(escaparSendKeys('línea1\nlínea2')).toBe('línea1{ENTER}línea2')
  })

  it('interpreta combinaciones en español e inglés', () => {
    expect(parsearCombinacion('ctrl+c')).toEqual([0x11, 0x43])
    expect(parsearCombinacion('Alt + F4')).toEqual([0x12, 0x73])
    expect(parsearCombinacion('win+d')).toEqual([0x5b, 0x44])
    expect(parsearCombinacion('mayús+intro')).toEqual([0x10, 0x0d])
  })

  it('rechaza teclas desconocidas y Ctrl+Alt+Supr', () => {
    expect(() => parsearCombinacion('ctrl+patata')).toThrow('patata')
    expect(() => parsearCombinacion('ctrl+alt+supr')).toThrow()
    expect(() => scriptPulsar([300])).toThrow()
  })
})

describe('controles multimedia de Windows', () => {
  it('genera el script de la API de medios y nombra la app', async () => {
    const { scriptControlMedios, nombreAppMedios } = await import('../../../src/main/herramientas/integradas/multimedia')
    const s = scriptControlMedios('reproducir_pausar')
    expect(s).toContain('GlobalSystemMediaTransportControlsSessionManager')
    expect(s).toContain("'IAsyncOperation`1'")
    expect(s).toContain('TryPauseAsync')
    // pausar nunca reanuda y reanudar nunca pausa (la orden «pausa» con nada sonando no debe arrancar música)
    const p = scriptControlMedios('pausar')
    expect(p).toContain('ya_pausado')
    // comprueba que de verdad se pausó (TikTok en Brave decía que sí y seguía sonando)
    expect(p).toContain('NO_PAUSO')
    expect(p).toContain('TryTogglePlayPauseAsync')
    expect(p.slice(p.indexOf("'pausar' {"), p.indexOf("'reanudar' {"))).not.toContain('TryPlayAsync')
    const r = scriptControlMedios('reanudar')
    expect(r.slice(r.indexOf("'reanudar' {"), r.indexOf("'siguiente' {"))).not.toContain('TryPauseAsync')
    expect(nombreAppMedios('brave.exe')).toBe('Brave')
    expect(nombreAppMedios('Spotify.exe')).toBe('Spotify')
    expect(nombreAppMedios('C:\\Program Files\\VideoLAN\\vlc.exe')).toBe('VLC')
  })
})
