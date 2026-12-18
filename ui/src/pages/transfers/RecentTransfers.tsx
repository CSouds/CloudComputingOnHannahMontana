import AppNotice from '../../layout/AppNotice'
import { useSyncExternalStore } from 'react'
import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router'
import { completedTransfers, getTransferError, getTransfers, subscribeTransfers } from '../../services/transfers'
import RecentTransferItem from './RecentTransferItem'
import './RecentTransfers.css'

// Home previews three completed copies; the history route can display the full service result.
export default function RecentTransfers({ preview = true }: { preview?: boolean }) {
  const snapshot = useSyncExternalStore(subscribeTransfers, getTransfers)
  const error = useSyncExternalStore(subscribeTransfers, getTransferError)
  const items = snapshot ? completedTransfers(snapshot) : null

  const visibleItems = preview ? items?.slice(0, 3) : items

  return (
    <section className={`recent-transfers${preview ? '' : ' recent-transfers--history'}`} aria-label="Recent transfers">
      {preview && error && <AppNotice>{error}</AppNotice>}
      {items?.length === 0 ? (
        <p className="recent-transfers-empty">
          {snapshot?.jobs.length || snapshot?.paused
            ? <>No completed transfers yet. <Link to="/transfers">View active transfers</Link>.</>
            : <>No transfers yet. <Link to="/files">Go to Files</Link> to start a transfer.</>}
        </p>
      ) : (
        <>
          <div className="recent-transfers-header">
            <h2>{preview ? 'Recent transfers' : 'Transfer history'}</h2>
            {preview && Boolean(items?.length) && (
              <Link className="recent-transfers-history-link" to="/transfers">
                View history <ArrowRight size={18} aria-hidden="true" />
              </Link>
            )}
          </div>
          {!items && !error && <p className="recent-transfers-empty" role="status">Loading recent transfers…</p>}
          {visibleItems && (
            <ul className="recent-transfers-list">
              {visibleItems.map((item) => <RecentTransferItem key={item.id} item={item} />)}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
