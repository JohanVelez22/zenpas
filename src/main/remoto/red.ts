/**
 * Utilidades de red del control remoto: IPs de la red local, nombre del dispositivo y límites de frecuencia.
 * Todo puro y sin estado global para poder probarlo.
 */
import type { NetworkInterfaceInfo } from 'node:os'

/** Adaptadores virtuales que no sirven para llegar desde el celular. */
const VIRTUALES = /vethernet|virtualbox|vbox|vmware|vmnet|wsl|hyper-?v|docker|br-[0-9a-f]|veth|virbr|loopback|tailscale|zerotier|hamachi|npcap|bluetooth|tap-|tun\d|utun|vpn|wireguard|wg\d/i
const WIFI = /wi-?fi|wlan|wireless|inal[aá]mbrica|^wl/i
const CABLE = /ethernet|^eth|^en\d|^enp|^eno|local area|conexi[oó]n de [aá]rea local|\blan\b/i

/** ¿Es una IPv4 privada (RFC 1918)? Excluye link-local 169.254/16 y CGNAT. */
export function esIpPrivada(ip: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip)
  if (!m) return false
  const [a, b] = [Number(m[1]), Number(m[2])]
  if ([a, b, Number(m[3]), Number(m[4])].some((n) => n > 255)) return false
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

/**
 * IPv4 privadas de la LAN a partir de os.networkInterfaces(), ordenadas: Wi-Fi primero, luego cable, luego otras.
 * Excluye internas, link-local y adaptadores virtuales (vEthernet de Hyper-V/WSL, VirtualBox, VMware, Docker, VPN…).
 */
export function ipsLocales(interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>): string[] {
  const candidatas: { ip: string; prioridad: number; orden: number }[] = []
  let orden = 0
  for (const [nombre, lista] of Object.entries(interfaces)) {
    if (!lista || VIRTUALES.test(nombre)) continue
    const prioridad = WIFI.test(nombre) ? 0 : CABLE.test(nombre) ? 1 : 2
    for (const i of lista) {
      const familia = String(i.family)
      if (i.internal || (familia !== 'IPv4' && familia !== '4')) continue
      if (!esIpPrivada(i.address)) continue
      candidatas.push({ ip: i.address, prioridad, orden: orden++ })
    }
  }
  candidatas.sort((x, y) => x.prioridad - y.prioridad || x.orden - y.orden)
  return [...new Set(candidatas.map((c) => c.ip))]
}

/** Nombre legible del dispositivo a partir del User-Agent («iPhone · Safari», «Android (SM-G991B) · Chrome»). */
export function nombreDesdeAgente(ua: string | undefined): string {
  const s = String(ua ?? '').slice(0, 400)
  let equipo = 'Celular'
  if (/iPhone/i.test(s)) equipo = 'iPhone'
  else if (/iPad/i.test(s)) equipo = 'iPad'
  else if (/Android/i.test(s)) {
    const modelo = /Android[^;)]*;\s*(?:[a-z]{2}[-_][a-z]{2};\s*)?([^;)]+?)(?:\s+Build\/[^;)]*)?[;)]/i.exec(s)?.[1]?.trim()
    equipo = modelo && modelo !== 'K' && !/^wv$/i.test(modelo) ? `Android (${modelo.slice(0, 40)})` : 'Android'
  } else if (/Windows/i.test(s)) equipo = 'PC con Windows'
  else if (/Macintosh|Mac OS X/i.test(s)) equipo = 'Mac'
  else if (/Linux/i.test(s)) equipo = 'Linux'
  let navegador = ''
  if (/EdgA?\//.test(s)) navegador = 'Edge'
  else if (/SamsungBrowser/.test(s)) navegador = 'Samsung Internet'
  else if (/OPR\/|Opera/.test(s)) navegador = 'Opera'
  else if (/Firefox|FxiOS/.test(s)) navegador = 'Firefox'
  else if (/CriOS|Chrome\//.test(s)) navegador = 'Chrome'
  else if (/Safari\//.test(s)) navegador = 'Safari'
  return (navegador ? `${equipo} · ${navegador}` : equipo).replace(/[^\p{L}\p{N} ()·._-]/gu, '')
}

/** Ventana deslizante simple por clave (IP, dispositivo…). */
export class Limitador {
  private marcas = new Map<string, number[]>()
  constructor(
    private max: number,
    private ventanaMs: number,
    private ahora: () => number = Date.now
  ) {}
  /** registra un intento y dice si está dentro del límite */
  permitir(clave: string): boolean {
    const t = this.ahora()
    const lista = (this.marcas.get(clave) ?? []).filter((x) => t - x < this.ventanaMs)
    const ok = lista.length < this.max
    if (ok) lista.push(t)
    this.marcas.set(clave, lista)
    if (this.marcas.size > 5000) this.limpiar()
    return ok
  }
  /** cuenta sin registrar */
  excedido(clave: string): boolean {
    const t = this.ahora()
    return (this.marcas.get(clave) ?? []).filter((x) => t - x < this.ventanaMs).length >= this.max
  }
  /** registra un fallo (para bloquear tras demasiados) */
  anotar(clave: string): void {
    const t = this.ahora()
    const lista = (this.marcas.get(clave) ?? []).filter((x) => t - x < this.ventanaMs)
    lista.push(t)
    this.marcas.set(clave, lista)
  }
  private limpiar(): void {
    const t = this.ahora()
    for (const [k, v] of this.marcas) if (!v.some((x) => t - x < this.ventanaMs)) this.marcas.delete(k)
  }
}
