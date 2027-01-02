import type { UniworkDocsService } from '../src/main/uniwork-docs/service'

/**
 * UNI-3045: a service called the way a screen calls it: each write carries who is signed in and
 * which organization is selected as the call is made. For suites about something else; the check
 * itself is held by uniwork-docs-write-owner.test.ts.
 */
export function asPressed<T extends UniworkDocsService>(service: T): T {
  const { deps } = service as unknown as {
    deps: {
      identity(): { accountId: string } | null
      selectedOrg?: () => { id: string } | null
    }
  }
  const owner = () => ({
    accountId: deps.identity()?.accountId,
    organizationId: deps.selectedOrg?.()?.id,
  })
  const calls = service as unknown as Record<string, (...args: unknown[]) => unknown>
  for (const name of [
    'createFolder',
    'moveDocument',
    'createDocument',
    'createPage',
    'uploadDocument',
    'copyDocument',
    'firstSave',
  ]) {
    const call = calls[name]!.bind(service)
    calls[name] = (input) => call({ ...owner(), ...(input as object) })
  }
  const rename = calls.renameDocument!.bind(service)
  calls.renameDocument = (id, title, options) =>
    rename(id, title, { ...owner(), ...(options as object | undefined) })
  return service
}
