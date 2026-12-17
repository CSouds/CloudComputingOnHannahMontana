// Sizes use 1000-based units, matching the "48 KB" and "600 MB" in the design mockups.
export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit += 1
  }
  const rounded = unit === 0 || value >= 100 ? Math.round(value) : Math.round(value * 10) / 10
  return `${rounded} ${units[unit]}`
}

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

const typeLabels: Record<string, string> = {
  pdf: 'PDF document',
  xlsx: 'Spreadsheet',
  xls: 'Spreadsheet',
  csv: 'Spreadsheet',
  txt: 'Text document',
  md: 'Text document',
  docx: 'Document',
  pptx: 'Presentation',
  mp4: 'Video',
  mov: 'Video',
  png: 'Image',
  jpg: 'Image',
  jpeg: 'Image',
  zip: 'Archive',
}

export function fileTypeLabel(name: string): string {
  const extension = extensionOf(name)
  return typeLabels[extension] ?? (extension ? `${extension.toUpperCase()} file` : 'File')
}
