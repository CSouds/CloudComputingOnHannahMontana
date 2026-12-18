import { browse, localAgent, type Share } from './lan'
import type { FileEntry, FolderListing } from './files.types'
export type { FileEntry, FolderEntry, FolderListing } from './files.types'
export type { Share } from './lan'

// Subfolders of a folder on this device; with no path, the agent starts at the home folder.
export function listLocalFolders(path: string | null, signal?: AbortSignal) {
  return localAgent<FolderListing>('folders', path ? { path } : {}, signal)
}

// This device's shares, including the folder each one points at.
export function getLocalShares(signal?: AbortSignal) {
  return localAgent<Share[]>('shares', {}, signal)
}

// Another device's shares as the group sees them (names only, no local paths).
export async function getDeviceShares(deviceId: string, signal?: AbortSignal): Promise<Share[]> {
  return (await browse({ device: deviceId, share: null, path: '' }, signal)).shares ?? []
}

const basename = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path

function uniqueName(path: string, taken: Set<string>) {
  const base = basename(path).slice(0, 120)
  let name = base
  for (let n = 2; taken.has(name); n++) name = `${base} ${n}`
  taken.add(name)
  return name
}

// Shared folder path -> writable. A missing path means unshared; false means read only.
export function shareSelection(shares: Share[]) {
  const selection = new Map<string, boolean>()
  for (const share of shares) {
    if (share.directory) selection.set(share.directory, share.writable)
  }
  return selection
}

export function setSharedFolders(current: Share[], selected: Map<string, boolean>) {
  const previous = shareSelection(current)
  const taken = new Set<string>()
  const remove: string[] = []
  const update: { id: string; writable: boolean }[] = []
  const add = []
  for (const share of current) {
    if (!share.directory) continue
    const writable = selected.get(share.directory)
    if (writable === undefined) remove.push(share.id)
    else {
      taken.add(share.name)
      if (writable !== share.writable) update.push({ id: share.id, writable })
    }
  }
  for (const [directory, writable] of selected) {
    if (!previous.has(directory)) add.push({ name: uniqueName(directory, taken), directory, writable })
  }
  return localAgent<Share[]>('shares/change', { add, remove, update })
}

// Entries inside one share on a device; folders first, then files, each alphabetical.
export async function listSharedDirectory(deviceId: string, shareId: string, path: string[], signal?: AbortSignal): Promise<FileEntry[]> {
  const listing = await browse({ device: deviceId, share: shareId, path: path.join('/') }, signal)
  return (listing.entries ?? [])
    .map((entry): FileEntry => entry.directory
      ? { name: entry.name, kind: 'folder', sizeBytes: null }
      : { name: entry.name, kind: 'file', sizeBytes: entry.size })
    .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'folder' ? -1 : 1))
}
