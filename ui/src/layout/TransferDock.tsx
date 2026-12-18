import { CheckCircle2, AlertCircle, X } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { formatBytes } from '../services/lan'
import { cancelCopy } from '../services/transfers'
import getTransferIcon from '../pages/transfers/getTransferIcon'
import { dismissTransferBar, getTransferBars, subscribeTransferBars } from './transferBars'
import './TransferDock.css'

export default function TransferDock({ showBars }: { showBars: boolean }) {
  const bars = useSyncExternalStore(subscribeTransferBars, getTransferBars)

  if (!showBars || bars.length === 0) return null

  return (
    <div className="transfer-dock" aria-live="polite" aria-label="Active transfers">
      {bars.map((bar) => {
        const Icon = getTransferIcon(bar.name, bar.folder ? 'folder' : 'file')
        const isError = bar.state === 'failed' || bar.state === 'canceled'
        const isDone = bar.state === 'completed'
        const pct = isDone
          ? 100
          : bar.total > 0
            ? Math.min(100, Math.round((100 * bar.received) / bar.total))
            : null

        return (
          <div
            key={bar.key}
            className={`transfer-bar-slot${bar.closing ? ' transfer-bar-slot--closing' : ''}`}
          >
            <div
              className={`transfer-bar${isError ? ' transfer-bar--error' : ''}${isDone ? ' transfer-bar--done' : ''}`}
              role={isError ? 'alert' : 'status'}
            >
              <div className="transfer-bar-main">
                <Icon className="transfer-bar-icon" size={20} strokeWidth={1.6} aria-hidden="true" />
                <div className="transfer-bar-info">
                  <div className="transfer-bar-top">
                    <strong className="transfer-bar-name">{bar.name}</strong>
                    {bar.route && <span className="transfer-bar-route">{bar.route}</span>}
                    <span className="transfer-bar-metric">
                      {isError ? (
                        <AlertCircle size={15} className="transfer-bar-error-icon" aria-hidden="true" />
                      ) : isDone ? (
                        <>
                          <CheckCircle2 size={15} className="transfer-bar-done-icon" aria-hidden="true" />
                          <span>Complete</span>
                        </>
                      ) : bar.state === 'queued' ? (
                        'Queued'
                      ) : bar.total > 0 ? (
                        `${formatBytes(bar.received)} / ${formatBytes(bar.total)} · ${pct}%`
                      ) : bar.received > 0 ? (
                        formatBytes(bar.received)
                      ) : (
                        'Starting…'
                      )}
                    </span>
                  </div>

                  {isError ? (
                    <p className="transfer-bar-error">{bar.error}</p>
                  ) : (
                    <div className="transfer-bar-track" aria-hidden="true">
                      <div
                        className={`transfer-bar-fill${pct === null && !isDone ? ' transfer-bar-fill--indeterminate' : ''}`}
                        style={pct === null ? undefined : { width: `${pct}%` }}
                      />
                    </div>
                  )}
                </div>

                {(bar.state === 'active' || bar.state === 'queued') && bar.jobId ? (
                  <button
                    type="button"
                    className="transfer-bar-dismiss"
                    onClick={() => void cancelCopy(bar.jobId!)}
                    aria-label={`Cancel ${bar.name}`}
                    title="Cancel transfer"
                  >
                    <X size={16} aria-hidden="true" />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="transfer-bar-dismiss"
                    onClick={() => dismissTransferBar(bar.key)}
                    aria-label={`Dismiss ${bar.name}`}
                    title="Dismiss"
                  >
                    <X size={16} aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}
