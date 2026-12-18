import { useSyncExternalStore } from 'react'
import TransferBarCard from './TransferBarCard'
import { dismissTransferBar, getTransferBars, subscribeTransferBars } from './transferBars'
import './TransferDock.css'

export default function TransferDock({ showBars }: { showBars: boolean }) {
  const bars = useSyncExternalStore(subscribeTransferBars, getTransferBars)

  if (!showBars || bars.length === 0) return null

  return (
    <div className="transfer-dock" aria-live="polite" aria-label="Active transfers">
      {/* X only hides the banner; the transfer keeps going and can be canceled from the Transfers page. */}
      {bars.map((bar) => (
        <div
          key={bar.key}
          className={`transfer-bar-slot${bar.closing ? ' transfer-bar-slot--closing' : ''}`}
        >
          <TransferBarCard
            bar={bar}
            onAction={() => dismissTransferBar(bar.key)}
            actionLabel={`Dismiss ${bar.name}`}
            actionTitle="Dismiss"
          />
        </div>
      ))}
    </div>
  )
}
