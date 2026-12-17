import { getOnlineDeviceIds } from '../../services/devices'
import { useGroupDevices } from '../../services/useGroupDevices'
import DeviceGraph from './DeviceGraph'
import RecentTransfers from '../transfers/RecentTransfers'

export default function HomePage() {
  const { result, error } = useGroupDevices()

  // Keep showing the last good graph if a refresh fails; only show errors before the first load.
  if (!result) return error ? <p>{error}</p> : null

  const currentDevice = result.devices.find((device) => device.id === result.currentDeviceId)
  if (!currentDevice) return <p>This device is not in its group's device list.</p>
  const peers = result.devices.filter((device) => device.id !== result.currentDeviceId)

  return (
    <>
      <DeviceGraph
        currentDevice={currentDevice}
        peers={peers}
        onlineDeviceIds={getOnlineDeviceIds(result.devices)}
      />
      <RecentTransfers />
    </>
  );
}
