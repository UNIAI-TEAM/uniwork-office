/**
 * Type shim for @genoffice/file-parse/xlsx-hidden, for the reason given in
 * file-parse.d.ts. Keep the signature in sync with packages/file-parse/src/xlsx-hidden.ts.
 */
/** whether a workbook may hide cells at all; marks or styles that cannot be read count */
export function mayHideCells(bytes: Uint8Array): Promise<boolean>
