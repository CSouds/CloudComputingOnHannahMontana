import { ArrowLeftRight, UserRound } from 'lucide-react'
import { NavLink, Outlet, useLocation } from 'react-router'
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { getActiveTransfer, subscribeActiveTransfer } from '../services/transfers'
import type { FileClipboard } from '../services/files.types'
import { mainRoutes, settingsRoute } from '../routes'

// Keep device cards and transfer controls at their intended proportions when the main area shrinks.
const MIN_CONTENT_WIDTH = 760

// Keep the selected active file visible across page navigation.
export default function AppLayout() {
  const clipboard = useState<FileClipboard | null>(null)
  const activeTransfer = useSyncExternalStore(subscribeActiveTransfer, getActiveTransfer)
  const { pathname } = useLocation()
  const title = [...mainRoutes, settingsRoute].find((route) => route.path === pathname)?.title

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
  const scale = contentWidth === null ? 1 : Math.min(1, contentWidth / MIN_CONTENT_WIDTH)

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
        {activeTransfer && pathname !== '/transfers' && (
          <NavLink className="transfer-activity" to="/transfers">
            Copying {activeTransfer.name}
            {activeTransfer.total > 0 && ' · ' + Math.floor(100 * activeTransfer.received / activeTransfer.total) + '%'}
          </NavLink>
        )}
        {/* Reserve a consistent account entry point until account features are available. */}
        <button className="account-button" type="button" disabled aria-label="Account" title="Accounts coming soon">
          <UserRound size={20} aria-hidden="true" />
        </button>
      </header>

      <main className="main" ref={mainRef}>
        {/* CSS zoom keeps scaled content in normal flow so vertical scrolling matches its visible height. */}
        <div className="main-content" style={{
          zoom: scale,
          width: contentWidth === null ? undefined : Math.max(MIN_CONTENT_WIDTH, contentWidth),
        }}>
          <Outlet context={clipboard} />
        </div>
      </main>
    </div>
  )
}
