import { describe, expect, it } from 'vitest'
import { redactarPersonales, redactarSecretos, redactarTodo } from '../../../src/main/registro/redaccion'
import { nombreWindows } from '../../../src/main/registro/sistema'

describe('redactarSecretos', () => {
  it.each([
    ['clave de OpenAI', 'falló con sk-proj-abcDEF1234567890ghijklmnopQRST', 'sk-proj-abcDEF'],
    ['clave de Anthropic', 'x sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123 y', 'AbCdEfGhIjKlMnOp'],
    ['clave de OpenRouter', 'sk-or-v1-0123456789abcdef0123456789abcdef', '0123456789abcdef'],
    ['token de GitHub', 'ghp_aB3dE5gH7jK9mN1pQ3sT5vX7zA9cE1gH3jK5', 'aB3dE5gH7jK9'],
    ['clave de Google', 'https://generativelanguage.googleapis.com/v1/models?key=AIzaSyA1b2C3d4E5f6G7h8I9j0KlMnOpQrStUv', 'SyA1b2C3d4'],
    ['clave de Groq', 'gsk_0123456789abcdefghijABCDEFGHIJ', '0123456789abcdef'],
    ['token de Slack', 'xoxb-1234567890-abcdefghijkl', '1234567890-abcdef']
  ])('oculta %s', (_n, texto, fragmento) => {
    const r = redactarSecretos(texto)
    expect(r).not.toContain(fragmento)
    expect(r).toContain('[oculto]')
  })

  it('oculta tokens Bearer sin dejar el valor tras «Authorization:»', () => {
    const r = redactarSecretos('Authorization: Bearer eyAbc.def-123456789xyz')
    expect(r).toBe('Authorization: Bearer [oculto]')
    expect(redactarSecretos('authorization=Basic dXNlcjpwYXNzd29yZA==')).toBe('authorization=Basic [oculto]')
  })

  it('oculta JWT', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'
    expect(redactarSecretos(`id_token ${jwt}`)).toBe('id_token [jwt oculto]')
  })

  it('oculta tokens de bots de Telegram, también dentro de la URL de la API', () => {
    const token = '7123456789:AAHk3J_x-9YqZr0aB1cD2eF3gH4iJ5kL6mN'
    expect(redactarSecretos(`token ${token}`)).not.toContain('AAHk3J')
    const url = redactarSecretos(`https://api.telegram.org/bot${token}/getUpdates`)
    expect(url).toBe('https://api.telegram.org/bot######:[oculto]/getUpdates')
  })

  it('oculta pares clave=valor y JSON con nombres sensibles', () => {
    expect(redactarSecretos('password=hunter2secreto')).toBe('password=[oculto]')
    expect(redactarSecretos('{"api_key": "abcd1234efgh", "modelo": "gpt-4o"}')).toBe('{"api_key": "[oculto]", "modelo": "gpt-4o"}')
    expect(redactarSecretos('access_token: xyz98765')).toBe('access_token: [oculto]')
    expect(redactarSecretos('contraseña=Mi$Clave9')).toBe('contraseña=[oculto]')
  })

  it('oculta la contraseña de una URL y los parámetros sensibles', () => {
    expect(redactarSecretos('imaps://laura:SuperClave99@imap.gmail.com:993')).toBe('imaps://laura:[oculto]@imap.gmail.com:993')
    expect(redactarSecretos('https://x.com/cb?code=4/0AbCdEf&state=ok')).toBe('https://x.com/cb?code=[oculto]&state=ok')
  })

  it('no estropea texto normal ni mensajes de error habituales', () => {
    const normales = [
      'OpenRouter respondió 401: la clave no es válida. Revísala en Ajustes › Cerebro.',
      'connect ECONNREFUSED 127.0.0.1:11434',
      'Error: ENOENT: no such file or directory, open model.gguf',
      'at fetchProvider (file:///app/out/main/index.js:1234:56)',
      'El token ha caducado'
    ]
    for (const t of normales) expect(redactarSecretos(t)).toBe(t)
  })

  it('es idempotente', () => {
    const t = 'Bearer abcdefghijkl sk-proj-abcdefghijklmnop1234 password=xyz12345 7123456789:AAHk3J_x-9YqZr0aB1cD2eF3gH4iJ5kL6mN'
    const una = redactarSecretos(t)
    expect(redactarSecretos(una)).toBe(una)
  })
})

describe('redactarPersonales', () => {
  it('oculta correos parcialmente', () => {
    expect(redactarPersonales('enviado a laura.gomez@gmail.com ok')).toBe('enviado a l***@g***.com ok')
    expect(redactarPersonales('soporte@mi-empresa.com.co')).toBe('s***@m***.com.co')
  })

  it('oculta teléfonos dejando el prefijo y los dos últimos dígitos', () => {
    expect(redactarPersonales('WhatsApp a +57 300 123 4567')).toBe('WhatsApp a +57 *** *** **67')
    expect(redactarPersonales('número 3001234567.')).toBe('número ********67.')
    expect(redactarPersonales('tel (601) 555-1234')).toBe('tel (***) ***-**34')
    expect(redactarPersonales('+573001234567')).toBe('+57********67')
  })

  it('no confunde fechas, horas, IPs, puertos, tamaños ni marcas de tiempo con teléfonos', () => {
    const intactos = [
      '2026-12-07 14:03:22.123',
      'connect ECONNREFUSED 127.0.0.1:11434',
      'http://192.168.1.20:47820/?p=XXXX',
      'archivo de 15728640 bytes',
      'ts 1765112345678',
      'versión 0.3.0',
      'index.js:1234:56',
      'Error 401',
      'id 9f8e7d6c-1234-4567-89ab-0123456789ab'
    ]
    for (const t of intactos) expect(redactarPersonales(t)).toBe(t)
  })

  it('oculta el nombre de usuario en rutas de Windows y Unix', () => {
    expect(redactarPersonales('C:\\Users\\Juan Pérez\\AppData\\Roaming\\Zenpas')).toBe('C:\\Users\\<usuario>\\AppData\\Roaming\\Zenpas')
    expect(redactarPersonales('en C:/Users/juan/modelo.gguf')).toBe('en C:/Users/<usuario>/modelo.gguf')
    expect(redactarPersonales('abrir /home/juan/.config/zenpas')).toBe('abrir /home/<usuario>/.config/zenpas')
  })

  it('redactarTodo combina ambas y es idempotente', () => {
    const t = 'sk-proj-abcdefghijklmnop1234 a laura@gmail.com +57 300 123 4567 C:\\Users\\juan\\x'
    const r = redactarTodo(t)
    expect(r).toBe('sk-[oculto] a l***@g***.com +57 *** *** **67 C:\\Users\\<usuario>\\x')
    expect(redactarTodo(r)).toBe(r)
  })
})

describe('nombreWindows', () => {
  it('distingue Windows 10 y 11 por la compilación', () => {
    expect(nombreWindows('10.0.19045')).toBe('Windows 10 (compilación 19045)')
    expect(nombreWindows('10.0.22631')).toBe('Windows 11 (compilación 22631)')
  })
})
