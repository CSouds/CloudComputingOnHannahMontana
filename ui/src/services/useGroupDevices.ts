import { useCallback, useEffect, useState } from 'react'
import { getDevices, type GroupDevices } from './devices'

// Refresh often enough to see devices come online, go offline, or finish an update.
const REFRESH_MS = 5000

// Loads the group's devices and keeps them fresh while the component is mounted.
// reload() refreshes immediately, e.g. after requesting an update.
export function useGroupDevices() {
  const [result, setResult] = useState<GroupDevices | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const devices = await getDevices(signal)
      if (signal?.aborted) return
      setResult(devices)
      setError(null)
    } catch (err) {
      // Leaving the page aborts the request; that isn't an error to show.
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

  return { result, error, setError, reload: load }
}
