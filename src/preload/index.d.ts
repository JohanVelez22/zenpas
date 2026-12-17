import type { ZenpasApi } from '../shared/types'
declare global {
  interface Window {
    zenpas: ZenpasApi
  }
}
export {}
