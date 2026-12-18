import { X } from 'lucide-react'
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
          >
            {transfers?.paused ? 'Resume' : 'Pause after current copy'}
          </button>
        </div>
        {!active && waiting.length === 0 ? (
          <p className="lan-empty">No active or queued transfers.</p>
        ) : (
          <div className="lan-bars">
            {active && (
              <TransferBarCard
                flat
                bar={{
                  name: active.name,
                  folder: active.folder,
                  route: `${active.source} → ${active.destination}`,
                  state: active.state,
                  received: active.received,
                  total: active.total,
                }}
                onAction={() => void run(() => cancelCopy(active.id))}
                actionLabel={`Cancel ${active.name}`}
                actionTitle="Cancel copy"
              />
            )}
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
                  waitingLabel: active || index > 0 || transfers?.paused ? 'Queued' : 'Starting…',
                }}
                extraAction={index > 0 && !transfers?.paused ? (
                  <button
                    type="button"
                    className="lan-inline-btn"
                    onClick={() => void run(() => copyNext(job.id))}
                  >
                    Copy next
                  </button>
                ) : undefined}
                onAction={() => void run(() => cancelCopy(job.id))}
                actionLabel={`Cancel ${job.name}`}
                actionTitle="Cancel"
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
                <span className="lan-row-error" title={job.error ?? 'Canceled'}>{job.error ?? 'Canceled'}</span>
                {job.state === 'failed' && (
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
