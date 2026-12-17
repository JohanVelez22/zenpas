// Sustituye al hook de voz real en el build de capturas (sin micrófono ni modelos Whisper).
export { useVozFalsa as useVoz } from '../src/renderer/src/mock/vozFalsa'
