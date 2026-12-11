const agentUrl = import.meta.env.VITE_LAN_AGENT_URL ?? 'http://127.0.0.1:9001'

export interface Share {
  id: string
  name: string
  directory?: string
  writable: boolean
}

export interface ShareEntry {
  name: string
  directory: boolean
  size: number
}

export interface ShareLocation {
  device: string
  share: string | null
  path: string
}

export async function localAgent<T>(route: string, body: object = {}, signal?: AbortSignal): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${agentUrl}/local/${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Cross-Device': '1' },
      body: JSON.stringify(body),
      signal,
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new Error('Could not reach the local agent. Start it with LAN sharing enabled.')
  }
  if (!response.ok) {
    const detail = await response.json().catch(() => null)
    throw new Error(detail?.error ?? `LAN request failed (HTTP ${response.status}).`)
  }
  return response.json() as Promise<T>
}

export function browse(location: ShareLocation, signal?: AbortSignal) {
  return localAgent<{ shares?: Share[]; entries?: ShareEntry[] }>('browse', location, signal)
}

export function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`
  if (bytes < 1_000_000) return `${(bytes / 1000).toFixed(1)} KB`
  if (bytes < 1_000_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`
  return `${(bytes / 1_000_000_000).toFixed(1)} GB`
}
