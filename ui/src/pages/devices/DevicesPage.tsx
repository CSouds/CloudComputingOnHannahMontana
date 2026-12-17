import { useEffect, useState } from 'react'
import { getLatestAgentVersion, isUpToDate } from '../../services/agentVersion'
import { requestUpdate, type Device } from '../../services/devices'
import { useGroupDevices } from '../../services/useGroupDevices'
import LocalShares from './LocalShares'
import './DevicesPage.css'

// What the device's button should say and whether it can be pressed.
function updateButton(device: Device, latestSha: string | null) {
  if (device.updatePending) return { label: 'Update requested', disabled: true }
  if (isUpToDate(device.agentVersion, latestSha)) return { label: 'Up to date', disabled: true }
  // The agent only picks up the request while running, so require it to be online.
  return { label: 'Update', disabled: !device.online }
}

export default function DevicesPage() {
  const { result, error, setError, reload } = useGroupDevices()
  const [latestSha, setLatestSha] = useState<string | null>(null)

  // Check for a newer main on each device refresh; the service caches GitHub's answer.
  useEffect(() => {
    const controller = new AbortController()
    getLatestAgentVersion(controller.signal).then((sha) => {
      if (!controller.signal.aborted) setLatestSha(sha)
    })
    return () => controller.abort()
  }, [result])

  async function update(deviceId: string) {
    try {
      await requestUpdate(deviceId)
      await reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not request an update.')
    }
  }

  if (!result) return error ? <p>{error}</p> : null

  return (
    <section>
      {error && <p className="devices-error">{error}</p>}
      <table className="devices-table">
        <thead>
          <tr>
            <th>Device</th>
            <th>Status</th>
            <th>Version</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {result.devices.map((device) => {
            const button = updateButton(device, latestSha)
            return (
              <tr key={device.id}>
                <td>
                  {device.displayName}
                  {device.id === result.currentDeviceId && <span className="devices-muted"> (this device)</span>}
                </td>
                <td className={device.online ? 'devices-online' : 'devices-muted'}>
                  {device.online ? 'Online' : 'Offline'}
                </td>
                <td>
                  <code>{device.agentVersion ?? '—'}</code>
                </td>
                <td>
                  <button
                    type="button"
                    className="devices-update"
                    disabled={button.disabled}
                    onClick={() => update(device.id)}
                  >
                    <span>{button.label}</span>
                    <span className="devices-update-sizer" aria-hidden="true">
                      Up to date
                    </span>
                  </button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <LocalShares />
    </section>
  )
}
