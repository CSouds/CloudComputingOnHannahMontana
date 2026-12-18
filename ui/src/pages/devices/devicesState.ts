import type { FolderListing, Share } from '../../services/files'

export interface FolderPickerState {
  path: string | null
  backStack: (string | null)[]
  selected: string[]
  anchor: string | null
  home: string | null
  listing: { request: string | null; result: FolderListing } | null
  shares: Share[] | null
}

let selectedDeviceId: string | null = null
const remoteSharesCache = new Map<string, Share[]>()

let pickerState: FolderPickerState = {
  path: null,
  backStack: [],
  selected: [],
  anchor: null,
  home: null,
  listing: null,
  shares: null,
}

export const getSelectedDeviceId = () => selectedDeviceId
export const setSelectedDeviceId = (id: string | null) => {
  selectedDeviceId = id
}

export const getCachedRemoteShares = (deviceId: string) => remoteSharesCache.get(deviceId) ?? null
export const setCachedRemoteShares = (deviceId: string, shares: Share[]) => {
  remoteSharesCache.set(deviceId, shares)
}

export const getFolderPickerState = () => pickerState
export const updateFolderPickerState = (patch: Partial<FolderPickerState>) => {
  pickerState = { ...pickerState, ...patch }
}
