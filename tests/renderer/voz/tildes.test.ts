import { describe, expect, it } from 'vitest'
import { limpiarTexto } from '../../../src/renderer/src/voz/limpiarTexto'
import { restaurarTildes } from '../../../src/renderer/src/voz/tildes'

describe('restaurarTildes', () => {
  it('repone tildes inequívocas', () => {
    expect(restaurarTildes('Tambien puse la cancion aqui, despues de la musica.')).toBe('También puse la canción aquí, después de la música.')
    expect(restaurarTildes('La INFORMACION del dia en tu pais')).toBe('La INFORMACIÓN del día en tu país')
    expect(restaurarTildes('Abrí la camara y la television')).toBe('Abrí la cámara y la televisión')
  })
  it('no toca palabras ambiguas ni las que ya llevan tilde', () => {
    const t = 'Esta es la ultima vez, si quieres mas te lo doy. El ultimo ya está.'
    expect(restaurarTildes(t)).toBe(t)
    expect(restaurarTildes('canciones y versiones')).toBe('canciones y versiones')
  })
  it('respeta inglés, URLs, correos e identificadores', () => {
    const t = 'Pon Fashion Session de la mission. Mira github.com/aqui y yo@aqui.com o archivo_cancion.'
    expect(restaurarTildes(t)).toBe(t)
  })
  it('se aplica al limpiar el texto para la voz', () => {
    expect(limpiarTexto('**Listo**, puse tu cancion')).toBe('Listo, puse tu canción.')
  })
})
