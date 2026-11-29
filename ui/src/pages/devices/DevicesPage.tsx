import { useCallback, useEffect, useState } from 'react'
import { getDevices, requestUpdate, type GroupDevices } from '../../services/devices'
import './DevicesPage.css'

// Refresh often enough to see a device come back online on its new version after an update.
const REFRESH_MS = 5000

export default function DevicesPage() {
  const [result, setResult] = useState<GroupDevices | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const devices = await getDevices(signal)
      if (signal?.aborted) return
      setResult(devices)
      setError(null)
    } catch (err) {
      if (signal?.aborted) return
      setError(err instanceof Error ? err.message : 'Could not load devices.')
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    load(controller.signal)
    const timer = setInterval(() => load(controller.signal), REFRESH_MS)
    return () => {
      controller.abort()
      clearInterval(timer)
    }
  }, [load])

  async function update(deviceId: string) {
    try {
      await requestUpdate(deviceId)
      await load()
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
          {result.devices.map((device) => (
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
                {/* The agent only picks up the request while running, so require it to be online. */}
                <button
                  type="button"
                  className="devices-update"
                  disabled={!device.online || device.updatePending}
                  onClick={() => update(device.id)}
                >
                  {device.updatePending ? 'Update requested' : 'Update'}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
