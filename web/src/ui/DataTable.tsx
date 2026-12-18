import type { ReactNode } from 'react'
import { useBreakpoint } from './useBreakpoint'

export interface Column<T> {
  key: string
  header: string
  cell: (row: T) => ReactNode
  align?: 'left' | 'right'
}

/**
 * Table on tablet/desktop, stacked cards on phones. Lists that can exceed 50 rows must page
 * from the API or wrap this in a virtualized container (performance rule).
 */
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  onRowClick,
  mobileCard,
}: {
  rows: T[]
  columns: Column<T>[]
  rowKey: (row: T) => string
  onRowClick?: (row: T) => void
  mobileCard?: (row: T) => ReactNode
}) {
  const bp = useBreakpoint()
  if (bp === 'phone' && mobileCard) {
    return (
      <ul className="flex flex-col gap-2">
        {rows.map((r) => (
          <li key={rowKey(r)}>
            {onRowClick ? (
              <button type="button" onClick={() => onRowClick(r)} className="w-full text-left">
                {mobileCard(r)}
              </button>
            ) : (
              mobileCard(r)
            )}
          </li>
        ))}
      </ul>
    )
  }
  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-card">
      <table className="w-full text-base">
        <thead className="bg-bg text-sm text-muted">
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col" className={`px-3 py-2 font-semibold ${c.align === 'right' ? 'text-right' : 'text-left'}`}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={rowKey(r)}
              onClick={onRowClick ? () => onRowClick(r) : undefined}
              className={`border-t border-border ${onRowClick ? 'cursor-pointer hover:bg-bg' : ''}`}
            >
              {columns.map((c) => (
                <td key={c.key} className={`px-3 py-3 ${c.align === 'right' ? 'text-right tabular-nums' : ''}`}>
                  {c.cell(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
