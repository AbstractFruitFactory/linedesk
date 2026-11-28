// A list for the admin pages: search, sorting by a column, a keyboard cursor (J/K, Enter opens,
// / searches) and a click that opens the row. `rowActions` adds quick actions in a column of their own at the end of
// a row, so they never cover a cell's text. A list whose rows have no page of their own (Partners) leaves out
// `onOpen`: a row then opens nothing, and Enter moves focus to its actions.
//
// The frame's parts are exported for lists that page or filter on the server (Audit log, Billing › Review and Stripe
// events): `ListSearch` (the search field on top) and `ListTable` (the headings, the rows and the empty line), in
// `ListCard`. So every admin list has one look, whether it sorts in the browser or not.
import { useT } from '@linedesk/i18n/react'
import { type KeyboardEvent, type ReactNode, type Ref, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { cx, Icon } from '../ui/kit.tsx'
import { ShortcutHints } from '../ui/listPage.tsx'
import { type SortDir, sortRows } from './model.ts'
import { ColumnHeads, ListEmpty } from '../ui/list.tsx'

export type Column<T> = {
  key: string
  label: string
  render: (row: T) => ReactNode
  /** Sortable when set. */
  sort?: (row: T) => string | number | null
  firstDir?: SortDir
  numeric?: boolean
  /** Hidden on narrow screens. */
  wide?: boolean
}

/** Keys the list handles; admin mode routes them here while the list is shown. */
export type ListKeys = (key: string) => boolean

/** The raised card a list sits in. */
export function ListCard({ children }: { children: ReactNode }) {
  return <div className="k-card adm-listcard">{children}</div>
}

/** The search field on top of a list; / focuses it (AdminMode routes the key). */
export function ListSearch({
  value,
  onChange,
  label,
  inputRef,
  onKeyDown,
}: {
  value: string
  onChange: (value: string) => void
  label: string
  inputRef?: Ref<HTMLInputElement>
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void
}) {
  return (
    <label className="k-input adm-search">
      <Icon name="search" size={15} />
      <input
        ref={inputRef}
        value={value}
        placeholder={label}
        aria-label={label}
        onChange={e => onChange(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <kbd className="k-kbd">/</kbd>
    </label>
  )
}

type TableProps<T> = {
  rows: readonly T[]
  rowId: (row: T) => string
  columns: Column<T>[]
  /** The table's name for screen readers. */
  label: string
  /** The column the rows are sorted by now; with `onSort`, the sortable headings are buttons. */
  sort?: { key: string; dir: SortDir }
  onSort?: (column: Column<T>) => void
  /** The keyboard cursor's row (J/K); leave out for a list without one. */
  cursor?: number
  onCursor?: (index: number) => void
  onOpen?: (row: T) => void
  rowActions?: (row: T) => ReactNode
  /** The line in place of the rows when there are none (the headings stay above it). */
  empty: ReactNode
  className?: string
  listRef?: Ref<HTMLDivElement>
}

/** The headings, the rows and the empty line of an admin list. */
export function ListTable<T>({
  rows,
  rowId,
  columns,
  label,
  sort,
  onSort,
  cursor,
  onCursor,
  onOpen,
  rowActions,
  empty,
  className,
  listRef,
}: TableProps<T>) {
  const t = useT()
  return (
    <div
      className={cx('adm-list', rowActions && 'adm-list-acts', !onOpen && 'adm-list-static', className)}
      role="table"
      aria-label={label}
      ref={listRef}
    >
      <ColumnHeads
        table
        flat
        className="adm-row adm-row-head"
        labels={columns.map(c => ({
          label: c.label,
          className: cx('adm-cell', c.numeric && 'adm-num', c.wide && 'adm-wide'),
          sort: c.sort && onSort ? (sort?.key === c.key ? sort.dir : null) : undefined,
          onSort: c.sort && onSort ? () => onSort(c) : undefined,
          sortTitle: t('admin.list.sortBy', { column: c.label }),
        }))}
        trailing={
          rowActions && (
            <div role="columnheader" className="adm-cell adm-cell-acts" aria-label={t('admin.actions.menu')} />
          )
        }
      />
      {rows.map((row, i) => (
        <div
          key={rowId(row)}
          role="row"
          tabIndex={-1}
          data-row-id={rowId(row)}
          data-cursor={cursor === undefined ? undefined : i === cursor}
          className={cx('adm-row', i === cursor && 'is-cursor')}
          onMouseEnter={onCursor && (() => onCursor(i))}
          onClick={onOpen && (() => onOpen(row))}
        >
          {columns.map(c => (
            <div
              key={c.key}
              role="cell"
              data-label={c.label}
              className={cx('adm-cell', c.numeric && 'adm-num', c.wide && 'adm-wide')}
            >
              {c.render(row)}
            </div>
          ))}
          {rowActions && <div className="adm-cell adm-cell-acts">{rowActions(row)}</div>}
        </div>
      ))}
      {!rows.length && <ListEmpty>{empty}</ListEmpty>}
    </div>
  )
}

type Props<T> = {
  rows: readonly T[]
  rowId: (row: T) => string
  columns: Column<T>[]
  initialSort: { key: string; dir: SortDir }
  searchText: (row: T) => string
  searchLabel: string
  /** The table's name for screen readers ("Workspaces"); the search label when not given. */
  label?: string
  /** Opens a row (click, Enter). Without it a row opens nothing and Enter focuses the row's first action. */
  onOpen?: (row: T) => void
  keysRef: { current: ListKeys | null }
  empty: ReactNode
  /** Quick actions in the last column of a row (icons on hover, focus or the cursor; a ⋯ menu on phones and touch). */
  rowActions?: (row: T) => ReactNode
  /** A class on the list, for its column widths (Workspaces: the number in full). */
  className?: string
}

export function AdminList<T>({
  rows,
  rowId,
  columns,
  initialSort,
  searchText,
  searchLabel,
  label,
  onOpen,
  keysRef,
  empty,
  rowActions,
  className,
}: Props<T>) {
  const t = useT()
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState(initialSort)
  const [cursor, setCursor] = useState(0)
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    const found = q ? rows.filter(r => searchText(r).toLowerCase().includes(q)) : rows
    const column = columns.find(c => c.key === sort.key)
    return column?.sort ? sortRows(found, column.sort, sort.dir) : [...found]
  }, [rows, query, sort, columns, searchText])
  const at = Math.min(cursor, Math.max(0, shown.length - 1))
  /** Enter on a row: open it, or without a page of its own focus its first action that is shown (icon or ⋯). */
  const enter = useCallback(
    (row: T | undefined) => {
      if (!row) return
      if (onOpen) return onOpen(row)
      const buttons = list.current?.querySelectorAll<HTMLButtonElement>('[data-cursor="true"] .adm-cell-acts button')
      Array.from(buttons ?? [])
        .find(b => b.offsetParent !== null)
        ?.focus()
    },
    [onOpen],
  )

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll the cursor row into view whenever the cursor moves
  useEffect(() => {
    list.current?.querySelector('[data-cursor="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [at])
  useEffect(() => {
    keysRef.current = key => {
      if (key === '/') search.current?.focus()
      else if (key === 'j' || key === 'ArrowDown') setCursor(Math.min(at + 1, shown.length - 1))
      else if (key === 'k' || key === 'ArrowUp') setCursor(Math.max(at - 1, 0))
      else if (key === 'Enter' && shown[at]) enter(shown[at])
      else return false
      return true
    }
    return () => {
      keysRef.current = null
    }
  }, [keysRef, at, shown, enter])

  const toggle = (column: Column<T>) =>
    setSort(s =>
      s.key === column.key
        ? { key: s.key, dir: s.dir === 'asc' ? 'desc' : 'asc' }
        : { key: column.key, dir: column.firstDir ?? 'asc' },
    )

  return (
    <>
      <ListCard>
        <ListSearch
          inputRef={search}
          value={query}
          label={searchLabel}
          onChange={value => {
            setQuery(value)
            setCursor(0)
          }}
          onKeyDown={e => {
            if (e.key === 'ArrowDown' || e.key === 'Enter') {
              e.preventDefault()
              e.currentTarget.blur()
              if (e.key === 'Enter') enter(shown[at])
            }
          }}
        />
        <ListTable
          rows={shown}
          rowId={rowId}
          columns={columns}
          label={label ?? searchLabel}
          sort={sort}
          onSort={toggle}
          cursor={at}
          onCursor={setCursor}
          onOpen={onOpen}
          rowActions={rowActions}
          empty={query ? t('admin.list.noMatch', { query }) : empty}
          className={className}
          listRef={list}
        />
      </ListCard>
      <ShortcutHints
        hints={[
          [['⏎'], onOpen ? t('common.shortcut.open') : t('admin.list.actions')],
          [['esc'], t('admin.list.back')],
        ]}
      />
    </>
  )
}
