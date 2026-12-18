import { ArrowRight, CircleCheck, Folder, X } from 'lucide-react'
import { Link } from 'react-router'
import type { CompletedTransfer } from '../../services/transfers'
import getTransferIcon from './getTransferIcon'

interface RecentTransferItemProps {
  item: CompletedTransfer
  clearing?: boolean
  onClear?: () => void
}

export default function RecentTransferItem({ item, clearing = false, onClear }: RecentTransferItemProps) {
  const target = item.destinationLocation
  const url = target?.share ? '/files?' + new URLSearchParams({
    deviceId: target.device, shareId: target.share, path: target.path,
  }) : '/files'
  const FileIcon = getTransferIcon(item.name, item.type)

  return (
    <li className="recent-transfer-item">
      <FileIcon className="recent-transfer-icon" size={18} strokeWidth={1.6} aria-hidden="true" />
      <span className="recent-transfer-name" title={item.name}>{item.name}</span>
      <span className="recent-transfer-route" title={`${item.source} → ${item.destination}`}>
        <span>{item.source}</span>
        <ArrowRight size={13} aria-label="to" />
        <span>{item.destination}</span>
      </span>
      <span className="recent-transfer-size">{item.size}</span>
      <span className="recent-transfer-completed" role="img" aria-label="Completed">
        <CircleCheck size={17} aria-hidden="true" />
      </span>
      <Link className="recent-transfer-files" to={url} aria-label={`Open destination for ${item.name}`}>
        <Folder size={14} aria-hidden="true" /> Open folder
      </Link>
      {onClear && (
        <button
          type="button"
          className="recent-transfer-clear"
          disabled={clearing}
          onClick={onClear}
          aria-label={`Clear ${item.name}`}
          title="Clear"
        >
          <X size={16} aria-hidden="true" />
        </button>
      )}
    </li>
  )
}
