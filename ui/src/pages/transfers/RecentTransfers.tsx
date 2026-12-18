import AppNotice from '../../layout/AppNotice'
import { useState, useSyncExternalStore } from 'react'
import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router'
import {
  clearTransfer, clearTransfers, completedTransfers, getTransferError, getTransfers, subscribeTransfers,
} from '../../services/transfers'
import RecentTransferItem from './RecentTransferItem'
import './RecentTransfers.css'

interface RecentTransfersProps {
  preview?: boolean
  onError?: (message: string | null) => void
}

// Home previews three completed copies; the history route can display the full service result.
export default function RecentTransfers({ preview = true, onError }: RecentTransfersProps) {
  const snapshot = useSyncExternalStore(subscribeTransfers, getTransfers)
  const loadError = useSyncExternalStore(subscribeTransfers, getTransferError)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set())
  const [clearingAll, setClearingAll] = useState(false)
  const items = snapshot ? completedTransfers(snapshot) : null

  const visibleItems = preview ? items?.slice(0, 3) : items
  const emptyMessage = snapshot?.jobs.length || snapshot?.paused
    ? 'No completed transfers yet'
    : 'No transfers yet'

  function reportError(message: string | null) {
    if (onError) onError(message)
    else setActionError(message)
  }

  async function handleClear(id: string) {
    reportError(null)
    setBusyIds((prev) => new Set(prev).add(id))
    try {
      await clearTransfer(id)
    } catch (err) {
      reportError(err instanceof Error ? err.message : 'Could not clear the transfer.')
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }
  }

  async function handleClearAll() {
    reportError(null)
    setClearingAll(true)
    try {
      await clearTransfers('completed')
    } catch (err) {
      reportError(err instanceof Error ? err.message : 'Could not clear transfer history.')
    } finally {
      setClearingAll(false)
    }
  }

  const notice = preview ? (actionError ?? loadError) : null

  return (
    <section className={`recent-transfers${preview ? '' : ' recent-transfers--history'}`} aria-label="Recent transfers">
      {notice && <AppNotice>{notice}</AppNotice>}
      {preview && items?.length === 0 ? (
        <p className="recent-transfers-empty">{emptyMessage}</p>
      ) : (
        <>
          <div className="recent-transfers-header">
            <h2>{preview ? 'Recent transfers' : 'Transfer history'}</h2>
            {preview ? (
              Boolean(items?.length) && (
                <Link className="recent-transfers-history-link" to="/transfers">
                  View history <ArrowRight size={18} aria-hidden="true" />
                </Link>
              )
            ) : (
              <button
                type="button"
                className="recent-transfers-clear"
                disabled={!items?.length || clearingAll}
                onClick={() => void handleClearAll()}
                aria-label="Clear all transfer history"
              >
                Clear all
              </button>
            )}
          </div>
          {!items && !loadError && <p className="recent-transfers-empty" role="status">Loading…</p>}
          {items?.length === 0 && <p className="recent-transfers-empty">{emptyMessage}</p>}
          {visibleItems && visibleItems.length > 0 && (
            <ul className="recent-transfers-list">
              {visibleItems.map((item) => (
                <RecentTransferItem
                  key={item.id}
                  item={item}
                  clearing={busyIds.has(item.id) || clearingAll}
                  onClear={() => void handleClear(item.id)}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
