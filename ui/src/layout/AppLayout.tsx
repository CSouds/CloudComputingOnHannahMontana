import { ArrowLeftRight, UserRound } from 'lucide-react'
import { NavLink, Outlet, useLocation } from 'react-router'
import { useLayoutEffect, useRef, useState } from 'react'
import { NoticeTarget } from './AppNotice'
import TransferDock from './TransferDock'
import RegisterButton from './RegisterButton'
import type { FileClipboard } from '../services/files.types'
import { mainRoutes, settingsRoute } from '../routes'

// Keep device cards and transfer controls at their intended proportions when the main area shrinks.
const MIN_CONTENT_WIDTH = 760

// Keep the private file clipboard alive across page navigation.
export default function AppLayout() {
  const clipboard = useState<FileClipboard | null>(null)
  const [noticeTarget, setNoticeTarget] = useState<HTMLDivElement | null>(null)
  const { pathname } = useLocation()
  const title = [...mainRoutes, settingsRoute].find((route) => route.path === pathname)?.title
  // Files lays itself out responsively (stacked panes, fewer columns) instead of zooming out.
  const minWidth = pathname === '/files' ? 0 : MIN_CONTENT_WIDTH

  // Measure only the available content width so scaling cannot feed back into its own measurement.
  const mainRef = useRef<HTMLElement>(null)
  const [contentWidth, setContentWidth] = useState<number | null>(null)
  useLayoutEffect(() => {
    const main = mainRef.current
    if (!main) return
    const observer = new ResizeObserver(([entry]) => setContentWidth(entry.contentRect.width))
    observer.observe(main)
    return () => observer.disconnect()
  }, [])
  const scale = contentWidth === null || minWidth === 0 ? 1 : Math.min(1, contentWidth / minWidth)

  return (
    <div className="app">
      <aside className="sidebar">
        {/* Same height as the top bar, so the app name sits level with the page title. */}
        <div className="sidebar-brand">
          <ArrowLeftRight className="sidebar-brand-icon" size={22} aria-hidden="true" />
          Cross-Device
        </div>
        <nav className="sidebar-nav">
          {mainRoutes.map(({ path, title, icon: Icon }) => (
            <NavLink key={path} to={path} end>
              <Icon size={20} aria-hidden="true" />
              {title}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-footer">
          <NavLink to={settingsRoute.path}>
            <settingsRoute.icon size={20} aria-hidden="true" />
            {settingsRoute.title}
          </NavLink>
        </div>
      </aside>

      <header className="topbar">
        <h1>{title}</h1>
        <div className="topbar-actions">
          <RegisterButton />
          {/* Reserve a consistent account entry point until account features are available. */}
          <button className="account-button" type="button" disabled aria-label="Account" title="Accounts coming soon">
            <UserRound size={20} aria-hidden="true" />
          </button>
        </div>
      </header>

      <main className="main" ref={mainRef}>
        {/* CSS zoom keeps scaled content in normal flow so vertical scrolling matches its visible height. */}
        <div className="main-content" style={{
          zoom: scale,
          width: contentWidth === null ? undefined : Math.max(minWidth, contentWidth),
        }}>
          <NoticeTarget.Provider value={noticeTarget}>
            <Outlet context={clipboard} />
          </NoticeTarget.Provider>
        </div>
      </main>

      <div className="bottom-dock">
        <div className="app-notices" ref={setNoticeTarget} />
        <TransferDock showBars={pathname !== '/transfers'} />
      </div>
    </div>
  )
}
