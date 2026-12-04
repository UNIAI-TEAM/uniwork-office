import { NEW_PICTURE_TOKEN_PREFIX, type NewImage } from '@genoffice/docx-engine'

/** inline picture formats pmDocToSavePlan can rebuild into the docx (see imageFromProtectedAttrs) */
export const PERSISTABLE_IMAGE_URL = /^data:image\/(?:png|jpeg|gif);base64,/

export function readImageDataUrl(blob: Blob, mime = blob.type): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => {
      const payload = typeof reader.result === 'string' ? reader.result.split(',')[1] : undefined
      resolve(payload ? `data:${mime};base64,${payload}` : null)
    }
    reader.onerror = reader.onabort = () => resolve(null)
    reader.readAsDataURL(blob)
  })
}

export async function imageSizeOf(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight })
    img.onerror = () => reject(new Error('Failed to read image'))
    img.src = dataUrl
  })
}

export function newPictureBytes(
  dataUrl: string,
): { base64: string; mime: NewImage['mime'] } | null {
  const m = /^data:(image\/(?:png|jpeg|gif));base64,(.+)$/s.exec(dataUrl)
  return m ? { base64: m[2], mime: m[1] as NewImage['mime'] } : null
}

const PICTURE_TOKEN_EMBED = new RegExp(`r:embed="(${NEW_PICTURE_TOKEN_PREFIX}[0-9]+)"`)

export const embeddedPictureToken = (xml: string) =>
  xml.includes(NEW_PICTURE_TOKEN_PREFIX) ? PICTURE_TOKEN_EMBED.exec(xml)?.[1] : undefined
