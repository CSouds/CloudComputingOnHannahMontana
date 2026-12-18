import { X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { Device } from '../../services/devices'

interface DeviceHealthPanelProps { device: Device }

function bytes(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let amount = value
  let unit = 0
  while (amount >= 1024 && unit < units.length - 1) { amount /= 1024; unit++ }
  return `${amount.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`
}

function duration(seconds: number): string {
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  return days > 0 ? `${days}d ${hours}h` : hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`
}

function UsageBar({ value, label }: { value: number | null; label: string }) {
  const safe = value === null || !Number.isFinite(value) ? null : Math.max(0, Math.min(100, value))
  return (
    <div className="health-meter">
      <div className="health-meter-label"><span>{label}</span><strong>{safe === null ? 'Waiting for sample' : `${safe.toFixed(1)}%`}</strong></div>
      <div className="health-meter-track"><span style={{ width: `${safe ?? 0}%` }} /></div>
    </div>
  )
}

function DeviceHealthPanel({ device }: DeviceHealthPanelProps) {
  const health = device.health
  return (
    <section className="device-health" aria-label={`Health of ${device.displayName}`}>
      <header className="device-health-header">
        <div><h2>Device health</h2><p>{health ? `${health.hostname || device.displayName} · ${health.os || 'Operating system unknown'}` : 'System metrics reported by the agent'}</p></div>
        <span className={`health-state${device.online && health ? ' health-state--live' : ''}`}>{device.online && health ? 'Reporting' : device.online ? 'Waiting for data' : 'Offline'}</span>
      </header>
      {!health ? (
        <p className="health-empty">{device.online ? 'No health snapshot has been received yet. The agent will report one on its next heartbeat.' : 'Health information is unavailable while this device is offline.'}</p>
      ) : (
        <>
          <div className="health-meters">
            <UsageBar label={`CPU · ${health.cpu.cores} cores`} value={health.cpu.usagePercent} />
            <UsageBar label="Memory" value={health.memory.totalBytes > 0 ? 100 * (health.memory.totalBytes - health.memory.availableBytes) / health.memory.totalBytes : null} />
          </div>
          <div className="health-facts">
            <div><span>Uptime</span><strong>{duration(health.uptimeSeconds)}</strong></div>
            <div><span>Memory available</span><strong>{bytes(health.memory.availableBytes)} / {bytes(health.memory.totalBytes)}</strong></div>
            <div><span>Load average (1 min)</span><strong>{health.cpu.loadAverage1m === null ? 'Not available' : health.cpu.loadAverage1m.toFixed(2)}</strong></div>
          </div>
          <div className="health-disks"><h3>Storage</h3>
            {health.disks.length === 0 ? <p className="health-empty">No disk information reported.</p> : health.disks.map((disk) => {
              const used = disk.totalBytes > 0 ? 100 * (disk.totalBytes - disk.availableBytes) / disk.totalBytes : 0
              return <div className="health-disk" key={disk.mount}>
                <div className="health-meter-label"><span>{disk.mount}</span><strong>{bytes(disk.availableBytes)} free of {bytes(disk.totalBytes)}</strong></div>
                <div className="health-meter-track"><span style={{ width: `${Math.max(0, Math.min(100, used))}%` }} /></div>
              </div>
            })}
          </div>
        </>
      )}
    </section>
  )
}

// Shows a device's health snapshot in a modal; Escape, the close button, or a backdrop click dismiss it.
export default function DeviceHealthDialog({ device, onClose }: { device: Device; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])

  return (
    <dialog
      ref={dialogRef}
      className="health-dialog"
      aria-label={`Health of ${device.displayName}`}
      onClose={onClose}
      onClick={(event) => { if (event.target === event.currentTarget) dialogRef.current?.close() }}
    >
      <button type="button" className="health-dialog-close" aria-label="Close" onClick={() => dialogRef.current?.close()}>
        <X size={18} aria-hidden="true" />
      </button>
      <DeviceHealthPanel device={device} />
    </dialog>
  )
}
