// Temporary: the UI calls the backend directly with a device token from .env.local.
// Once the local agent serves this list, only the URL and headers below change.
const backendUrl = import.meta.env.VITE_BACKEND_URL ?? 'http://localhost:8080'
const deviceToken = import.meta.env.VITE_DEVICE_TOKEN

// Matches the database check on devices.device_type.
export type DeviceType = 'laptop' | 'desktop' | 'server'

// Mirrors the backend's DeviceSummary record. deviceType is null when the device never reported one.
// agentVersion is the git commit the device's agent runs, or null before its first heartbeat.
export interface DiskHealth {
  mount: string
  totalBytes: number
  availableBytes: number
}

export interface DeviceHealth {
  hostname: string
  os: string
  uptimeSeconds: number
  cpu: {
    cores: number
    usagePercent: number | null
    loadAverage1m: number | null
  }
  memory: {
    totalBytes: number
    availableBytes: number
  }
  disks: DiskHealth[]
}

export interface Device {
  id: string
  displayName: string
  deviceType: DeviceType | null
  registeredAt: string
  agentVersion: string | null
  online: boolean
  updatePending: boolean
  health: DeviceHealth | null
}

// Mirrors the backend's GroupDevicesResponse record.
export interface GroupDevices {
  currentDeviceId: string
  devices: Device[]
}

// Lists the devices in this device's group.
export async function getDevices(signal?: AbortSignal): Promise<GroupDevices> {
  if (!deviceToken) {
    throw new Error('VITE_DEVICE_TOKEN is not set in ui/.env.local.')
  }

  const response = await fetch(`${backendUrl}/devices`, {
    headers: { Authorization: `Bearer ${deviceToken}` },
    signal,
  })
  if (!response.ok) {
    throw new Error(`Could not load devices (HTTP ${response.status}).`)
  }
  return response.json()
}

// Asks a device to pull the latest main and rebuild its agent on its next heartbeat.
export async function requestUpdate(deviceId: string): Promise<void> {
  if (!deviceToken) {
    throw new Error('VITE_DEVICE_TOKEN is not set in ui/.env.local.')
  }

  const response = await fetch(`${backendUrl}/devices/${deviceId}/update`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${deviceToken}` },
  })
  if (!response.ok) {
    throw new Error(`Could not request an update (HTTP ${response.status}).`)
  }
}

// Mirrors the backend's InvitationResponse record.
export interface Invitation {
  invitationToken: string
  expiresAt: string
}

// Creates a single-use invitation that registers another device into this device's group.
export async function createInvitation(): Promise<Invitation> {
  if (!deviceToken) {
    throw new Error('VITE_DEVICE_TOKEN is not set in ui/.env.local.')
  }

  const response = await fetch(`${backendUrl}/devices/invitations`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${deviceToken}` },
  })
  if (!response.ok) {
    throw new Error(`Could not create an invitation (HTTP ${response.status}).`)
  }
  return response.json()
}

// Devices whose agent checked in recently, as a set for quick lookups.
export function getOnlineDeviceIds(devices: Device[]): Set<string> {
  return new Set(devices.filter((device) => device.online).map((device) => device.id))
}
