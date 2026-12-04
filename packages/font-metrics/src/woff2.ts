/**
 * WOFF2 -> sfnt for metrics reads only. The table stream is one brotli block; the
 * untransformed tables (cmap, head, hhea, hmtx without the lsb transform, ...) come
 * out byte-identical, so a table directory over them serves the advance reader.
 * Transformed glyf / loca / hmtx are left out: outlines are not needed here, and a
 * transformed hmtx means the face has no plain advances to read.
 */
import { constants } from 'node:buffer'
import { brotliDecompressSync } from 'node:zlib'

const KNOWN_TAGS = (
  'cmap head hhea hmtx maxp name OS/2 post cvt  fpgm glyf loca prep CFF  VORG EBDT EBLC gasp ' +
  'hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL ' +
  'SVG  sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx ' +
  'opbd prop trak Zapf Silf Glat Gloc Feat Sill'
)
  .match(/.{4}(?: |$)/g)!
  .map((t) => t.slice(0, 4))

const WOFF2_SIGNATURE = 0x774f4632 // 'wOF2'
const TTC_FLAVOR = 0x74746366 // 'ttcf'

export function isWoff2(buf: Buffer): boolean {
  return buf.length >= 48 && buf.readUInt32BE(0) === WOFF2_SIGNATURE
}

/** sfnt bytes holding the untransformed tables of a single-face WOFF2; null when not one */
export function woff2ToSfnt(data: Buffer): Buffer | null {
  if (!isWoff2(data)) return null
  const flavor = data.readUInt32BE(4)
  if (flavor === TTC_FLAVOR) return null
  const numTables = data.readUInt16BE(12)
  const compressedSize = data.readUInt32BE(20)
  let pos = 48
  let streamBytes = 0
  const readLength = (): number | null => {
    let value = 0
    for (let i = 0; i < 5; i++) {
      const byte = data[pos++]
      if (byte === undefined || (i === 0 && byte === 0x80) || value > 0x01ffffff) return null
      value = value * 128 + (byte & 0x7f)
      if ((byte & 0x80) === 0) return value
    }
    return null
  }
  const entries: Array<{ tag: string; len: number; transformed: boolean }> = []
  for (let t = 0; t < numTables; t++) {
    const flags = data[pos++]
    if (flags === undefined) return null
    let tag: string
    if ((flags & 0x3f) === 63) {
      if (pos + 4 > data.length) return null
      tag = data.toString('latin1', pos, pos + 4)
      pos += 4
    } else tag = KNOWN_TAGS[flags & 0x3f]!
    const version = flags >> 6
    const transformed = tag === 'glyf' || tag === 'loca' ? version === 0 : version !== 0
    const original = readLength()
    if (original === null) return null
    const len = transformed ? readLength() : original
    if (len === null || streamBytes + len > constants.MAX_LENGTH) return null
    streamBytes += len
    entries.push({ tag, len, transformed })
  }
  if (pos + compressedSize > data.length) return null
  let stream: Buffer
  try {
    stream = brotliDecompressSync(data.subarray(pos, pos + compressedSize), {
      maxOutputLength: Math.max(1, streamBytes),
    })
  } catch {
    return null
  }
  if (stream.length !== streamBytes) return null
  const kept: Array<{ tag: string; bytes: Buffer }> = []
  let off = 0
  for (const e of entries) {
    if (!e.transformed) kept.push({ tag: e.tag, bytes: stream.subarray(off, off + e.len) })
    off += e.len
  }
  if (!kept.length) return null
  kept.sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0))
  const dirSize = 12 + 16 * kept.length
  let total = dirSize
  const alignedSize = (n: number) => Math.ceil(n / 4) * 4
  for (const k of kept) total += alignedSize(k.bytes.length)
  // sfnt table offsets and the WOFF2 uncompressed sfnt size are uint32.
  if (total > Math.min(constants.MAX_LENGTH, 0xffffffff)) return null
  const out = Buffer.alloc(total)
  out.writeUInt32BE(flavor, 0)
  out.writeUInt16BE(kept.length, 4)
  let at = dirSize
  kept.forEach((k, i) => {
    out.write(k.tag, 12 + 16 * i, 4, 'latin1')
    out.writeUInt32BE(at, 12 + 16 * i + 8)
    out.writeUInt32BE(k.bytes.length, 12 + 16 * i + 12)
    k.bytes.copy(out, at)
    at += alignedSize(k.bytes.length)
  })
  return out
}
