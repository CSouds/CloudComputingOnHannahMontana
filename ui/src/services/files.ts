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

// Make this device share exactly `paths`: unshare folders that were deselected, share new ones.
// New shares are named after their folder and accept incoming files only when `writable` is set.
export async function setSharedFolders(current: Share[], paths: string[], writable: boolean): Promise<Share[]> {
  let shares = current
  for (const share of current) {
    if (!share.directory || !paths.includes(share.directory)) shares = await localAgent<Share[]>('unshare', { id: share.id })
  }
  const taken = new Set(shares.map((share) => share.name))
  for (const path of paths) {
    if (shares.some((share) => share.directory === path)) continue
    shares = await localAgent<Share[]>('share', { name: uniqueName(path, taken), directory: path, writable })
  }
  return shares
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
