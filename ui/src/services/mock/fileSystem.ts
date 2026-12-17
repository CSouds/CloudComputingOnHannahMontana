import type { FileEntry, FolderListing } from '../files.types'

interface Node {
  bytes?: number // files only
  children?: Record<string, Node> // folders only
}

const folder = (children: Record<string, Node> = {}): Node => ({ children })
const file = (bytes: number): Node => ({ bytes })

// One sample home folder stands in for every device until agents can list real folders.
const home: Node = folder({
  Desktop: folder(),
  Documents: folder({
    Coursework: folder({ 'Syllabus.pdf': file(310_000), 'Lecture 1 notes.md': file(18_000) }),
    Invoices: folder({ 'March.pdf': file(96_000) }),
    Reports: folder({ 'report.pdf': file(2_100_000) }),
    'Budget.xlsx': file(48_000),
    'Meeting notes.txt': file(12_000),
  }),
  Downloads: folder({
    A1: folder(),
    Advent: folder(),
    Art: folder(),
    Code: folder({ 'main.cpp': file(4_200) }),
    Coursework: folder(),
    Screenshots: folder({ 'Screenshot 1.png': file(840_000) }),
    'Project demo.mp4': file(629_145_600),
  }),
  Pictures: folder({ 'Beach.jpg': file(3_400_000) }),
  Projects: folder({
    'report.pdf': file(2_100_000),
    'Design assets.zip': file(209_715_200),
    Prototype: folder({ 'notes.txt': file(2_000) }),
  }),
})

const defaultShares = ['~/Documents', '~/Projects']
const sharedByDevice = new Map<string, string[]>()

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)
const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1)

// Walk a path like "~/Downloads/Code" down from the home folder.
function resolve(path: string): Node | null {
  const segments = path.split('/').filter(Boolean)
  if (segments[0] !== '~') return null
  let node: Node | null = home
  for (const segment of segments.slice(1)) {
    node = node.children?.[segment] ?? null
    if (!node) return null
  }
  return node
}

// Folders only, for the picker where the user chooses what to share.
export async function listLocalFolders(_deviceId: string, path: string, signal?: AbortSignal): Promise<FolderListing> {
  signal?.throwIfAborted()
  const clean = path.replace(/\/+$/, '') || '~'
  const node = resolve(clean)
  if (!node?.children) throw new Error('That folder no longer exists.')
  const folders = Object.entries(node.children)
    .filter(([, child]) => child.children)
    .map(([name]) => ({ name, path: `${clean}/${name}` }))
    .sort(byName)
  return { path: clean, parent: clean === '~' ? null : clean.slice(0, clean.lastIndexOf('/')), folders }
}

// Full paths of the folders a device shares with the group.
export async function getSharedFolders(deviceId: string, signal?: AbortSignal): Promise<string[]> {
  signal?.throwIfAborted()
  return [...(sharedByDevice.get(deviceId) ?? defaultShares)]
}

export async function setSharedFolders(deviceId: string, paths: string[]): Promise<void> {
  sharedByDevice.set(deviceId, [...new Set(paths)].sort())
}

// List what other devices see. An empty path lists the shared folders themselves;
// the first segment after that names one of them, as it appears under ~/<device>/.
export async function listSharedDirectory(deviceId: string, path: string[], signal?: AbortSignal): Promise<FileEntry[]> {
  const shares = await getSharedFolders(deviceId, signal)
  if (path.length === 0) {
    return shares.map((share): FileEntry => ({ name: basename(share), kind: 'folder', sizeBytes: null })).sort(byName)
  }

  const root = shares.find((share) => basename(share) === path[0])
  let node = root ? resolve(root) : null
  for (const segment of path.slice(1)) node = node?.children?.[segment] ?? null
  if (!root) throw new Error('That folder is no longer shared.')
  if (!node?.children) throw new Error('That folder no longer exists.')

  return Object.entries(node.children)
    .map(([name, child]): FileEntry =>
      child.children ? { name, kind: 'folder', sizeBytes: null } : { name, kind: 'file', sizeBytes: child.bytes ?? 0 })
    .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'folder' ? -1 : 1))
}
