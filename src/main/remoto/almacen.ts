/**
 * Estado persistente del control remoto (dataDir/remoto.json) y emparejamiento.
 *  - De cada celular solo se guarda el hash SHA-256 de su token; el token en claro vive únicamente en el celular.
 *  - El emparejamiento es de un solo uso: un token (para el QR) y un código de 6 dígitos (Telegram o tecleo manual),
 *    válidos 5 minutos. Tras 5 códigos erróneos se anula.
 */
import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { RemoteDevice } from '@shared/types'

export interface DispositivoGuardado extends RemoteDevice {
  /** SHA-256 (hex) del token del dispositivo */
  hash: string
}

export interface DatosRemoto {
  dispositivos: DispositivoGuardado[]
  /** siguiente offset de getUpdates de Telegram */
  telegramOffset: number
  /** conversación de Zenpas de cada chat de Telegram */
  telegramChats: Record<string, string>
}

export const DURACION_EMPAREJAMIENTO_MS = 5 * 60_000
export const MAX_FALLOS_CODIGO = 5
const MAX_DISPOSITIVOS = 20

export const hashToken = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex')

/** Comparación en tiempo constante de dos cadenas (vía sus hashes, para igualar longitudes). */
export function igualesSeguro(a: string, b: string): boolean {
  const x = createHash('sha256').update(a).digest()
  const y = createHash('sha256').update(b).digest()
  return timingSafeEqual(x, y) && a.length === b.length
}

export interface Almacen {
  datos(): DatosRemoto
  dispositivos(): RemoteDevice[]
  /** crea un dispositivo y devuelve su token en claro (solo esta vez) */
  agregarDispositivo(nombre: string): { dispositivo: RemoteDevice; token: string }
  /** dispositivo dueño del token, o null */
  autenticar(token: string): RemoteDevice | null
  tocar(id: string): void
  quitar(id: string): boolean
  setOffset(n: number): void
  setChat(chatId: string, conversationId: string | null): void
  guardar(): void
}

export function crearAlmacen(dataDir: string, ahora: () => number = Date.now): Almacen {
  const archivo = join(dataDir, 'remoto.json')
  const leer = (): DatosRemoto => {
    const vacio: DatosRemoto = { dispositivos: [], telegramOffset: 0, telegramChats: {} }
    try {
      if (!existsSync(archivo)) return vacio
      const j = JSON.parse(readFileSync(archivo, 'utf8')) as Partial<DatosRemoto>
      return {
        dispositivos: Array.isArray(j.dispositivos)
          ? j.dispositivos.filter((d) => d && typeof d.id === 'string' && typeof d.hash === 'string' && /^[0-9a-f]{64}$/.test(d.hash))
          : [],
        telegramOffset: Number.isSafeInteger(j.telegramOffset) ? Number(j.telegramOffset) : 0,
        telegramChats: j.telegramChats && typeof j.telegramChats === 'object' ? { ...j.telegramChats } : {}
      }
    } catch {
      return vacio
    }
  }
  let d = leer()
  let pendienteTocar: ReturnType<typeof setTimeout> | null = null

  const guardar = (): void => {
    try {
      mkdirSync(dirname(archivo), { recursive: true })
      const tmp = `${archivo}.${process.pid}.tmp`
      writeFileSync(tmp, JSON.stringify(d, null, 2), { encoding: 'utf8', mode: 0o600 })
      renameSync(tmp, archivo)
      try {
        chmodSync(archivo, 0o600)
      } catch {
        /* en Windows chmod es limitado; el archivo vive en %APPDATA% del usuario */
      }
    } catch {
      /* sin disco: se reintenta en la próxima escritura */
    }
  }

  const publico = (x: DispositivoGuardado): RemoteDevice => ({ id: x.id, name: x.name, pairedAt: x.pairedAt, lastSeen: x.lastSeen })

  return {
    datos: () => d,
    dispositivos: () => d.dispositivos.map(publico),
    agregarDispositivo(nombre) {
      const token = randomBytes(32).toString('base64url')
      const disp: DispositivoGuardado = { id: randomUUID(), name: nombre.slice(0, 60) || 'Celular', pairedAt: ahora(), lastSeen: ahora(), hash: hashToken(token) }
      // si se supera el máximo se quita el que lleva más tiempo sin usarse
      const lista = [...d.dispositivos, disp]
      while (lista.length > MAX_DISPOSITIVOS) {
        lista.sort((a, b) => (a.lastSeen ?? a.pairedAt) - (b.lastSeen ?? b.pairedAt))
        lista.shift()
      }
      d = { ...d, dispositivos: lista }
      guardar()
      return { dispositivo: publico(disp), token }
    },
    autenticar(token) {
      if (typeof token !== 'string' || token.length < 20 || token.length > 200) return null
      const h = Buffer.from(hashToken(token), 'hex')
      let encontrado: DispositivoGuardado | null = null
      for (const x of d.dispositivos) {
        // se recorre la lista entera con comparación en tiempo constante
        if (timingSafeEqual(h, Buffer.from(x.hash, 'hex'))) encontrado = x
      }
      return encontrado ? publico(encontrado) : null
    },
    tocar(id) {
      const x = d.dispositivos.find((y) => y.id === id)
      if (!x) return
      x.lastSeen = ahora()
      // lastSeen se persiste como mucho cada 30 s
      if (!pendienteTocar) {
        pendienteTocar = setTimeout(() => {
          pendienteTocar = null
          guardar()
        }, 30_000)
        pendienteTocar.unref?.()
      }
    },
    quitar(id) {
      const antes = d.dispositivos.length
      d = { ...d, dispositivos: d.dispositivos.filter((x) => x.id !== id) }
      if (d.dispositivos.length !== antes) guardar()
      return d.dispositivos.length !== antes
    },
    setOffset(n) {
      if (n === d.telegramOffset) return
      d = { ...d, telegramOffset: n }
      guardar()
    },
    setChat(chatId, conversationId) {
      const chats = { ...d.telegramChats }
      if (conversationId) chats[chatId] = conversationId
      else delete chats[chatId]
      d = { ...d, telegramChats: chats }
      guardar()
    },
    guardar() {
      if (pendienteTocar) {
        clearTimeout(pendienteTocar)
        pendienteTocar = null
      }
      guardar()
    }
  }
}

/* ───────────────────────── Emparejamiento de un solo uso ───────────────────────── */

export interface Emparejamiento {
  token: string
  codigo: string
  expira: number
}

export type ResultadoCanje = { ok: true } | { ok: false; motivo: 'sin-emparejamiento' | 'caducado' | 'incorrecto' | 'bloqueado' }

export interface GestorEmparejamiento {
  nuevo(): Emparejamiento
  actual(): Emparejamiento | null
  canjearToken(token: string): ResultadoCanje
  canjearCodigo(codigo: string): ResultadoCanje
  anular(): void
}

export function crearGestorEmparejamiento(ahora: () => number = Date.now): GestorEmparejamiento {
  let vigente: (Emparejamiento & { fallos: number }) | null = null
  const valido = (): typeof vigente => {
    if (vigente && ahora() >= vigente.expira) vigente = null
    return vigente
  }
  const canjear = (campo: 'token' | 'codigo', valor: string): ResultadoCanje => {
    const hadOne = vigente !== null
    const v = valido()
    if (!v) return { ok: false, motivo: hadOne ? 'caducado' : 'sin-emparejamiento' }
    if (typeof valor === 'string' && valor.length > 0 && valor.length <= 200 && igualesSeguro(v[campo], valor.trim())) {
      vigente = null // un solo uso: token y código quedan consumidos a la vez
      return { ok: true }
    }
    v.fallos++
    if (v.fallos >= MAX_FALLOS_CODIGO) {
      vigente = null
      return { ok: false, motivo: 'bloqueado' }
    }
    return { ok: false, motivo: 'incorrecto' }
  }
  return {
    nuevo() {
      vigente = {
        token: randomBytes(24).toString('base64url'),
        codigo: String(randomInt(0, 1_000_000)).padStart(6, '0'),
        expira: ahora() + DURACION_EMPAREJAMIENTO_MS,
        fallos: 0
      }
      return { token: vigente.token, codigo: vigente.codigo, expira: vigente.expira }
    },
    actual() {
      const v = valido()
      return v ? { token: v.token, codigo: v.codigo, expira: v.expira } : null
    },
    canjearToken: (t) => canjear('token', t),
    canjearCodigo: (c) => canjear('codigo', String(c ?? '').replace(/\s+/g, '')),
    anular() {
      vigente = null
    }
  }
}
