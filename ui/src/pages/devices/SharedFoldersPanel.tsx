import AppNotice from '../../layout/AppNotice'
import { ArrowLeft, ArrowUp, CornerLeftUp, Folder, FolderClosed, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Device } from '../../services/devices'
import { getDeviceShares, getLocalShares, listLocalFolders, setSharedFolders, shareSelection, type FolderListing, type Share } from '../../services/files'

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
  const [folders, setFolders] = useState<Share[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!device.online) return
    const controller = new AbortController()
    getDeviceShares(device.id, controller.signal)
      .then((shares) => {
        if (!controller.signal.aborted) setFolders(shares)
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not load shared folders.')
      })
    return () => controller.abort()
  }, [device.id, device.online])

  return (
    <>
      <p className="shares-hint">Shared folders on other devices are managed from that device.</p>
      {!device.online && <p className="devices-muted">{device.displayName} is offline, so its shared folders can't be listed.</p>}
      {error && <AppNotice>{error}</AppNotice>}
      {folders && folders.length === 0 && <p className="devices-muted">Nothing is shared from {device.displayName} yet.</p>}
      {folders && folders.length > 0 && (
        <ul className="shares-list" aria-label="Shared folders">
          {folders.map((share) => (
            <li key={share.id} className="shares-row shares-row--readonly">
              <FolderClosed size={22} strokeWidth={1.5} aria-hidden="true" />
              {share.name}
              <span className="devices-muted">{share.writable ? 'Read and write' : 'Read-only'}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

// Browse this device's own folders and choose which ones the group can see.
function FolderPicker({ device, onClose }: { device: Device; onClose: () => void }) {
  const [path, setPath] = useState<string | null>(null) // null starts at the home folder
  const [backStack, setBackStack] = useState<(string | null)[]>([])
  const [listing, setListing] = useState<{ request: string | null; result: FolderListing } | null>(null)
  const [selected, setSelected] = useState(new Map<string, boolean>())
  const [saved, setSaved] = useState<Share[] | null>(null) // null until the current shares have loaded
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // Start from what is already shared, so unchecking a folder stops sharing it.
  useEffect(() => {
    const controller = new AbortController()
    getLocalShares(controller.signal)
      .then((shares) => {
        if (controller.signal.aborted) return
        setSaved(shares)
        setSelected(shareSelection(shares))
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not load shared folders.')
      })
    return () => controller.abort()
  }, [device.id])

  useEffect(() => {
    const controller = new AbortController()
    listLocalFolders(path, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        setListing({ request: path, result })
        setError(null)
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not list this folder.')
      })
    return () => controller.abort()
  }, [path])

  const current = listing?.request === path ? listing.result : null
  const parentPath = current?.parent ?? null
  const previous = shareSelection(saved ?? [])
  const dirty = saved !== null && (previous.size !== selected.size ||
    [...selected].some(([folder, writable]) => previous.get(folder) !== writable))

  function enter(next: string) {
    setBackStack((stack) => [...stack, path])
    setPath(next)
    setStatus(null)
  }

  function goBack() {
    const previous = backStack[backStack.length - 1]
    if (backStack.length === 0) return
    setBackStack(backStack.slice(0, -1))
    setPath(previous)
  }

  function changeFolder(folder: string, writable?: boolean) {
    const next = new Map(selected)
    if (writable === undefined) next.delete(folder)
    else next.set(folder, writable)
    setSelected(next)
    setStatus(null)
  }

  async function save() {
    setError(null)
    setSaving(true)
    try {
      if (!saved) return
      const shares = await setSharedFolders(saved, selected)
      setSaved(shares)
      setSelected(shareSelection(shares))
      setStatus('Saved')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save shared folders.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <p className="shares-hint">Check a folder to share it. Allow paste to let other devices add files and folders.</p>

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
        <form className="shares-address" onSubmit={(event) => {
          event.preventDefault()
          const value = String(new FormData(event.currentTarget).get('path') ?? '')
          if (value && value !== current?.path) enter(value)
        }}>
          <input key={current?.path ?? path} className="shares-path" name="path" aria-label="Current folder"
            defaultValue={current?.path ?? path ?? ''} placeholder="Enter an absolute folder path"
            spellCheck={false} onFocus={(event) => event.currentTarget.select()}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.currentTarget.value = current?.path ?? path ?? ''
                event.currentTarget.blur()
              }
            }} />
        </form>
      </div>

      {error && <AppNotice>{error}</AppNotice>}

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
          const checked = selected.has(folder.path)
          return (
            <li key={folder.path} className={`shares-row${checked ? ' shares-row--selected' : ''}`}>
              <input type="checkbox" checked={checked} disabled={!saved || saving}
                onChange={() => changeFolder(folder.path, checked ? undefined : previous.get(folder.path) ?? false)} aria-label={`Share ${folder.name}`} />
              <button type="button" className="shares-open" onClick={() => enter(folder.path)}>
                <FolderClosed size={22} strokeWidth={1.5} aria-hidden="true" /> {folder.name}
              </button>
              <label className="shares-writable">
                <input type="checkbox" disabled={!checked || saving} checked={selected.get(folder.path) ?? false}
                  aria-label={'Allow paste into ' + folder.name}
                  onChange={(event) => changeFolder(folder.path, event.target.checked)} />
                Allow paste
              </label>
            </li>
          )
        })}
        {current && current.folders.length === 0 && <li className="shares-empty devices-muted">No folders here.</li>}
        {!current && !error && <li className="shares-empty devices-muted">Loading…</li>}
      </ul>

      <p className="shares-appears">
        <Folder size={20} aria-hidden="true" /> Appears in Files under ~/{device.displayName}/
      </p>
      <footer className="shares-actions">
        <strong role="status">
          {status ?? (selected.size + (selected.size === 1 ? ' folder' : ' folders'))}
        </strong>
        <button type="button" className="devices-secondary" disabled={saving} onClick={onClose}>{dirty ? 'Cancel' : 'Done'}</button>
        <button type="button" className="devices-primary" onClick={() => void save()} disabled={!dirty || saving}>
          {saving ? 'Saving…' : 'Save changes'}
        </button>
      </footer>
    </>
  )
}
