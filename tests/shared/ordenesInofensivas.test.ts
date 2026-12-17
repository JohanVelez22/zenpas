import { describe, expect, it } from 'vitest'
import { corregirOrdenOida, esOrdenInofensiva } from '../../src/shared/ordenesInofensivas'

describe('órdenes oídas con música de fondo', () => {
  it('corrige lo que Whisper oyó mal en el PC de Johan', () => {
    expect(corregirOrdenOida('Boussa, Iron Man.')).toBe('pausa iron man')
    expect(corregirOrdenOida('Bousa Iron Man')).toBe('pausa iron man')
    expect(corregirOrdenOida('Bowser Iron Man.')).toBe('pausa iron man')
    expect(corregirOrdenOida('pausalones')).toBe('pausa')
    expect(corregirOrdenOida('minimí satis')).toBe('minimizate')
    expect(corregirOrdenOida('Mini Misa')).toBe('minimizate')
    expect(corregirOrdenOida('Autos, trúdientes')).toBe('autodestruyete')
    expect(corregirOrdenOida('Abre Spotify')).toBe('Abre Spotify')
    expect(corregirOrdenOida('Bueno, pon música')).toBe('Bueno, pon música')
  })
  it('pausar y el volumen pasan aunque la huella no reconozca la voz; lo demás no', () => {
    for (const t of ['pausa iron man', 'Bousa Iron Man', 'Sempas pausa', 'para la música', 'baja el volumen', 'sube el volumen al 50%', 'siguiente canción', 'silencio', 'reanuda la música'])
      expect(esOrdenInofensiva(t), t).toBe(true)
    for (const t of ['para mañana pon una alarma', 'borra mis archivos', 'abre WhatsApp y envía hola', 'apaga el computador', 'autodestrúyete', ''])
      expect(esOrdenInofensiva(t), t).toBe(false)
  })
})
