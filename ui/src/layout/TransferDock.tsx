import { useSyncExternalStore } from 'react'
import { cancelCopy } from '../services/transfers'
import TransferBarCard from './TransferBarCard'
import { dismissTransferBar, getTransferBars, subscribeTransferBars } from './transferBars'
import './TransferDock.css'

export default function TransferDock({ showBars }: { showBars: boolean }) {
  const bars = useSyncExternalStore(subscribeTransferBars, getTransferBars)

  if (!showBars || bars.length === 0) return null

  return (
    <div className="transfer-dock" aria-live="polite" aria-label="Active transfers">
      {bars.map((bar) => {
        const isLive = (bar.state === 'active' || bar.state === 'queued') && !!bar.jobId
        return (
          <div
            key={bar.key}
            className={`transfer-bar-slot${bar.closing ? ' transfer-bar-slot--closing' : ''}`}
          >
            <TransferBarCard
              bar={bar}
              onAction={isLive ? () => void cancelCopy(bar.jobId!) : () => dismissTransferBar(bar.key)}
              actionLabel={isLive ? `Cancel ${bar.name}` : `Dismiss ${bar.name}`}
              actionTitle={isLive ? 'Cancel transfer' : 'Dismiss'}
            />
          </div>
        )
      })}
    </div>
  )
}
