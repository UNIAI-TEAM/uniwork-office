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
