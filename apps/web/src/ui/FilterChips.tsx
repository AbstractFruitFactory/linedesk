// The one filter chip row (Server admin's views and filters: Workspaces, Users, Partners, Bills, Audit log): a row of
// quiet rounded chips above a list, the picked one outlined in ink. A chip is a button that filters in place
// (`pressed`) or a link to a view with its own address (`href`, `current`). Styles in filter-chips.css.
import type { ComponentProps, ReactNode, Ref } from 'react'
import { useFormat } from '@linedesk/i18n/react'
import { cx } from './kit.tsx'
import './filter-chips.css'

type ChipsProps = {
  /** What the chips choose, for screen readers ("Show bills"). */
  label: string
  /** Links to views of their own: a `nav` instead of a button group. */
  nav?: boolean
  className?: string
  ref?: Ref<HTMLDivElement>
  children: ReactNode
}

export function FilterChips({ label, nav, className, ref, children }: ChipsProps) {
  if (nav)
    return (
      <nav className={cx('k-chips', className)} aria-label={label}>
        {children}
      </nav>
    )
  return (
    <div ref={ref} className={cx('k-chips', className)} role="group" aria-label={label}>
      {children}
    </div>
  )
}

type ChipProps = {
  /** A count after the label, in grey. */
  count?: number | null
  children: ReactNode
} & (
  | ({ href?: undefined; pressed: boolean } & Omit<ComponentProps<'button'>, 'children'>)
  | { href: string; current: boolean; pressed?: undefined }
)

/** One chip: a button that filters (`pressed`), or a link to a view (`href`, `current`). */
export function FilterChip(props: ChipProps) {
  const format = useFormat()
  const { count, children } = props
  const body = (
    <>
      {children}
      {count != null && <span className="k-chip-n">{format.number(count)}</span>}
    </>
  )
  if (props.href !== undefined)
    return (
      <a href={props.href} className="k-chip" aria-current={props.current ? 'page' : undefined}>
        {body}
      </a>
    )
  const { pressed, count: _count, children: _children, className, ...rest } = props
  return (
    <button type="button" {...rest} className={cx('k-chip', className)} aria-pressed={pressed}>
      {body}
    </button>
  )
}
