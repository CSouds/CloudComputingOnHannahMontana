import AppNotice from '../../layout/AppNotice'
import { useState, useSyncExternalStore } from 'react'
import {
  cancelCopy, copyNext, getTransferError, getTransfers, pauseTransfers, retryTransfer, subscribeTransfers,
} from '../../services/transfers'
import { formatBytes } from '../../services/lan'
import RecentTransfers from './RecentTransfers'
import '../files/Lan.css'

export default function TransfersPage() {
  const transfers = useSyncExternalStore(subscribeTransfers, getTransfers)
  const loadError = useSyncExternalStore(subscribeTransfers, getTransferError)
  const [error, setError] = useState<string | null>(null)
  const active = transfers?.jobs.find((job) => job.state === 'active')
  const waiting = transfers?.jobs.filter((job) => job.state === 'queued') ?? []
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
      {(error ?? loadError) && <AppNotice>{error ?? loadError}</AppNotice>}
      <section className="lan-active">
        <div className="lan-toolbar">
          <h2>{transfers?.paused ? 'Transfers paused' : 'Active transfers'}</h2>
          <button
            type="button"
            disabled={!transfers?.paused && waiting.length <= 1}
            onClick={() => void run(() => pauseTransfers(!transfers?.paused))}
          >
            {transfers?.paused ? 'Resume' : 'Pause after current copy'}
          </button>
        </div>
        <ul className="lan-list">
          {!active && waiting.length === 0 && (
            <li className="lan-empty">No active or queued transfers.</li>
          )}
          {active && (
            <li>
              <strong>{active.name}</strong>
              <span>{active.source} → {active.destination}</span>
              <progress aria-label="Copy progress" value={active.total ? active.received : undefined} max={active.total || 1} />
              <span>{formatBytes(active.received)}{active.total > 0 && ' / ' + formatBytes(active.total)}</span>
              <button type="button" onClick={() => void run(() => cancelCopy(active.id))}>Cancel copy</button>
            </li>
          )}
          {waiting.map((job, index) => (
            <li key={job.id}>
              <strong>{job.name}</strong>
              <span>{job.source} → {job.destination}</span>
              <span>{active || index > 0 || transfers?.paused ? 'Waiting' : 'Starting…'}</span>
              {index > 0 && !transfers?.paused && (
                <button type="button" onClick={() => void run(() => copyNext(job.id))}>Copy next</button>
              )}
              <button type="button" onClick={() => void run(() => cancelCopy(job.id))}>Cancel</button>
            </li>
          ))}
        </ul>
      </section>
      <RecentTransfers preview={false} />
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
    </div>
  )
}
