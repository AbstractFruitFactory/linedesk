// What the Contacts page shows and what is selected. It keeps its place while a call is open,
// so Esc in that call comes back to the same contact, search and row.
import { dialogOf, useDialogPlace } from '../shell/dialogAddress.ts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { setPageKeys } from '../shell/keys.ts'
import { contactHash, contactIdOf } from '../shell/useRoute.ts'
import { useRows } from '../store.tsx'
import { useLoadState } from '../ui/LoadStates.tsx'
import { contactRows, filterContactRows } from './model.ts'

export const CONTACT_SEARCH_ID = 'contact-search'

/** `searching`: the search field is open in the header (like the inbox's). */
export type Place = { query: string; searching: boolean; cursorId: string | null; openId: string | null }
let remembered: Place = { query: '', searching: false, cursorId: null, openId: null }

/** The place a `#contacts/<id>` link asks for: that contact open and under the cursor; any other hash keeps `place`. */
export function placeFromHash(place: Place, hash: string): Place {
  const id = contactIdOf(hash)
  return id ? { ...place, cursorId: id, openId: id } : place
}

/** Focus the search field (rendered by then: openSearch flushes the render first). */
function focusSearch() {
  const el = document.getElementById(CONTACT_SEARCH_ID) as HTMLInputElement | null
  el?.focus()
  el?.select()
}

/** `remove` deletes a contact (with undo); it is the page's # key. */
export function useContactsPage({ remove }: { remove: (contactId: string) => void }) {
  const contacts = useRows('contacts')
  const calls = useRows('calls')
  // A link to one contact (`#contacts/<id>`) opens it; otherwise the page is where it was left.
  const [place, setPlace] = useState(() => placeFromHash(remembered, window.location.hash))
  // The New contact form has its own address (`#contacts/new`): a link opens it, Back closes it.
  const [creating, showCreate, hideCreate] = useDialogPlace('contacts/new')
  const [addressSeen, setAddressSeen] = useState(0)
  useEffect(() => {
    remembered = place
  }, [place])
  // The address names the open contact, so the panel can be shared and stays open on reload (replaced: Back leaves
  // the page, it does not step through contacts).
  // biome-ignore lint/correctness/useExhaustiveDependencies: addressSeen runs it again after the address changed
  useEffect(() => {
    const now = window.location.hash.split('?')[0]!
    const want = place.openId ? contactHash(place.openId) : '#contacts'
    // Not while a dialog of the page is in the address (New contact, Import): that address is theirs.
    if (now !== want && /^#contacts(\/|$)/.test(now) && !dialogOf(now)) window.history.replaceState(null, '', want)
    // Also after the address changed under an open contact (the New contact form closed after a save).
  }, [place.openId, addressSeen])
  // A contact link opened while the page is shown (pasted, or Back/Forward).
  useEffect(() => {
    const onHash = () => {
      setPlace(p => placeFromHash(p, window.location.hash))
      setAddressSeen(n => n + 1)
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const all = useMemo(() => contactRows(contacts, calls), [contacts, calls])
  const rows = useMemo(() => filterContactRows(all, place.query), [all, place.query])
  const cursor = rows.find(r => r.contact.id === place.cursorId) ?? rows[0]
  const opened = all.find(r => r.contact.id === place.openId)
  // A link to a contact that is not there (deleted, merged, the test-call contact): the list, without the panel.
  const loaded = useLoadState('contacts') === 'ready'
  useEffect(() => {
    if (loaded && place.openId && !opened) setPlace(p => ({ ...p, openId: null }))
  }, [loaded, place.openId, opened])
  // A contact just added shows up once it is synced; then its record opens.
  const [awaiting, setAwaiting] = useState<string | null>(null)
  useEffect(() => {
    const added = awaiting && all.find(r => r.contact.phone === awaiting)
    if (!added) return
    setAwaiting(null)
    hideCreate()
    setPlace(p => ({
      ...p,
      query: '',
      searching: false,
      cursorId: added.contact.id,
      openId: added.contact.id,
    }))
  }, [awaiting, all, hideCreate])

  const update = (next: Partial<Place>) => setPlace(p => ({ ...p, ...next }))
  const select = (id: string) => update({ cursorId: id, openId: place.openId ? id : null }) // an open record follows the cursor
  const open = (id: string) => {
    hideCreate()
    update({ cursorId: id, openId: id })
  }
  const startCreate = () => {
    update({ openId: null })
    showCreate()
  }
  // The field renders and takes the focus in the same task, so a key typed right after the click goes into it,
  // not to the page's shortcuts (a frame later, "z" ran Undo).
  const openSearch = () => {
    flushSync(() => update({ searching: true }))
    focusSearch()
  }
  const closeSearch = () => update({ searching: false, query: '', cursorId: null })
  /** Clear search on a search without hits: the field stays open, empty, with the caret in it. */
  const clearQuery = () => {
    flushSync(() => update({ query: '', cursorId: null }))
    focusSearch()
  }
  function step(by: number) {
    const i = cursor ? rows.indexOf(cursor) : -1
    const next = rows[Math.max(0, Math.min(rows.length - 1, i + by))]
    if (next) select(next.contact.id)
  }

  const keys = useRef<(key: string) => boolean>(() => false)
  keys.current = key => {
    if (key === 'j' || key === 'J' || key === 'ArrowDown') step(1)
    else if (key === 'k' || key === 'K' || key === 'ArrowUp') step(-1)
    else if ((key === 'Enter' || key === 'o') && cursor) open(cursor.contact.id)
    else if (key === '/') openSearch()
    else if (key === 'n') startCreate()
    else if (key === '#' && cursor) remove(cursor.contact.id)
    else if (key === 'Escape' && creating) hideCreate()
    else if (key === 'Escape' && place.openId) update({ openId: null })
    else if (key === 'Escape' && place.searching) closeSearch()
    else return false
    return true
  }
  useEffect(() => {
    setPageKeys(key => keys.current(key))
    return () => setPageKeys(null)
  }, [])

  return {
    all,
    rows,
    cursor,
    opened,
    query: place.query,
    searching: place.searching,
    openSearch,
    closeSearch,
    clearQuery,
    creating,
    startCreate,
    stopCreate: hideCreate,
    added: (phone: string) => setAwaiting(phone),
    setQuery: (query: string) => update({ query, cursorId: null }),
    hover: (id: string) => update({ cursorId: id }),
    open,
    close: () => update({ openId: null }),
  }
}
