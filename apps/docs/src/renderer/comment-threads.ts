import type { CommentInfo } from '@genoffice/docx-engine'

/** Look up direct replies in file order without rescanning every card for each thread. */
export function indexCommentReplies(comments: readonly CommentInfo[]) {
  const byParent = new Map<string, CommentInfo[]>()
  for (const comment of comments) {
    if (comment.parentId === undefined) continue
    const replies = byParent.get(comment.parentId)
    if (replies) replies.push(comment)
    else byParent.set(comment.parentId, [comment])
  }
  return (id: string): readonly CommentInfo[] => byParent.get(id) ?? []
}
