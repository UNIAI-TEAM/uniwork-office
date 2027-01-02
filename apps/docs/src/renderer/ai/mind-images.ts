/**
 * The picture rule of a Mind turn (UNI-3062), in the place of the earlier panel's allow list. The
 * server decides which address a turn may use, so no list of addresses is kept here; and a picture
 * Mind made arrives as its bytes in a `data:` address, which only this rule lets the tools read.
 */
import type { ImageUrlRegistry } from '@genoffice/agent-core'

export const MAX_MIND_PICTURE_BYTES = 20 * 1024 * 1024

export const MIND_PICTURE_REFUSAL = `This picture was not accepted: a data: address must hold a PNG, JPEG, GIF or WebP picture in base64, of at most ${MAX_MIND_PICTURE_BYTES / (1024 * 1024)} MB. Nothing was inserted.`

const DATA_PICTURE = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/
const MAX_BASE64_CHARS = Math.ceil(MAX_MIND_PICTURE_BYTES / 3) * 4

export interface MindImageUrls extends ImageUrlRegistry {
  readonly mind: true
}

export function createMindImageUrls(): MindImageUrls {
  const check = (url: string): string | null => {
    if (!url.startsWith('data:')) return null
    const base64Chars = url.length - url.indexOf(',') - 1
    return base64Chars <= MAX_BASE64_CHARS && DATA_PICTURE.test(url) ? null : MIND_PICTURE_REFUSAL
  }
  return {
    mind: true,
    beginRun: () => {},
    register: () => {},
    isAllowed: (url) => check(url) === null,
    check,
  }
}

/** whether the tools run under a Mind turn, where `insert_image` may take a `data:` address */
export const isMindImageUrls = (urls: ImageUrlRegistry | undefined): boolean =>
  !!urls && 'mind' in urls
