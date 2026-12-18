import { AlertCircle, ArrowDownLeft, CheckCircle2, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { formatBytes } from '../services/lan'
import getTransferIcon from '../pages/transfers/getTransferIcon'

export interface TransferBarData {
  name: string
  folder?: boolean
  route?: string
  direction?: 'incoming' | 'outgoing'
  state: 'queued' | 'active' | 'completed' | 'failed' | 'canceled'
  received: number
  total: number
  error?: string
  waitingLabel?: string
}

interface TransferBarCardProps {
  bar: TransferBarData
  flat?: boolean
  extraAction?: ReactNode
  onAction?: () => void
  actionLabel?: string
  actionTitle?: string
}

export default function TransferBarCard({
  bar,
  flat = false,
  extraAction,
  onAction,
  actionLabel,
  actionTitle,
}: TransferBarCardProps) {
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
      className={`transfer-bar${flat ? ' transfer-bar--flat' : ''}${isError ? ' transfer-bar--error' : ''}${isDone ? ' transfer-bar--done' : ''}`}
      role={isError ? 'alert' : 'status'}
    >
      <div className="transfer-bar-main">
        <Icon className="transfer-bar-icon" size={20} strokeWidth={1.6} aria-hidden="true" />
        <div className="transfer-bar-info">
          <div className="transfer-bar-top">
            <strong className="transfer-bar-name" title={bar.name}>{bar.name}</strong>
            <span className="transfer-bar-metric">
              {isError ? (
                <AlertCircle size={15} className="transfer-bar-error-icon" aria-hidden="true" />
              ) : isDone ? (
                <>
                  <CheckCircle2 size={15} className="transfer-bar-done-icon" aria-hidden="true" />
                  <span>Complete</span>
                </>
              ) : bar.state === 'queued' ? (
                bar.waitingLabel ?? 'Queued'
              ) : bar.total > 0 ? (
                `${formatBytes(bar.received)} / ${formatBytes(bar.total)} · ${pct}%`
              ) : bar.received > 0 ? (
                formatBytes(bar.received)
              ) : (
                'Starting…'
              )}
            </span>
          </div>

          {(bar.route || bar.direction === 'incoming') && (
            <div className="transfer-bar-meta">
              {bar.direction === 'incoming' && (
                <span className="transfer-bar-incoming">
                  <ArrowDownLeft size={12} strokeWidth={2.2} aria-hidden="true" /> Incoming
                </span>
              )}
              {bar.route && <span className="transfer-bar-route">{bar.route}</span>}
            </div>
          )}

          {isError ? (
            <p className="transfer-bar-error">{bar.error}</p>
          ) : (
            <div className="transfer-bar-track" aria-hidden="true">
              <div
                className={`transfer-bar-fill${pct === null && bar.state === 'active' ? ' transfer-bar-fill--indeterminate' : ''}`}
                style={pct !== null ? { width: `${pct}%` } : bar.state === 'queued' ? { width: '0%' } : undefined}
              />
            </div>
          )}
        </div>

        {extraAction}

        {onAction && (
          <button
            type="button"
            className="transfer-bar-dismiss"
            onClick={onAction}
            aria-label={actionLabel}
            title={actionTitle ?? actionLabel}
          >
            <X size={16} aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  )
}
