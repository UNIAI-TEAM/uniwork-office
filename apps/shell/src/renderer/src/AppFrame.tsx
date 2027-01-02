import { useEffect, useState } from 'react'
import { DiscussionPanel } from './DiscussionPanel'
import { Home } from './Home'
import { useAskUniShortcut } from './askuni-entry'
import { Onboarding } from './Onboarding'
import { TabBar } from './TabBar'
import { UniworkLockHost } from './UniworkLockPanel'
import { FolderBatchEndHost } from './uniwork-share/FolderBatchEndHost'
import { WorkbenchAccountGate } from './WorkbenchAccountGate'

interface AppFrameProps {
  /** resolved before first paint (main.tsx) so home never flashes under the overlay */
  initialOnboardingSeen: boolean
}

export function AppFrame({ initialOnboardingSeen }: AppFrameProps) {
  const [homeActive, setHomeActive] = useState(true)
  const [showOnboarding, setShowOnboarding] = useState(!initialOnboardingSeen)
  useAskUniShortcut()

  useEffect(() => {
    const applyTabs = (tabs: Awaited<ReturnType<typeof window.aiOfficeTabs.list>>) => {
      const active = tabs.find((tab) => tab.active)
      setHomeActive(!active || active.kind === 'home')
    }
    void window.aiOfficeTabs.list().then(applyTabs)
    return window.aiOfficeTabs.onChanged(applyTabs)
  }, [])

  // The update card is a window of its own and would land on top of the
  // guide; the main process keeps it back for as long as the guide is on
  // screen, and brings it out once the guide is finished or skipped.
  const onboardingOnScreen = showOnboarding && homeActive
  useEffect(() => {
    void window.aiOffice.setOnboardingOnScreen?.(onboardingOnScreen)
  }, [onboardingOnScreen])

  const finishOnboarding = async (): Promise<boolean> => {
    try {
      const persisted = await window.aiOffice.setOnboardingSeen()
      if (!persisted) return false
      setShowOnboarding(false)
      return true
    } catch {
      return false
    }
  }

  return (
    <div className="app-frame">
      <TabBar />
      {/* docs/sheets tabs render as WebContentsView children of this window, positioned
       * by the main process to cover this area — only Home paints its own content here. */}
      <div className="app-frame-content" style={{ visibility: homeActive ? 'visible' : 'hidden' }}>
        {/* S11: a working copy refused by the newer-store guard replaces the content area
         * until closed; the host makes the Home subtree inert while its panel is shown */}
        <UniworkLockHost homeActive={homeActive}>
          {/* Home shows the signed-in account's My AI and workbench data only */}
          <WorkbenchAccountGate>
            <Home active={homeActive} />
          </WorkbenchAccountGate>
        </UniworkLockHost>
      </div>
      {/* S13: main narrows the active editor view by this width, so the panel draws in the strip it frees */}
      <DiscussionPanel />
      {/* editor WebContentsViews paint above ALL shell DOM, so the overlay only
       * renders while the home tab is active — it comes back when home does */}
      {showOnboarding && homeActive && <Onboarding onDone={finishOnboarding} />}
      {/* UNI-2244: a folder access run's end is told here, outside the Home subtree: switching
       * area or workspace unmounts the Documents screens, and the end must outlive them */}
      <FolderBatchEndHost />
    </div>
  )
}
