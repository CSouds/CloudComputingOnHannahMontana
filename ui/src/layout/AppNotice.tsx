import { createContext, useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export const NoticeTarget = createContext<HTMLDivElement | null>(null)

// Render page errors in the existing header so showing one never reflows a list.
export default function AppNotice({ children }: { children: ReactNode }) {
  const target = useContext(NoticeTarget)
  return target && children ? createPortal(<div role="alert">{children}</div>, target) : null
}
