/**
 * Browser `Buffer` for the pptx engine/ops/render closure (Slides web frame, GO-B5).
 *
 * The engine parses and patches XML through Buffer.from / alloc / concat and
 * `buf.toString('utf8' | 'base64')`; the web build (../vite-web.ts) injects this module for
 * the free `Buffer` identifier in those packages only, so nothing else in the bundle sees a
 * Node-looking global. Precedent: dev-uniwork packages/office-upstream/shims/pptx-renderer/
 * buffer.ts (G3); base64 decoding is Buffer-lenient (skips foreign characters, accepts the
 * URL-safe alphabet) through the session core's helper. It extends Uint8Array, so values
 * interoperate with jszip and TextEncoder without copying.
 */
import { base64ToBytes, bytesToBase64 } from '../../../../apps/slides/src/session/bytes'

const UTF8_ENCODER = new TextEncoder()
const UTF8_DECODER = new TextDecoder('utf-8', { ignoreBOM: true })

function bytesFromHex(text: string): Uint8Array {
  const out = new Uint8Array(text.length >> 1)
  for (let i = 0; i < out.length; i += 1) out[i] = Number.parseInt(text.slice(i * 2, i * 2 + 2), 16)
  return out
}

function bytesFromBinary(text: string): Uint8Array {
  const out = new Uint8Array(text.length)
  for (let i = 0; i < out.length; i += 1) out[i] = text.charCodeAt(i) & 0xff
  return out
}

function isUtf8(encoding: string | undefined): boolean {
  return !encoding || encoding === 'utf8' || encoding === 'utf-8'
}

/** where `value` (a byte, a string's UTF-8 bytes or a byte sequence) first or last starts; -1: nowhere */
function search(
  bytes: Uint8Array,
  value: number | string | Uint8Array,
  from: number,
  step: 1 | -1,
): number {
  const needle =
    typeof value === 'number'
      ? Uint8Array.of(value & 0xff)
      : typeof value === 'string'
        ? UTF8_ENCODER.encode(value)
        : value
  const last = bytes.length - needle.length
  let at = from < 0 ? bytes.length + from : from
  at = step === 1 ? Math.max(0, at) : Math.min(last, at)
  for (; at >= 0 && at <= last; at += step) {
    let i = 0
    while (i < needle.length && bytes[at + i] === needle[i]) i += 1
    if (i === needle.length) return at
  }
  return -1
}

export class BrowserBuffer extends Uint8Array {
  override toString(encoding?: string, start?: number, end?: number): string {
    if (start !== undefined || end !== undefined) {
      return (this.subarray(start ?? 0, end) as BrowserBuffer).toString(encoding)
    }
    if (encoding === 'hex') {
      let out = ''
      for (const byte of this) out += byte.toString(16).padStart(2, '0')
      return out
    }
    if (encoding === 'base64') return bytesToBase64(this)
    if (encoding === 'ascii' || encoding === 'binary' || encoding === 'latin1') {
      let out = ''
      for (let i = 0; i < this.length; i += 0x8000)
        out += String.fromCharCode(...this.subarray(i, i + 0x8000))
      return out
    }
    return UTF8_DECODER.decode(this)
  }

  equals(other: Uint8Array): boolean {
    if (other.length !== this.length) return false
    for (let i = 0; i < this.length; i += 1) if (this[i] !== other[i]) return false
    return true
  }

  /** write a string at `offset` (utf8 / ascii / latin1 / hex / base64); returns bytes written */
  write(text: string, offset = 0, encoding?: string): number {
    const bytes = from(text, encoding)
    const n = Math.min(bytes.length, this.length - offset)
    this.set(bytes.subarray(0, n), offset)
    return n
  }

  override indexOf(value: number | string | Uint8Array, from = 0): number {
    return search(this, value, from, 1)
  }

  override lastIndexOf(value: number | string | Uint8Array, from = this.length - 1): number {
    return search(this, value, from, -1)
  }

  override includes(value: number | string | Uint8Array, from = 0): boolean {
    return search(this, value, from, 1) >= 0
  }

  readUInt16LE(offset = 0): number {
    return this.at16(offset, true)
  }

  readUInt16BE(offset = 0): number {
    return this.at16(offset, false)
  }

  readUInt32LE(offset = 0): number {
    return this.at32(offset, true)
  }

  readUInt32BE(offset = 0): number {
    return this.at32(offset, false)
  }

  private at16(offset: number, little: boolean): number {
    return this.view(offset, 2).getUint16(0, little)
  }

  private at32(offset: number, little: boolean): number {
    return this.view(offset, 4).getUint32(0, little)
  }

  /** `size` bytes at `offset`, refusing a read past the end as Node does */
  private view(offset: number, size: number): DataView {
    if (offset < 0 || offset + size > this.length) throw new RangeError('Buffer shim: out of range')
    return new DataView(this.buffer, this.byteOffset + offset, size)
  }

  writeUInt32BE(value: number, offset = 0): number {
    this[offset] = (value >>> 24) & 0xff
    this[offset + 1] = (value >>> 16) & 0xff
    this[offset + 2] = (value >>> 8) & 0xff
    this[offset + 3] = value & 0xff
    return offset + 4
  }
}

function from(
  value: string | ArrayLike<number> | ArrayBuffer | Uint8Array,
  encoding?: string | number,
  length?: number,
): BrowserBuffer {
  if (typeof value === 'string') {
    if (typeof encoding === 'number') throw new Error('Buffer shim: a string takes an encoding')
    if (encoding === 'base64' || encoding === 'base64url')
      return new BrowserBuffer(base64ToBytes(value))
    if (encoding === 'hex') return new BrowserBuffer(bytesFromHex(value))
    if (encoding === 'ascii' || encoding === 'binary' || encoding === 'latin1')
      return new BrowserBuffer(bytesFromBinary(value))
    if (!isUtf8(encoding) && encoding !== '') throw new Error(`Buffer shim: encoding ${encoding}`)
    return new BrowserBuffer(UTF8_ENCODER.encode(value))
  }
  // Buffer.from(arrayBuffer | view) copies, like Node for views and arrays
  if (value instanceof ArrayBuffer) {
    const offset = typeof encoding === 'number' ? encoding : 0
    return new BrowserBuffer(new Uint8Array(value, offset, length).slice())
  }
  if (ArrayBuffer.isView(value))
    return new BrowserBuffer(
      new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice(),
    )
  return new BrowserBuffer(Array.from(value))
}

function alloc(size: number, fill = 0): BrowserBuffer {
  const buffer = new BrowserBuffer(size)
  if (fill !== 0) buffer.fill(fill)
  return buffer
}

function concat(chunks: readonly Uint8Array[], totalLength?: number): BrowserBuffer {
  const length = totalLength ?? chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)
  const buffer = new BrowserBuffer(length)
  let offset = 0
  for (const chunk of chunks) {
    if (offset >= length) break
    buffer.set(chunk.subarray(0, length - offset), offset)
    offset += chunk.byteLength
  }
  return buffer
}

function isBuffer(value: unknown): boolean {
  return value instanceof BrowserBuffer
}

function byteLength(value: string | Uint8Array): number {
  return typeof value === 'string' ? UTF8_ENCODER.encode(value).length : value.byteLength
}

export const Buffer = Object.assign(BrowserBuffer, { from, alloc, concat, isBuffer, byteLength })
