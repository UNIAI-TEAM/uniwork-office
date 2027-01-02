/** [chip label, composer prefill]: blank page → design something new; page with content → rework it */
export const GENERATE_STARTERS = [
  ['aiStarterLanding', 'aiStarterLandingPrompt'],
  ['aiStarterReport', 'aiStarterReportPrompt'],
  ['aiStarterPoster', 'aiStarterPosterPrompt'],
  ['aiStarterWorkspace', 'aiStarterWorkspacePrompt'],
] as const
export const WRITE_STARTERS = [
  ['aiStarterArticle', 'aiStarterArticlePrompt'],
  ['aiStarterAnnouncement', 'aiStarterAnnouncementPrompt'],
  ['aiStarterGuide', 'aiStarterGuidePrompt'],
] as const
export const EDIT_STARTERS = [
  ['aiStarterExtractBrief', 'aiStarterExtractBriefPrompt'],
  ['aiStarterRecolor', 'aiStarterRecolorPrompt'],
  ['aiStarterUnify', 'aiStarterUnifyPrompt'],
] as const
