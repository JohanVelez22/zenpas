/**
 * Voces predeterminadas de ElevenLabs (las «premade»): sirven con cualquier clave, también la gratuita,
 * y hablan español con los modelos multilingües. Se muestran cuando la clave no puede listar las voces
 * de la cuenta (le falta el permiso voices_read).
 */
import type { VozCatalogo } from './types'

/** muestras fijas de ElevenLabs (storage.googleapis.com): para escucharlas sin clave ni créditos */
const MUESTRAS: Record<string, string> = {
  CwhRBWXzGAHq8TQ4Fs17: 'https://storage.googleapis.com/eleven-public-prod/premade/voices/CwhRBWXzGAHq8TQ4Fs17/f172f037-5e23-44ea-a08e-56ddb6447d5b.mp3',
  EXAVITQu4vr4xnSDxMaL: 'https://storage.googleapis.com/eleven-public-prod/premade/voices/EXAVITQu4vr4xnSDxMaL/57ab5344-ed96-46fc-b319-82dc1c89bf66.mp3',
  N2lVS1w4EtoT3dr4eOWO: 'https://storage.googleapis.com/eleven-public-prod/premade/voices/N2lVS1w4EtoT3dr4eOWO/ac833bd8-ffda-4938-9ebc-b0f99ca25481.mp3',
  SAz9YHcvj6GT2YYXdXww: 'https://storage.googleapis.com/eleven-public-prod/premade/voices/SAz9YHcvj6GT2YYXdXww/e6c95f0b-2227-491a-b3d7-2249240decb7.mp3',
  SOYHLrjzK2X1ezoPC6cr: 'https://storage.googleapis.com/eleven-public-prod/premade/voices/SOYHLrjzK2X1ezoPC6cr/86d178f6-f4b6-4e0e-85be-3de19f490794.mp3',
  TX3LPaxmHKxFdv7VOQHJ: 'https://storage.googleapis.com/eleven-public-prod/premade/voices/TX3LPaxmHKxFdv7VOQHJ/63148076-6363-42db-aea8-31424308b92c.mp3',
  Xb7hH8MSUJpSbSDYk0k2: 'https://storage.googleapis.com/eleven-public-prod/premade/voices/Xb7hH8MSUJpSbSDYk0k2/d10f7534-11f6-41fe-a012-2de1e482d336.mp3',
  XrExE9yKIg1WjnnlVkGX: 'https://storage.googleapis.com/eleven-public-prod/premade/voices/XrExE9yKIg1WjnnlVkGX/20291a6d-1e7f-45e4-9d85-a764997a2fdb.mp3',
  bIHbv24MWmeRgasZH58o: 'https://storage.googleapis.com/eleven-public-prod/premade/voices/bIHbv24MWmeRgasZH58o/9b17b1ba-98f6-4c6d-9da7-dc03a76bc50c.mp3',
  cgSgspJ2msm6clMCkdW9: 'https://storage.googleapis.com/eleven-public-prod/premade/voices/cgSgspJ2msm6clMCkdW9/56a97bf8-b69b-448f-846c-c3a11683d45a.mp3',
  cjVigY5qzO86Huf0OWal: 'https://storage.googleapis.com/eleven-public-prod/premade/voices/cjVigY5qzO86Huf0OWal/4d56a844-3fc5-4048-b8d9-daff582c2746.mp3',
  hpp4J3VqNfWAUOO0d1Us: 'https://storage.googleapis.com/eleven-public-prod/premade/voices/hpp4J3VqNfWAUOO0d1Us/dab0f5ba-3aa4-48a8-9fad-f138fea1126d.mp3',
  iP95p4xoKVk53GoZ742B: 'https://storage.googleapis.com/eleven-public-prod/premade/voices/iP95p4xoKVk53GoZ742B/3f4bde72-cc48-40dd-829f-57fbf906f4d7.mp3',
  pFZP5JQG7iQjIQuC4Bku: 'https://storage.googleapis.com/eleven-public-prod/premade/voices/pFZP5JQG7iQjIQuC4Bku/89b68b35-b3dd-4348-a84a-a3c13a3c2b30.mp3',
  pNInz6obpgDQGcFmaJgB: 'https://storage.googleapis.com/eleven-public-prod/premade/voices/pNInz6obpgDQGcFmaJgB/d6905d7a-dd26-4187-bfff-1bd3a5ea7cac.mp3',
  pqHfZKP75CvOlQylNhV4: 'https://storage.googleapis.com/eleven-public-prod/premade/voices/pqHfZKP75CvOlQylNhV4/d782b3ff-84ba-4029-848c-acf01285524d.mp3',
}

const v = (id: string, nombre: string, genero: 'female' | 'male' | 'neutral', estilo: string): VozCatalogo => ({
  id,
  nombre,
  genero,
  estilo,
  propia: true,
  predeterminada: true,
  ...(MUESTRAS[id] ? { muestra: MUESTRAS[id] } : {})
})

export const VOCES_PREDETERMINADAS_ELEVENLABS: VozCatalogo[] = [
  v('9BWtsMINqrJLrRacOk9x', 'Aria', 'female', 'expresiva'),
  v('EXAVITQu4vr4xnSDxMaL', 'Sarah', 'female', 'suave'),
  v('FGY2WhTYpPnrIDTdsKH5', 'Laura', 'female', 'animada'),
  v('Xb7hH8MSUJpSbSDYk0k2', 'Alice', 'female', 'segura'),
  v('XrExE9yKIg1WjnnlVkGX', 'Matilda', 'female', 'cercana'),
  v('cgSgspJ2msm6clMCkdW9', 'Jessica', 'female', 'expresiva'),
  v('pFZP5JQG7iQjIQuC4Bku', 'Lily', 'female', 'cálida'),
  v('XB0fDUnXU5powFXDhCwa', 'Charlotte', 'female', 'serena'),
  v('JBFqnCBsd6RMkjVDRZzb', 'George', 'male', 'cálida'),
  v('nPczCjzI2devNBz1zQrb', 'Brian', 'male', 'grave'),
  v('onwK4e9ZLuTAKqWW03F9', 'Daniel', 'male', 'firme, de presentador'),
  v('CwhRBWXzGAHq8TQ4Fs17', 'Roger', 'male', 'segura'),
  v('IKne3meq5aSn9XLyUdCD', 'Charlie', 'male', 'natural'),
  v('N2lVS1w4EtoT3dr4eOWO', 'Callum', 'male', 'intensa'),
  v('TX3LPaxmHKxFdv7VOQHJ', 'Liam', 'male', 'clara'),
  v('cjVigY5qzO86Huf0OWal', 'Eric', 'male', 'amable'),
  v('iP95p4xoKVk53GoZ742B', 'Chris', 'male', 'casual'),
  v('bIHbv24MWmeRgasZH58o', 'Will', 'male', 'amable'),
  v('pqHfZKP75CvOlQylNhV4', 'Bill', 'male', 'confiable'),
  v('SAz9YHcvj6GT2YYXdXww', 'River', 'neutral', 'relajada')
]
