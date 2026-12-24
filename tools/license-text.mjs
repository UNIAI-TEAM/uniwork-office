import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const LICENSE_FILE = /^(LICENSE|LICENCE|COPYING)([.-]|$)/i

export function licenseText(name, dir) {
  if (name === 'electron' && existsSync(join(dir, 'dist/LICENSE'))) {
    return readFileSync(join(dir, 'dist/LICENSE'), 'utf8').trim()
  }
  const files = readdirSync(dir)
    .filter((file) => LICENSE_FILE.test(file) && statSync(join(dir, file)).isFile())
    .sort((a, b) => a.localeCompare(b, 'en'))
  // The fetch implementation has its own attribution, distinct from Undici's.
  if (name === 'undici' && existsSync(join(dir, 'lib/web/fetch/LICENSE'))) {
    files.push('lib/web/fetch/LICENSE')
  }
  const texts = files.map((file) => readFileSync(join(dir, file), 'utf8').trim()).filter(Boolean)
  const unique = [...new Set(texts)]
  return unique.length > 0 ? unique.join('\n\n') : null
}
