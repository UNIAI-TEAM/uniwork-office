import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

// Target only the pinned web header. Other consumers keep their own hooks.
export function nativePageHeaderPlugin(view, stage) {
  const header = join(view, 'documents/document-page-header.tsx').replaceAll('\\', '/')
  const hook = join(stage, 'page-header-context.tsx').replaceAll('\\', '/')
  const bytes = readFileSync(header)
  const gid = createHash('sha1')
    .update('blob ' + bytes.length + '\0')
    .update(bytes)
    .digest('hex')
  if (gid !== 'cd614eb5834402e677ac7a5e6e87dce8e1aac31a')
    throw Error('Unexpected web page header blob')
  return {
    name: 'native-page-header',
    enforce: 'pre',
    resolveId(id, importer) {
      if (id === '@uniwork/views/documents/document-page-header') return header
      if (
        importer?.replaceAll('\\', '/') === header.replaceAll('\\', '/') &&
        [
          '@uniwork/core/workspaces',
          '@uniwork/core/documents/hooks-sharing',
          './use-document-page-metadata',
        ].includes(id)
      )
        return hook
    },
  }
}
