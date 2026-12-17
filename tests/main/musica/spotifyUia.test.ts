import { describe, expect, it } from 'vitest'
import { leerResultadoUia, palabrasClave, scriptReproducirResultado } from '../../../src/main/musica/spotifyUia'

describe('Spotify: pulsar reproducir con UI Automation', () => {
  it('palabras clave sin tildes ni relleno', () => {
    expect(palabrasClave('Pon algo de Shakira')).toEqual(['shakira'])
    expect(palabrasClave('Bohemian Rhapsody de Queen')).toEqual(['bohemian', 'rhapsody', 'queen'])
  })
  it('el script ignora el botón del reproductor y escapa la consulta', () => {
    const s = scriptReproducirResultado("it's my life'; Remove-Item C:\\ -Recurse")
    expect(s).toContain("^(Reproducir|Play)\\s+\\S")
    // la consulta solo entra como literal de PowerShell con las comillas dobladas
    expect(s).toContain("$consulta = 'it''s my life''; Remove-Item C:\\ -Recurse'")
    expect(s).not.toMatch(/[^']'; Remove-Item/)
    expect(s).toContain("'it'")
    expect(s).toContain('InvokePattern')
  })
  it('en Spotify 1.3.x usa el «Reproducir» a secas más alto, fuera de la barra del reproductor', () => {
    const s = scriptReproducirResultado('Despacito')
    expect(s).toContain("'^(Reproducir|Play)\\b'")
    expect(s).toContain('$limiteBarra = $ventana.Bottom - 130')
    expect(s).toContain('$r.Top -ge $limiteBarra')
    expect(s).toContain('$simples')
    // sin caracteres de control (un \b sin escapar en la plantilla sería un retroceso)
    expect(s).not.toMatch(/[\u0008]/)
  })
  it('escribe la consulta en el cuadro con UI Automation y muestra Spotify sin activarlo si está minimizado', () => {
    const s = scriptReproducirResultado('Bohemian Rhapsody')
    expect(s).toContain("$consulta = 'Bohemian Rhapsody'")
    expect(s).toContain('ValuePattern]::Pattern).SetValue($consulta)')
    expect(s).toContain('ShowWindowAsync($p.MainWindowHandle, 4)')
    expect(s).toContain('IsIconic')
    // la fila de canción (con artista) gana a la tarjeta del álbum; las versiones en vivo pierden
    expect(s).toContain("if ($sinVerbo -match '\\s(de|by)\\s') { $puntos += 2 }")
    expect(s).toContain('$puntos -= 2')
    // la fila «Canción» gana a la del «Álbum» con el mismo nombre (Back in Black → Hells Bells)
    expect(s).toContain("if ($tipo -eq 'cancion') { $puntos += 3 } elseif ($tipo -eq 'otro') { $puntos -= 3 }")
    expect(s).not.toMatch(/[\u0008]/)
    // a mitad de la espera se vuelve a escribir la búsqueda
    expect(s).toContain('if ($i -eq 7 -and $campoUsado)')
    // se salta el «Address and search bar» de solo lectura de Chromium (caso real: cuadro=False)
    expect(s).toContain("if ($n -match 'address|direccion|url') { continue }")
    expect(s).toContain('.Current.IsReadOnly) { continue }')
    expect(s).toContain("'que quieres|reproducir|what do you want|play'")
  })
  it('lee la salida', () => {
    expect(leerResultadoUia('OK|Reproducir Despacito de Luis Fonsi\r\n')).toEqual({ estado: 'ok', boton: 'Reproducir Despacito de Luis Fonsi' })
    expect(leerResultadoUia('NO_BOTON|12')).toEqual({ estado: 'no_boton', detalle: '12' })
    expect(leerResultadoUia('NO_VENTANA')).toEqual({ estado: 'no_ventana' })
  })
})
