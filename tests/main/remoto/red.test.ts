import { describe, expect, it } from 'vitest'
import { esIpPrivada, ipsLocales, Limitador, nombreDesdeAgente } from '../../../src/main/remoto/red'

const i = (address: string, internal = false, family = 'IPv4') => ({ address, family, internal, netmask: '255.255.255.0', mac: '00:00:00:00:00:00', cidr: null }) as any

describe('IPs de la red local', () => {
  it('reconoce solo IPv4 privadas', () => {
    expect(esIpPrivada('192.168.0.5')).toBe(true)
    expect(esIpPrivada('10.1.2.3')).toBe(true)
    expect(esIpPrivada('172.16.0.1')).toBe(true)
    expect(esIpPrivada('172.31.255.1')).toBe(true)
    expect(esIpPrivada('172.32.0.1')).toBe(false)
    expect(esIpPrivada('169.254.10.1')).toBe(false)
    expect(esIpPrivada('100.64.0.1')).toBe(false)
    expect(esIpPrivada('8.8.8.8')).toBe(false)
    expect(esIpPrivada('192.168.1.300')).toBe(false)
    expect(esIpPrivada('fe80::1')).toBe(false)
  })

  it('prioriza Wi-Fi y Ethernet y excluye adaptadores virtuales, internos e IPv6', () => {
    const r = ipsLocales({
      'vEthernet (WSL)': [i('172.20.48.1')],
      'vEthernet (Default Switch)': [i('172.25.0.1')],
      'VirtualBox Host-Only Network': [i('192.168.56.1')],
      'VMware Network Adapter VMnet8': [i('192.168.200.1')],
      'Loopback Pseudo-Interface 1': [i('127.0.0.1', true)],
      Ethernet: [i('10.0.0.15'), i('fe80::abcd', false, 'IPv6')],
      'Wi-Fi': [i('192.168.1.34'), i('169.254.3.3')],
      'Conexión de red Bluetooth': [i('192.168.44.1')],
      docker0: [i('172.17.0.1')],
      Tailscale: [i('100.101.102.103')]
    })
    expect(r).toEqual(['192.168.1.34', '10.0.0.15'])
  })

  it('acepta nombres de Linux/macOS y family numérica', () => {
    expect(ipsLocales({ eth0: [i('192.168.0.9')], wlan0: [i('192.168.0.10', false, 4 as any)] })).toEqual(['192.168.0.10', '192.168.0.9'])
  })
})

describe('nombre del dispositivo', () => {
  it('lee modelo y navegador del User-Agent', () => {
    expect(nombreDesdeAgente('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1')).toBe('iPhone · Safari')
    expect(nombreDesdeAgente('Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36')).toBe('Android (SM-S918B) · Chrome')
    expect(nombreDesdeAgente('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36')).toBe('Android · Chrome')
    expect(nombreDesdeAgente(undefined)).toBe('Celular')
    expect(nombreDesdeAgente('<script>alert(1)</script>')).not.toMatch(/[<>]/)
  })
})

describe('Limitador', () => {
  it('limita por ventana deslizante', () => {
    let t = 0
    const l = new Limitador(2, 1000, () => t)
    expect(l.permitir('a')).toBe(true)
    expect(l.permitir('a')).toBe(true)
    expect(l.permitir('a')).toBe(false)
    expect(l.permitir('b')).toBe(true)
    t = 1001
    expect(l.permitir('a')).toBe(true)
  })
})
