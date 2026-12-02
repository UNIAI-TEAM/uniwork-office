import { useQuery } from '@tanstack/react-query'
import { MentionCandidateSchema } from '@uniwork/core/types/document-access'
// Only the editor's three web data dependencies differ between the two hosts.
// The React editor, its extensions, the mention picker and image views remain shared.
export function useCurrentMember(wsId: string) {
  const role = useQuery({
    queryKey: ['note-member', wsId],
    queryFn: () => window.uniNote.membership(),
  })
  return { role: role.data ?? null }
}
export function useDocumentAsset(wsId: string, documentId: string, assetId: string | null) {
  return useQuery({
    queryKey: ['note-asset', wsId, documentId, assetId],
    enabled: !!assetId,
    queryFn: async () => {
      const { bytes, mime } = await window.uniNote.asset(assetId)
      return new Blob([bytes], { type: mime })
    },
  })
}
export async function listDocumentMentionCandidates(
  _id: string,
  query: { q?: string; include?: string } = {},
) {
  const raw = await window.uniNote.mentions(query.q ?? '', query.include === 'no_access')
  return raw.flatMap((row) => {
    const parsed = MentionCandidateSchema.safeParse(row)
    return parsed.success ? [parsed.data] : []
  })
}
