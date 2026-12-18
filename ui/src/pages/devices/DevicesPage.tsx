import AppNotice from '../../layout/AppNotice'
import { Ellipsis } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { getLatestAgentVersion, isUpToDate } from '../../services/agentVersion'
import { requestUpdate, type Device } from '../../services/devices'
import { useGroupDevices } from '../../services/useGroupDevices'
import { getSelectedDeviceId, setSelectedDeviceId } from './devicesState'
import DeviceArt from '../home/DeviceArt'
import SharedFoldersPanel from './SharedFoldersPanel'
import DeviceHealthDialog from './DeviceHealthPanel'
import './DevicesPage.css'

// What the device's update action should say and whether it can be used.
function updateButton(device: Device, latestSha: string | null) {
  if (device.updatePending) return { label: 'Update requested', disabled: true }
  if (isUpToDate(device.agentVersion, latestSha)) return { label: 'Up to date', disabled: true }
  // The agent only picks up the request while running, so require it to be online.
  return { label: 'Update agent', disabled: !device.online }
}

export default function DevicesPage() {
  const { result, error, setError, reload } = useGroupDevices()
  const [latestSha, setLatestSha] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(getSelectedDeviceId)
  function chooseDevice(id: string | null) {
    setSelectedDeviceId(id)
    setSelectedId(id)
  }
  const [menuId, setMenuId] = useState<string | null>(null)
  const [healthId, setHealthId] = useState<string | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)

  // Check for a newer main on each device refresh; the service caches GitHub's answer.
  useEffect(() => {
    const controller = new AbortController()
    getLatestAgentVersion(controller.signal).then((sha) => {
      if (!controller.signal.aborted) setLatestSha(sha)
    })
    return () => controller.abort()
  }, [result])

  // Close the open actions menu on an outside click or Escape.
  useEffect(() => {
    if (!menuId) return
    function closeOnOutsidePress(event: PointerEvent) {
      if (!menuRef.current?.contains(event.target as Node)) setMenuId(null)
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setMenuId(null)
    }
    document.addEventListener('pointerdown', closeOnOutsidePress)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePress)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [menuId])

  async function update(deviceId: string) {
    setMenuId(null)
    try {
      await requestUpdate(deviceId)
      await reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not request an update.')
    }
  }

  if (!result) return <AppNotice>{error}</AppNotice>

  const selected = result.devices.find((device) => device.id === selectedId) ?? null
  const healthDevice = result.devices.find((device) => device.id === healthId) ?? null

  return (
    <section className="devices-page">
      {error && <AppNotice>{error}</AppNotice>}
      <div className="devices-layout">
        <ul className="devices-list" aria-label="Devices">
          {result.devices.map((device) => {
            const button = updateButton(device, latestSha)
            const isCurrent = device.id === result.currentDeviceId
            const isSelected = device.id === selected?.id
            return (
              <li key={device.id} className={`devices-row${isSelected ? ' devices-row--selected' : ''}`}>
                <button
                  type="button"
                  className="devices-row-select"
                  aria-pressed={isSelected}
                  onClick={() => chooseDevice(isSelected ? null : device.id)}
                >
                  <DeviceArt deviceType={device.deviceType} width={96} />
                  <span className="devices-row-text">
                    <span className="devices-row-name">{device.displayName}</span>
                    {isCurrent && <span className="devices-muted">This device</span>}
                    <span className="devices-row-status">
                      <span className={`devices-dot${device.online ? ' devices-dot--online' : ''}`} aria-hidden="true" />
                      {device.online ? 'Online' : 'Offline'}
                    </span>
                  </span>
                </button>
                <div className="devices-row-menu" ref={device.id === menuId ? menuRef : undefined}>
                  <button
                    type="button"
                    className="devices-icon-button"
                    aria-label={`More actions for ${device.displayName}`}
                    aria-haspopup="menu"
                    aria-expanded={device.id === menuId}
                    onClick={() => setMenuId(device.id === menuId ? null : device.id)}
                  >
                    <Ellipsis size={22} aria-hidden="true" />
                  </button>
                  {device.id === menuId && (
                    <div className="devices-menu" role="menu" aria-label={`Actions for ${device.displayName}`}>
                      <button type="button" role="menuitem" disabled={button.disabled} onClick={() => update(device.id)}>
                        {button.label}
                      </button>
                      <button type="button" role="menuitem" onClick={() => { setMenuId(null); setHealthId(device.id) }}>
                        Device health
                      </button>
                      <span className="devices-muted">
                        Agent version <code>{device.agentVersion ?? '—'}</code>
                      </span>
                    </div>
                  )}
                </div>
              </li>
            )
          })}
        </ul>

        <div className="devices-detail">
          {selected ? (
            <SharedFoldersPanel
              key={selected.id}
              device={selected}
              isCurrent={selected.id === result.currentDeviceId}
              onClose={() => chooseDevice(null)}
            />
          ) : (
            <p className="devices-placeholder">Select a device</p>
          )}
        </div>
      </div>
      {healthDevice && <DeviceHealthDialog key={healthDevice.id} device={healthDevice} onClose={() => setHealthId(null)} />}
    </section>
  )
}
