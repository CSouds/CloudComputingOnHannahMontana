import AppNotice from '../../layout/AppNotice'
import { ArrowLeft, ArrowUp, ChevronRight, CornerLeftUp, FolderClosed, X } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useClearOnOutsideClick } from '../../hooks/useClearOnOutsideClick'
import type { Device } from '../../services/devices'
import { getDeviceShares, getLocalShares, listLocalFolders, setSharedFolders, shareSelection, type FolderListing, type Share } from '../../services/files'
import {
  getCachedRemoteShares,
  getFolderPickerState,
  setCachedRemoteShares,
  updateFolderPickerState,
} from './devicesState'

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
      {isCurrent ? <FolderPicker device={device} /> : <RemoteShares device={device} />}
    </section>
  )
}

// Which devices may browse another machine's real folders is still undecided, so other devices
// are read-only here and are managed from the device itself.
function RemoteShares({ device }: { device: Device }) {
  const [folders, setFolders] = useState<Share[] | null>(() => getCachedRemoteShares(device.id))
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!device.online) return
    const controller = new AbortController()
    getDeviceShares(device.id, controller.signal)
      .then((shares) => {
        if (!controller.signal.aborted) {
          setCachedRemoteShares(device.id, shares)
          setFolders(shares)
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not load shared folders.')
      })
    return () => controller.abort()
  }, [device.id, device.online])

  return (
    <>
      {error && <AppNotice>{error}</AppNotice>}
      <ul className="shares-list" aria-label="Shared folders">
        {!device.online ? (
          <li className="shares-empty devices-muted">Offline</li>
        ) : !folders ? (
          <li className="shares-empty devices-muted">Loading…</li>
        ) : folders.length === 0 ? (
          <li className="shares-empty devices-muted">Nothing shared</li>
        ) : (
          folders.map((share) => (
            <li key={share.id} className="shares-row shares-row--readonly">
              <FolderClosed size={22} strokeWidth={1.5} aria-hidden="true" />
              <span className="shares-row-name">{share.name}</span>
              <span className="devices-muted">{share.writable ? 'Others can paste' : 'Read only'}</span>
            </li>
          ))
        )}
      </ul>
    </>
  )
}

const count = (n: number) => n + (n === 1 ? ' folder' : ' folders')

// Browse this device's own folders and choose which ones the group can see.
// Click selects (Shift for a range, Cmd/Ctrl to toggle); double-click or Enter opens.
function FolderPicker({ device }: { device: Device }) {
  const initial = getFolderPickerState()
  const [path, setPathState] = useState<string | null>(initial.path) // null starts at the home folder
  const [backStack, setBackStackState] = useState<(string | null)[]>(initial.backStack)
  const [listing, setListingState] = useState<{ request: string | null; result: FolderListing } | null>(initial.listing)
  const [home, setHomeState] = useState<string | null>(initial.home)
  const [draft, setDraft] = useState<string | null>(null) // non-null while typing in the path bar
  const [selected, setSelectedState] = useState<string[]>(initial.selected)
  const [anchor, setAnchorState] = useState<string | null>(initial.anchor)
  const [shares, setSharesState] = useState<Share[] | null>(initial.shares) // null until the current shares have loaded
  const listRef = useRef<HTMLUListElement>(null)
  useClearOnOutsideClick(listRef, '[role="option"]', selected.length > 0, () => setSelected([]))
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  function setPath(next: string | null) {
    updateFolderPickerState({ path: next })
    setPathState(next)
  }
  function setBackStack(next: (string | null)[] | ((prev: (string | null)[]) => (string | null)[])) {
    setBackStackState((prev) => {
      const value = typeof next === 'function' ? next(prev) : next
      updateFolderPickerState({ backStack: value })
      return value
    })
  }
  function setListing(next: { request: string | null; result: FolderListing } | null) {
    updateFolderPickerState({ listing: next })
    setListingState(next)
  }
  function setHome(next: string | null) {
    updateFolderPickerState({ home: next })
    setHomeState(next)
  }
  function setSelected(next: string[]) {
    updateFolderPickerState({ selected: next })
    setSelectedState(next)
  }
  function setAnchor(next: string | null) {
    updateFolderPickerState({ anchor: next })
    setAnchorState(next)
  }
  function setShares(next: Share[] | null) {
    updateFolderPickerState({ shares: next })
    setSharesState(next)
  }

  useEffect(() => {
    const controller = new AbortController()
    getLocalShares(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setShares(result)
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
        if (path === null) setHome(result.path)
        setError(null)
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not list this folder.')
      })
    return () => controller.abort()
  }, [path])

  const current = listing?.request === path ? listing.result : null
  const folders = current?.folders ?? []
  const parentPath = current?.parent ?? null
  const shared = shareSelection(shares ?? [])
  const sharedList = (shares ?? []).filter((share): share is Share & { directory: string } => Boolean(share.directory))
  const toShare = selected.filter((folder) => !shared.has(folder))

  // Paths under the home folder show as ~/… and can be typed that way.
  function display(full: string) {
    if (home && (full === home || full.startsWith(home + '/') || full.startsWith(home + '\\'))) return '~' + full.slice(home.length)
    return full
  }

  function resolve(typed: string): string | null {
    const trimmed = typed.trim()
    if (trimmed === '' || trimmed === '~') return null
    if (home && (trimmed.startsWith('~/') || trimmed.startsWith('~\\'))) return home + trimmed.slice(1)
    return trimmed
  }

  function navigate(next: string | null, select: string[] = []) {
    setBackStack((stack) => [...stack, path])
    setPath(next)
    setSelected(select)
    setAnchor(select[0] ?? null)
    setStatus(null)
  }

  function goBack() {
    if (backStack.length === 0) return
    setPath(backStack[backStack.length - 1])
    setBackStack(backStack.slice(0, -1))
    setSelected([])
    setAnchor(null)
  }

  function goUp() {
    if (parentPath !== null) navigate(parentPath)
  }

  function select(folder: string, event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) {
    const toggle = event.metaKey || event.ctrlKey
    const from = anchor === null ? -1 : folders.findIndex((entry) => entry.path === anchor)
    if (event.shiftKey && from !== -1) {
      const to = folders.findIndex((entry) => entry.path === folder)
      const range = folders.slice(Math.min(from, to), Math.max(from, to) + 1).map((entry) => entry.path)
      setSelected(toggle ? [...new Set([...selected, ...range])] : range)
      return
    }
    setAnchor(folder)
    if (!toggle) setSelected([folder])
    else setSelected(selected.includes(folder) ? selected.filter((item) => item !== folder) : [...selected, folder])
  }

  function onListKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    if (event.target !== event.currentTarget) return // leave keys alone on the row buttons
    const command = event.metaKey || event.ctrlKey
    if (command && event.key.toLowerCase() === 'a') {
      event.preventDefault()
      setSelected(folders.map((entry) => entry.path))
    } else if (event.key === 'Enter') {
      if (selected.length === 1) navigate(selected[0])
    } else if (event.key === 'Backspace') {
      event.preventDefault()
      goUp()
    } else if (event.key === 'Escape') {
      setSelected([])
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && folders.length > 0) {
      event.preventDefault()
      const cursor = folders.findIndex((entry) => entry.path === selected[selected.length - 1])
      const step = event.key === 'ArrowDown' ? 1 : -1
      const next = folders[Math.min(folders.length - 1, Math.max(0, cursor === -1 ? 0 : cursor + step))]
      select(next.path, { shiftKey: event.shiftKey, metaKey: false, ctrlKey: false })
    }
  }

  // Sharing changes apply right away; there is nothing left to save.
  async function apply(next: Map<string, boolean>, message: string | null) {
    if (!shares || busy) return
    setError(null)
    setBusy(true)
    try {
      setShares(await setSharedFolders(shares, next))
      if (message) {
        setStatus(message)
        setSelected([])
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update shared folders.')
    } finally {
      setBusy(false)
    }
  }

  function shareSelected() {
    const next = new Map(shared)
    for (const folder of toShare) next.set(folder, false) // new shares start read only
    void apply(next, 'Shared ' + count(toShare.length))
  }

  function stopSharing(paths: string[]) {
    const next = new Map(shared)
    for (const folder of paths) next.delete(folder)
    void apply(next, 'Stopped sharing ' + count(paths.length))
  }

  function setReadOnly(folder: string, readOnly: boolean) {
    void apply(new Map(shared).set(folder, !readOnly), null)
  }

  // Jump to a shared folder's parent with the folder selected.
  function reveal(folder: string) {
    const cut = Math.max(folder.lastIndexOf('/'), folder.lastIndexOf('\\'))
    const parent = cut <= 0 ? folder.slice(0, 1) : folder.slice(0, cut)
    navigate(parent || folder, [folder])
  }

  return (
    <>
      {/* Keep the shared-folders panel at a fixed height so adding or removing shares never shifts the picker below. */}
      <div className="shares-current">
        <h3>Shared from this device</h3>
        <ul aria-label="Shared folders">
          {sharedList.length === 0 ? (
            <li className="shares-empty devices-muted">Nothing shared yet</li>
          ) : sharedList.map((share) => (
            <li key={share.id} className="shares-current-row">
              <FolderClosed size={20} strokeWidth={1.5} aria-hidden="true" />
              <button type="button" className="shares-current-name" onClick={() => reveal(share.directory)} title={'Show ' + share.directory}>
                {share.name}
              </button>
              <span className="shares-current-path devices-muted" title={share.directory}>{display(share.directory)}</span>
              <ReadOnlySwitch name={share.name} readOnly={!share.writable} disabled={busy}
                onChange={(readOnly) => setReadOnly(share.directory, readOnly)} />
              <button type="button" className="devices-icon-button" disabled={busy} onClick={() => stopSharing([share.directory])}
                aria-label={'Stop sharing ' + share.name} title="Stop sharing">
                <X size={18} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div className="shares-pathbar">
        <button type="button" className="devices-icon-button" onClick={goBack} disabled={backStack.length === 0} aria-label="Back" title="Back">
          <ArrowLeft size={20} aria-hidden="true" />
        </button>
        <button type="button" className="devices-icon-button" onClick={goUp} disabled={parentPath === null} aria-label="Up one folder" title="Up one folder">
          <ArrowUp size={20} aria-hidden="true" />
        </button>
        <input
          className="shares-path"
          aria-label="Folder path"
          spellCheck={false}
          autoComplete="off"
          placeholder="~"
          value={draft ?? (current ? display(current.path) : path ? display(path) : '')}
          onFocus={(event) => setDraft(event.target.value)}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => setDraft(null)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && draft !== null) {
              const target = resolve(draft)
              if (target !== path) navigate(target)
              event.currentTarget.blur()
            } else if (event.key === 'Escape') {
              event.currentTarget.blur()
            }
          }}
        />
      </div>

      {error && <AppNotice>{error}</AppNotice>}

      <ul ref={listRef} className="shares-list" role="listbox" aria-label="Folders" aria-multiselectable="true" tabIndex={0} onKeyDown={onListKeyDown}>
        {parentPath !== null && (
          <li className="shares-row shares-row--parent" onClick={goUp}>
            <CornerLeftUp size={22} strokeWidth={1.5} aria-hidden="true" />
            <span>..</span>
          </li>
        )}
        {folders.map((folder) => {
          const isSelected = selected.includes(folder.path)
          return (
            <li
              key={folder.path}
              role="option"
              aria-selected={isSelected}
              className={`shares-row${isSelected ? ' shares-row--selected' : ''}`}
              onClick={(event) => event.detail <= 1 && select(folder.path, event)}
              onDoubleClick={() => navigate(folder.path)}
            >
              <FolderClosed size={22} strokeWidth={1.5} aria-hidden="true" />
              <span className="shares-row-name">{folder.name}</span>
              {shared.has(folder.path) && <span className="shares-badge">Shared</span>}
              <button
                type="button"
                className="devices-icon-button shares-row-open"
                onClick={(event) => {
                  event.stopPropagation()
                  navigate(folder.path)
                }}
                onDoubleClick={(event) => event.stopPropagation()}
                aria-label={'Open ' + folder.name}
                title="Open"
              >
                <ChevronRight size={18} aria-hidden="true" />
              </button>
            </li>
          )
        })}
        {current && folders.length === 0 && <li className="shares-empty devices-muted">No folders here.</li>}
        {!current && !error && <li className="shares-empty devices-muted">Loading…</li>}
      </ul>

      <footer className="shares-actions" data-keep-selection>
        <strong role="status">{selected.length > 0 ? count(selected.length) + ' selected' : status}</strong>
        <button type="button" className="devices-secondary" disabled={selected.length === 0} onClick={() => setSelected([])}>
          Unselect all
        </button>
        <button type="button" className="devices-primary" onClick={shareSelected} disabled={toShare.length === 0 || busy || !shares}>
          {busy ? 'Saving…' : 'Share folders'}
        </button>
      </footer>
    </>
  )
}

interface ReadOnlySwitchProps {
  name: string
  readOnly: boolean
  disabled: boolean
  onChange: (readOnly: boolean) => void
}

function ReadOnlySwitch({ name, readOnly, disabled, onChange }: ReadOnlySwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={readOnly}
      aria-label={'Read only: ' + name}
      title={readOnly ? 'Other devices can only read this folder' : 'Other devices can paste into this folder'}
      className="shares-switch"
      disabled={disabled}
      onClick={() => onChange(!readOnly)}
    >
      <span className="shares-switch-track" aria-hidden="true" />
      Read only
    </button>
  )
}
