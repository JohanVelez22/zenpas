/** PKCE (RFC 7636) y valores aleatorios para OAuth. */
import { createHash, randomBytes } from 'node:crypto'

export function base64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** code_verifier: 64 caracteres del alfabeto sin reservar (43-128 permitidos). */
export function generarVerificador(): string {
  return base64Url(randomBytes(48))
}

/** code_challenge con el método S256: BASE64URL(SHA256(verifier)). */
export function desafioS256(verificador: string): string {
  return base64Url(createHash('sha256').update(verificador, 'ascii').digest())
}

/** state impredecible para enlazar la respuesta con la petición (protege contra CSRF). */
export function generarEstado(): string {
  return base64Url(randomBytes(24))
}
