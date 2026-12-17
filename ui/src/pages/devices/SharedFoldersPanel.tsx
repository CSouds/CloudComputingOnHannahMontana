import { ArrowLeft, ArrowUp, CornerLeftUp, Folder, FolderClosed, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Device } from '../../services/devices'
import { getSharedFolders, listLocalFolders, setSharedFolders, type FolderListing } from '../../services/files'

interface SharedFoldersPanelProps {
  device: Device
  isCurrent: boolean
  onClose: () => void
}

// Sharing context for the device chosen in the list.
export default function SharedFoldersPanel({ device, isCurrent, onClose }: SharedFoldersPanelProps) {
  return (
    <section className="shares" aria-label={`Shared folders on ${device.displayName}`}>
      <header className="shares-header">
        <h2>
          Shared folders <span className="shares-separator" aria-hidden="true">•</span> {device.displayName}
        </h2>
        <button type="button" className="devices-icon-button" onClick={onClose} aria-label="Close" title="Close">
          <X size={22} aria-hidden="true" />
        </button>
      </header>
      {isCurrent ? <FolderPicker device={device} onClose={onClose} /> : <RemoteShares device={device} />}
    </section>
  )
}

// Which devices may browse another machine's real folders is still undecided, so other devices
// are read-only here and are managed from the device itself.
function RemoteShares({ device }: { device: Device }) {
  const [folders, setFolders] = useState<string[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    getSharedFolders(device.id, controller.signal)
      .then((paths) => {
        if (!controller.signal.aborted) setFolders(paths)
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not load shared folders.')
      })
    return () => controller.abort()
  }, [device.id])

  return (
    <>
      <p className="shares-hint">Shared folders on other devices are managed from that device.</p>
      {error && <p className="devices-error">{error}</p>}
      {folders && folders.length === 0 && <p className="devices-muted">Nothing is shared from {device.displayName} yet.</p>}
      {folders && folders.length > 0 && (
        <ul className="shares-list" aria-label="Shared folders">
          {folders.map((path) => (
            <li key={path} className="shares-row shares-row--readonly">
              <FolderClosed size={22} strokeWidth={1.5} aria-hidden="true" />
              {path}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

// Browse this device's own folders and choose which ones the group can see.
function FolderPicker({ device, onClose }: { device: Device; onClose: () => void }) {
  const [path, setPath] = useState('~')
  const [backStack, setBackStack] = useState<string[]>([])
  const [listing, setListing] = useState<FolderListing | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [saved, setSaved] = useState<string[] | null>(null) // null until the current shares have loaded
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // Start from what is already shared, so unchecking a folder stops sharing it.
  useEffect(() => {
    const controller = new AbortController()
    getSharedFolders(device.id, controller.signal)
      .then((paths) => {
        if (controller.signal.aborted) return
        setSaved(paths)
        setSelected(paths)
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not load shared folders.')
      })
    return () => controller.abort()
  }, [device.id])

  useEffect(() => {
    const controller = new AbortController()
    listLocalFolders(device.id, path, controller.signal)
      .then((next) => {
        if (controller.signal.aborted) return
        setListing(next)
        setError(null)
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not list this folder.')
      })
    return () => controller.abort()
  }, [device.id, path])

  const current = listing?.path === path ? listing : null
  const parentPath = current?.parent ?? null
  const dirty = saved !== null && (saved.length !== selected.length || saved.some((item) => !selected.includes(item)))

  function enter(next: string) {
    setBackStack((stack) => [...stack, path])
    setPath(next)
    setStatus(null)
  }

  function goBack() {
    const previous = backStack[backStack.length - 1]
    if (previous === undefined) return
    setBackStack(backStack.slice(0, -1))
    setPath(previous)
  }

  function toggle(folderPath: string) {
    setSelected((items) => (items.includes(folderPath) ? items.filter((item) => item !== folderPath) : [...items, folderPath]))
    setStatus(null)
  }

  async function save() {
    setSaving(true)
    try {
      await setSharedFolders(device.id, selected)
      setSaved(selected)
      setStatus(`Shared folders updated. They appear in Files under ~/${device.displayName}/.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save shared folders.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <p className="shares-hint">Choose folders on this device</p>

      <div className="shares-pathbar">
        <button type="button" className="devices-icon-button" onClick={goBack} disabled={backStack.length === 0} aria-label="Back" title="Back">
          <ArrowLeft size={20} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="devices-icon-button"
          onClick={() => parentPath !== null && enter(parentPath)}
          disabled={parentPath === null}
          aria-label="Up one folder"
          title="Up one folder"
        >
          <ArrowUp size={20} aria-hidden="true" />
        </button>
        <div className="shares-path" aria-label="Current folder">{path}/</div>
      </div>

      {error && <p className="devices-error">{error}</p>}

      <ul className="shares-list" aria-label="Folders">
        {parentPath !== null && (
          <li className="shares-row">
            <span />
            <button type="button" className="shares-open" onClick={() => enter(parentPath)}>
              <CornerLeftUp size={22} strokeWidth={1.5} aria-hidden="true" /> ..
            </button>
          </li>
        )}
        {current?.folders.map((folder) => {
          const checked = selected.includes(folder.path)
          return (
            <li key={folder.path} className={`shares-row${checked ? ' shares-row--selected' : ''}`}>
              <input type="checkbox" checked={checked} onChange={() => toggle(folder.path)} aria-label={`Share ${folder.name}`} />
              <button type="button" className="shares-open" onClick={() => enter(folder.path)}>
                <FolderClosed size={22} strokeWidth={1.5} aria-hidden="true" /> {folder.name}
              </button>
            </li>
          )
        })}
        {current && current.folders.length === 0 && <li className="shares-empty devices-muted">No folders here.</li>}
        {!current && !error && <li className="shares-empty devices-muted">Loading…</li>}
      </ul>

      <p className="shares-appears">
        <Folder size={20} aria-hidden="true" /> Appears in Files under ~/{device.displayName}/
      </p>
      {status && <p className="devices-muted" role="status">{status}</p>}
      <footer className="shares-actions">
        <strong>
          {selected.length} {selected.length === 1 ? 'folder' : 'folders'} selected
        </strong>
        <button type="button" className="devices-secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="devices-primary" onClick={() => void save()} disabled={!dirty || saving}>
          Share selected
        </button>
      </footer>
    </>
  )
}
