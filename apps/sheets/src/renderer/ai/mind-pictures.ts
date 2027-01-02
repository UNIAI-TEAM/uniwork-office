/**
 * The pictures of a Mind turn in a workbook (UNI-3062). A picture Mind made arrives as its bytes in
 * a `data:` address. The operation takes a short file name in its place, so no card, step label or
 * picture name carries the bytes, and the apply reads them back. Only a call that went through
 * here, which is the Mind port's alone, is free of the earlier panel's allow list of addresses:
 * the server decides which address a turn may use.
 */
import type { AgentToolCall } from '@genoffice/agent-core'

export const MAX_MIND_PICTURE_BYTES = 20 * 1024 * 1024

export const MIND_PICTURE_REFUSAL = `Rejected — nothing was applied: a data: address in add_image must hold a PNG, JPEG, GIF or WebP picture in base64, of at most ${MAX_MIND_PICTURE_BYTES / (1024 * 1024)} MB.`

/** stands where the picture's bytes were */
export const HELD_PICTURE_SCHEME = 'mind-picture:'

const DATA_PICTURE = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/
const MAX_BASE64_CHARS = Math.ceil(MAX_MIND_PICTURE_BYTES / 3) * 4

/** the bytes by the name that stands for them, and the other way round */
const held = new Map<string, string>()
const names = new Map<string, string>()
const mindCalls = new WeakSet<AgentToolCall>()

export const isMindCall = (call: AgentToolCall): boolean => mindCalls.has(call)

/** the `data:` address a held name stands for */
export const heldPicture = (path: string): string | undefined => held.get(path)

function hold(url: string): string | null {
  const known = names.get(url)
  if (known) return known
  const kind = DATA_PICTURE.exec(url)?.[1]
  if (!kind || url.length - url.indexOf(',') - 1 > MAX_BASE64_CHARS) return null
  // WebP is redrawn as PNG when it is applied
  const ext = kind === 'jpeg' ? 'jpg' : kind === 'gif' ? 'gif' : 'png'
  const name = `${HELD_PICTURE_SCHEME}/picture-${held.size + 1}.${ext}`
  held.set(name, url)
  names.set(url, name)
  return name
}

/**
 * `call` as Mind's port hands it to the tools: marked as Mind's, its `data:` pictures held. Null
 * when one of them is not a picture the workbook may take.
 */
export function asMindCall(call: AgentToolCall): AgentToolCall | null {
  let refused = false
  const operations = call.input.operations
  const input =
    call.name !== 'propose_operations' || !Array.isArray(operations)
      ? call.input
      : {
          ...call.input,
          operations: operations.map((op: unknown) => {
            const { op: kind, path } = (op ?? {}) as { op?: unknown; path?: unknown }
            if (kind !== 'add_image' || typeof path !== 'string' || !path.startsWith('data:'))
              return op
            const name = hold(path)
            if (!name) refused = true
            return { ...(op as object), path: name ?? path }
          }),
        }
  if (refused) return null
  const mine = { ...call, input }
  mindCalls.add(mine)
  return mine
}
