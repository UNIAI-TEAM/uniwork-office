/** What the gates enforce; `DEFAULT_ZIP_LIMITS` is the default policy. */
export interface ZipLimits {
  maxParts: number
  maxPartBytes: number
  maxTotalBytes: number
}

/** Part-count / per-part / total caps shared by the docx and pptx engines. */
export const DEFAULT_ZIP_LIMITS = {
  maxParts: 10000,
  maxPartBytes: 512 * 1024 * 1024,
  maxTotalBytes: 1.5 * 1024 * 1024 * 1024,
} as const

/** The presentation engine has its own policy object, with the same defaults as Word. */
export const PPTX_ZIP_LIMITS = { ...DEFAULT_ZIP_LIMITS } as const

/** Shared with the CLI's pre-open check so both layers accept the same files. */
export const XLSX_ZIP_LIMITS = {
  maxParts: 10_000,
  maxPartBytes: 256 * 1024 * 1024,
  maxTotalBytes: 256 * 1024 * 1024,
} as const
