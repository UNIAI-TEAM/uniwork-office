/** Minimal little-endian ELF64 header (x86-64 by default) for packaging fixtures. */
export function elf64Header(machine = 62): Buffer {
  const header = Buffer.alloc(64)
  Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]).copy(header)
  header.writeUInt16LE(machine, 18)
  return header
}
