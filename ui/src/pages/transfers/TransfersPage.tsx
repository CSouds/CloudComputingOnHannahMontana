import { useState, useSyncExternalStore } from 'react'
import {
  cancelQueuedTransfer, getTransferError, getTransfers, pauseQueue, retryTransfer, subscribeTransfers,
} from '../../services/transfers'
import { formatBytes } from '../../services/lan'
import RecentTransfers from './RecentTransfers'
import TransferQueue from './TransferQueue'
import '../files/Lan.css'

export default function TransfersPage() {
  const transfers = useSyncExternalStore(subscribeTransfers, getTransfers)
  const loadError = useSyncExternalStore(subscribeTransfers, getTransferError)
  const [error, setError] = useState<string | null>(null)
  const active = transfers?.jobs.find((job) => job.state === 'active')
  const unsuccessful = transfers?.jobs.filter((job) => job.state === 'failed' || job.state === 'canceled')

  async function run(command: () => Promise<unknown>) {
    setError(null)
    try {
      await command()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The transfer command failed.')
    }
  }

  return (
    <div className="lan-panel">
      {(error ?? loadError) && <p role="alert">{error ?? loadError}</p>}
      {transfers && (
        <section>
          <div className="lan-toolbar">
            <h2>Active transfer</h2>
            <button type="button" onClick={() => void run(() => pauseQueue(!transfers.paused))}>
              {transfers.paused ? 'Resume queue' : 'Pause queue'}
            </button>
          </div>
          {active ? (
            <div className="lan-toolbar">
              <strong>{active.name}</strong>
              <span>{active.source} → {active.destination}</span>
              <progress aria-label="Copy progress" value={active.total ? active.received : undefined} max={active.total || 1} />
              <span>{formatBytes(active.received)} / {formatBytes(active.total)}</span>
              <button type="button" onClick={() => void run(() => cancelQueuedTransfer(active.id))}>Cancel copy</button>
            </div>
          ) : <p>No active transfer.</p>}
        </section>
      )}
      <TransferQueue preview={false} />
      {!!unsuccessful?.length && (
        <section>
          <h2>Unsuccessful transfers</h2>
          <ul className="lan-list">
            {unsuccessful.map((job) => (
              <li key={job.id}>
                <strong>{job.name}</strong>
                <span>{job.error ?? 'Canceled'}</span>
                {job.state === 'failed' && <button type="button" onClick={() => void run(() => retryTransfer(job.id))}>Retry</button>}
              </li>
            ))}
          </ul>
        </section>
      )}
      <RecentTransfers preview={false} />
    </div>
  )
}
