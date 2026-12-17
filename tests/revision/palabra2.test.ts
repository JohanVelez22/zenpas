import { expect, it } from 'vitest'
import { decidirFrase } from '../../src/renderer/src/voz/palabraClave'
const r = (t: string) => decidirFrase(t, { contexto: 'reposo', palabras: ['zenpas', 'oye zenpas', 'hey zenpas'], palabraActivacion: true })
it('casos reales del registro', () => {
  for (const t of ['¿En paz me escuchas?', '¿En paz? ¿Me escuchas?', 'Same pas, mescuchas', 'Zenpas, abre Spotify', 'Oye Zenpas', 'En paz, pon música'])
    expect(r(t).accion, t).not.toBe('ignorar')
  for (const t of ['Déjame en paz', 'Que en paz descanse', 'En paz te dejo', 'y', '¿Qué?', '¡Vamos!', 'Estamos en paz'])
    expect(r(t).accion, t).toBe('ignorar')
})
