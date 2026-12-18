import { ArrowLeftRight, FolderOpen, X } from 'lucide-react'
import { Link } from 'react-router'
import { useState, useSyncExternalStore } from 'react'
import AppNotice from '../../layout/AppNotice'
import TransferBarCard from '../../layout/TransferBarCard'
import '../../layout/TransferDock.css'
import {
  cancelCopy, clearTransfer, clearTransfers, copyNext, getTransferError, getTransfers,
  pauseTransfers, retryTransfer, subscribeTransfers,
} from '../../services/transfers'
import RecentTransfers from './RecentTransfers'
import '../files/Lan.css'

export default function TransfersPage() {
  const transfers = useSyncExternalStore(subscribeTransfers, getTransfers)
  const loadError = useSyncExternalStore(subscribeTransfers, getTransferError)
  const [error, setError] = useState<string | null>(null)
  const [clearingAllUnsuccessful, setClearingAllUnsuccessful] = useState(false)
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set())
  // Outgoing and incoming copies can run at the same time, so show every active job.
  const actives = transfers?.jobs.filter((job) => job.state === 'active') ?? []
  const waiting = transfers?.jobs.filter((job) => job.state === 'queued') ?? []
  const sending = actives.some((job) => job.direction !== 'incoming')
  const unsuccessful = transfers?.jobs.filter((job) => job.state === 'failed' || job.state === 'canceled')

  async function run(command: () => Promise<unknown>) {
    setError(null)
    try {
      await command()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The transfer command failed.')
    }
  }

  async function runRowClear(id: string) {
    setBusyIds((prev) => new Set(prev).add(id))
    try {
      await run(() => clearTransfer(id))
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }
  }

  async function runClearAllUnsuccessful() {
    setClearingAllUnsuccessful(true)
    try {
      await run(() => clearTransfers('unsuccessful'))
    } finally {
      setClearingAllUnsuccessful(false)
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
            title={transfers?.paused
              ? 'Start sending queued transfers again'
              : 'Hold queued transfers. The transfer in progress still finishes.'}
          >
            {transfers?.paused ? 'Resume queue' : 'Pause queue'}
          </button>
        </div>
        {transfers && actives.length === 0 && waiting.length === 0 ? (
          <div className="transfers-idle">
            <span className="transfers-idle-icon" aria-hidden="true">
              <ArrowLeftRight size={20} strokeWidth={1.8} />
            </span>
            <div className="transfers-idle-text">
              <strong>Nothing transferring</strong>
              <span>Copies you send, and files other devices send here, show up live.</span>
            </div>
            <Link className="transfers-idle-action" to="/files">
              <FolderOpen size={15} aria-hidden="true" /> Browse files
            </Link>
          </div>
        ) : (
          <div className="lan-bars">
            {actives.map((job) => (
              <TransferBarCard
                key={job.id}
                flat
                bar={{
                  name: job.name,
                  folder: job.folder,
                  route: `${job.source} → ${job.destination}`,
                  direction: job.direction,
                  state: job.state,
                  received: job.received,
                  total: job.total,
                }}
                onAction={() => void run(() => cancelCopy(job.id))}
                actionLabel={`Cancel ${job.name}`}
                actionTitle={job.direction === 'incoming' ? 'Stop receiving' : 'Cancel transfer'}
              />
            ))}
            {waiting.map((job, index) => (
              <TransferBarCard
                key={job.id}
                flat
                bar={{
                  name: job.name,
                  folder: job.folder,
                  route: `${job.source} → ${job.destination}`,
                  state: job.state,
                  received: job.received,
                  total: job.total,
                  waitingLabel: sending || index > 0 || transfers?.paused ? 'Queued' : 'Starting…',
                }}
                extraAction={index > 0 && !transfers?.paused ? (
                  <button
                    type="button"
                    className="lan-inline-btn"
                    onClick={() => void run(() => copyNext(job.id))}
                    title="Move to the front of the queue"
                  >
                    Send next
                  </button>
                ) : undefined}
                onAction={() => void run(() => cancelCopy(job.id))}
                actionLabel={`Cancel ${job.name}`}
                actionTitle="Remove from queue"
              />
            ))}
          </div>
        )}
      </section>
      <RecentTransfers preview={false} onError={setError} />
      {!!unsuccessful?.length && (
        <section>
          <div className="lan-toolbar">
            <h2>Unsuccessful transfers</h2>
            <button
              type="button"
              disabled={clearingAllUnsuccessful}
              onClick={() => void runClearAllUnsuccessful()}
              aria-label="Clear all unsuccessful transfers"
            >
              Clear all
            </button>
          </div>
          <ul className="lan-list">
            {unsuccessful.map((job) => (
              <li key={job.id} className="lan-unsuccessful-row">
                <strong className="lan-row-name" title={job.name}>{job.name}</strong>
                <span className="lan-row-error" title={job.error ?? 'Canceled'}>
                  {job.direction === 'incoming'
                    ? `From ${job.source}: `
                    : job.synced
                      ? `${job.source} → ${job.destination}: `
                      : ''}{job.error ?? 'Canceled'}
                </span>
                {job.state === 'failed' && job.direction !== 'incoming' && !job.synced && (
                  <button type="button" onClick={() => void run(() => retryTransfer(job.id))}>Retry</button>
                )}
                <button
                  type="button"
                  className="lan-clear-btn"
                  disabled={busyIds.has(job.id) || clearingAllUnsuccessful}
                  onClick={() => void runRowClear(job.id)}
                  aria-label={`Clear ${job.name}`}
                  title="Clear"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
