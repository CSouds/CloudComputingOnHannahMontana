import { useCallback, useEffect, useState } from 'react'
import { useLocation, useOutletContext, useSearchParams } from 'react-router'
import AppNotice from '../../layout/AppNotice'
import { pushTransferError } from '../../layout/transferBars'
import type { Device } from '../../services/devices'
import { getDeviceShares } from '../../services/files'
import type { FileClipboard } from '../../services/files.types'
import { copyItem } from '../../services/transfers'
import { useGroupDevices } from '../../services/useGroupDevices'
import FilePane from './FilePane'
import {
  getPersistedFilesState,
  setPersistedActivePane,
  setPersistedOpenedQuery,
  updatePaneState,
  type PaneState,
} from './filesState'
import './FilesPage.css'

// Dual-pane explorer across every device: browse or drag and drop between either side.
export default function FilesPage() {
  const { result, error } = useGroupDevices()
  const { search } = useLocation()
  const [params] = useSearchParams()
  const initial = getPersistedFilesState()
  const [leftState, setLeftState] = useState<PaneState>(initial.left)
  const [rightState, setRightState] = useState<PaneState>(initial.right)
  const [activePane, setActivePane] = useState<'left' | 'right'>(initial.activePane)
  const [clipboard, setClipboard] = useOutletContext<[FileClipboard | null, (next: FileClipboard | null) => void]>()
  const [dragPayload, setDragPayload] = useState<FileClipboard | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  const devices = result?.devices
  const destinationId = params.get('deviceId')
  const shareId = params.get('shareId')
  const destinationPath = params.get('path') ?? ''

  const changePaneState = useCallback((paneId: 'left' | 'right', updater: (prev: PaneState) => PaneState) => {
    updatePaneState(paneId, updater)
    if (paneId === 'left') setLeftState(updater)
    else setRightState(updater)
  }, [])

  const activatePane = useCallback((paneId: 'left' | 'right') => {
    setPersistedActivePane(paneId)
    setActivePane(paneId)
  }, [])

  // Resolve a "Go to Files" link into the left pane only once per unique query string.
  useEffect(() => {
    if (!destinationId || !shareId || !devices) return
    if (getPersistedFilesState().openedQuery === search) return
    setPersistedOpenedQuery(search)

    const match = devices.find((device) => device.id === destinationId)
    if (!match?.online) {
      setNotice('The destination is offline or no longer in this group.')
      return
    }
    const controller = new AbortController()
    getDeviceShares(destinationId, controller.signal)
      .then((shares) => {
        if (controller.signal.aborted) return
        const share = shares.find((item) => item.id === shareId)
        if (share) {
          changePaneState('left', (prev) => ({
            ...prev,
            place: { deviceId: destinationId, share, path: destinationPath.split('/').filter(Boolean) },
            selected: [],
          }))
          activatePane('left')
        } else {
          setNotice('The destination folder is no longer shared.')
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return
        setNotice(err instanceof Error ? err.message : 'Could not open the destination.')
      })
    return () => controller.abort()
  }, [destinationId, shareId, destinationPath, devices, search, changePaneState, activatePane])

  const enqueueCopy = useCallback(async (
    payload: FileClipboard,
    targetDevice: Device,
    targetShareId: string,
    targetPath: string[],
  ) => {
    setNotice(null)
    const destPath = targetPath.join('/')
    const route = `${payload.deviceName} → ${targetDevice.displayName}`
    for (const item of payload.items) {
      try {
        await copyItem({
          name: item.name,
          folder: item.kind === 'folder',
          source: payload.deviceName,
          destination: targetDevice.displayName,
          size: item.sizeBytes ?? 0,
          operation: {
            source: payload.deviceId,
            sourceShare: item.shareId,
            sourcePath: item.sourcePath,
            destination: targetDevice.id,
            destinationShare: targetShareId,
            destinationPath: destPath,
          },
        })
      } catch (err) {
        pushTransferError(item.name, err instanceof Error ? err.message : 'Could not start the copy.', route)
      }
    }
  }, [])

  if (!devices) return <AppNotice>{error}</AppNotice>

  return (
    <section className="files">
      {(notice ?? error) && <AppNotice>{notice ?? error}</AppNotice>}

      <div className="files-panes">
        <FilePane
          paneId="left"
          label="Left"
          active={activePane === 'left'}
          devices={devices}
          paneState={leftState}
          onPaneStateChange={(updater) => changePaneState('left', updater)}
          clipboard={clipboard}
          onCopy={setClipboard}
          dragPayload={dragPayload}
          onDragPayload={setDragPayload}
          onEnqueueCopy={enqueueCopy}
          onNotice={setNotice}
          pending={pending}
          setPending={setPending}
          onActivate={() => activatePane('left')}
        />
        <FilePane
          paneId="right"
          label="Right"
          active={activePane === 'right'}
          devices={devices}
          paneState={rightState}
          onPaneStateChange={(updater) => changePaneState('right', updater)}
          clipboard={clipboard}
          onCopy={setClipboard}
          dragPayload={dragPayload}
          onDragPayload={setDragPayload}
          onEnqueueCopy={enqueueCopy}
          onNotice={setNotice}
          pending={pending}
          setPending={setPending}
          onActivate={() => activatePane('right')}
        />
      </div>
    </section>
  )
}
