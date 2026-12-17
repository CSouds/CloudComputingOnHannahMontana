export interface FileClipboard {
  deviceId: string
  deviceName: string
  location: string[]
  items: (FileEntry & { shareId: string; sourcePath: string })[]
}

// One row in a device's shared directory, as the Files page lists it.
export interface FileEntry {
  name: string
  kind: 'folder' | 'file'
  sizeBytes: number | null // null for folders
}

// A folder on the device itself, listed while choosing what to share.
export interface FolderEntry {
  name: string
  path: string
}

export interface FolderListing {
  path: string // absolute path on this device
  parent: string | null // null at the top of the file system
  folders: FolderEntry[]
}
