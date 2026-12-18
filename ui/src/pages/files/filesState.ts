import type { Share } from '../../services/files'

export interface Place {
  deviceId: string | null
  share: Share | null
  path: string[]
}

export interface PaneState {
  place: Place
  backStack: Place[]
  selected: string[]
}

export const rootPlace: Place = { deviceId: null, share: null, path: [] }

interface PersistedFilesState {
  left: PaneState
  right: PaneState
  activePane: 'left' | 'right'
  openedQuery: string | null
}

const persistedFiles: PersistedFilesState = {
  left: { place: rootPlace, backStack: [], selected: [] },
  right: { place: rootPlace, backStack: [], selected: [] },
  activePane: 'left',
  openedQuery: null,
}

export function getPersistedFilesState() {
  return persistedFiles
}

export function updatePaneState(paneId: 'left' | 'right', updater: (prev: PaneState) => PaneState) {
  persistedFiles[paneId] = updater(persistedFiles[paneId])
}

export function setPersistedActivePane(paneId: 'left' | 'right') {
  persistedFiles.activePane = paneId
}

export function setPersistedOpenedQuery(query: string | null) {
  persistedFiles.openedQuery = query
}

let persistedDevicesSelectedId: string | null = null
export const getPersistedDeviceId = () => persistedDevicesSelectedId
export const setPersistedDeviceId = (id: string | null) => {
  persistedDevicesSelectedId = id
}
