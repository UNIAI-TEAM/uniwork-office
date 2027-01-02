/**
 * The Office file an embedded object of a workbook holds. Only the 2007 formats,
 * which Office stores as a part of their own: reading what sits inside an OLE
 * compound file (97-2003 files, PDFs, packaged files of any type) needs a reader
 * this suite does not carry.
 */
export interface EmbeddedFile {
  /** a safe name of its own for the copy, no folder */
  fileName: string
  data: Uint8Array
  /** out of a Package object: a file of any type, under the name it came with */
  packaged: boolean
}

const OOXML_NAMES: Record<string, string> = {
  docx: 'Document',
  docm: 'Document',
  dotx: 'Document',
  xlsx: 'Worksheet',
  xlsm: 'Worksheet',
  xlsb: 'Worksheet',
  xltx: 'Worksheet',
  pptx: 'Presentation',
  pptm: 'Presentation',
  ppsx: 'Presentation',
  potx: 'Presentation',
}

const isZip = (bytes: Uint8Array): boolean =>
  bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4

/** The file in the part `partName`; null when the part is not an Office file. */
export function readEmbeddedFile(
  partName: string,
  _progId: string,
  bytes: Uint8Array,
  maxBytes: number,
): EmbeddedFile | null {
  if (bytes.length > maxBytes || !isZip(bytes)) return null
  const ext = /\.([a-z0-9]+)$/i.exec(partName)?.[1]?.toLowerCase() ?? ''
  const name = OOXML_NAMES[ext]
  return name ? { fileName: `${name}.${ext}`, data: bytes, packaged: false } : null
}
