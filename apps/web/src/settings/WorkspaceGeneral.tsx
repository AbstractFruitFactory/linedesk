// Workspace settings › General: what is the same for the whole workspace (LIN-837). On top one card says who the
// business is: its icon, its name and one line with the kind of business, the country and the time there. Edit (members:
// Details) opens the fields under it: the business name (workspace.rename), the workspace icon (WorkspaceIconField),
// the kind of business (LIN-680), the country (Automatic until set: workspace-locale.ts), the time zone (Hours &
// holidays links here) and the value of a booked appointment (also set from the Insights summary). Owners and admins
// change them; members see them, with one note on top saying why they can't. Under Calls, lines as on Server admin ›
// Features: Recordings and, for owners and admins, Export calls. `#workspace/general/edit`, `…/recordings` and
// `…/export` open the part they name.
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { useT } from '@linedesk/i18n/react'
import { showAppointmentValue } from '../insights/Insights.tsx'
import { useRun } from '../store.tsx'
import { Input } from '../ui/form.tsx'
import { LinkButton } from '../ui/AppLink.tsx'
import { Loading, Skeleton } from '../ui/LoadStates.tsx'
import { AppointmentValue } from './AppointmentValue.tsx'
import { useAppointmentsInUse } from './appointmentsInUse.ts'
import { TimeZoneSelect } from './BusinessHours.tsx'
import { Field, FollowsLine, ReadOnlyNote } from './fields.tsx'
import { rejectionText } from '../shell/rejections.ts'
import {
  callAction,
  patchWorkspaceSettings,
  refreshWorkspaceSettings,
  useWorkspaceSettings,
  useWriteAction,
} from './settings-api.ts'
import { renameCheck, saveRename } from './workspaceGeneral.ts'
import { CountrySelect } from './CountrySelect.tsx'
import { clockIn, timeZoneLabel } from './timeZones.ts'
import { AUTOMATIC, explicitCountryPatch } from './workspaceLocaleModel.ts'
import { WorkspaceIconField } from './WorkspaceIconField.tsx'
import { refreshGoLiveChecklist } from '../inbox/GoLiveChecklist.tsx'
import { Select } from '../ui/controls.tsx'
import { kindLabel, kindOptions } from './businessKind.ts'
import { type BusinessKind, phoneCountryName, type WorkspaceCountrySource } from '@linedesk/actions'
import { i18n } from '../i18n/index.tsx'
import { useNow } from './TimeZonePicker.tsx'
import { FeatureLine, LineGroup, useOpenLines } from '../admin/FeatureLine.tsx'
import '../admin/admin.css'
import { WorkspaceMark, workspaceIconOf } from '../shell/WorkspaceMark.tsx'
import { useWorkspaces } from '../shell/WorkspaceSwitcher.tsx'
import { tabWorkspace } from '../tabWorkspace.ts'
import { Button } from '../ui/kit.tsx'
import { sectionParts } from '../ui/SettingsLayout.tsx'
import { movedHash } from '../shell/useRoute.ts'
import { ExportCalls } from './ExportCalls.tsx'
import { Recordings, useRecordingState } from './Recordings.tsx'
import { zoneCity } from './timeZones.ts'

/** Where an automatic country comes from ("from your assistant's number"); null when there is nothing to name. */
const countrySourceLabel = (source: WorkspaceCountrySource): string | null =>
  source === 'default' || source === 'explicit' ? null : i18n().t('settings.general.country.source', { source })

/**
 * A setting that reads as its value: "Plumbing & HVAC · from your website · Change" (LIN-766). Change turns the row into
 * the setting's control; a pick (or Esc) turns it back. Members see the value without Change.
 */
function ValueOrControl({
  id,
  value,
  source,
  canEdit,
  control,
}: {
  id: string
  value: string
  /** Where the value comes from, or what goes with it ("1:46 PM now"); null: nothing. */
  source?: string | null
  canEdit: boolean
  /** Today's control; `done` turns the row back into the value. */
  control: (done: () => void) => ReactNode
}) {
  const t = useT()
  const [changing, setChanging] = useState(false)
  const change = () => {
    setChanging(true)
    // The control takes the focus, so the keyboard goes on where the pointer was.
    setTimeout(() => document.getElementById(id)?.focus(), 0)
  }
  const done = () => {
    setChanging(false)
    setTimeout(() => document.getElementById(`${id}-change`)?.focus(), 0)
  }
  if (changing)
    return (
      <div
        role="group"
        className="ws-changing"
        onKeyDown={e => {
          // Esc puts the value back (a list that is open closes first and marks the key as handled).
          if (e.key !== 'Escape' || e.defaultPrevented) return
          e.preventDefault()
          e.stopPropagation()
          done()
        }}
      >
        {control(done)}
      </div>
    )
  return (
    <div className="ws-value">
      <span className="ws-value-text" id={id}>
        {value}
      </span>
      {source && <span className="ws-value-source">· {source}</span>}
      {canEdit && (
        <LinkButton id={`${id}-change`} title={t('settings.general.changeTitle', { what: value })} onClick={change}>
          {t('settings.general.change')}
        </LinkButton>
      )}
    </div>
  )
}

type Props = {
  canEdit: boolean
  name: string
  /** After a rename: the menu and the workspace switcher show the new name at once (App, renamedWorkspace). */
  onRenamed: (name: string) => void
  toast: (text: string) => void
}

type Line = 'recordings' | 'export'

/** What a link into General opens (`#workspace/general/<part>`): the fields (`edit`) or one of the lines. */
function linkedPart(): { edit: boolean; lines: Line[] } {
  const address = typeof window === 'undefined' ? '' : window.location.hash
  // An old link (`#workspace/recordings`) may still be in the address: the router rewrites it after this reads it.
  const { item } = sectionParts('workspace', movedHash(address) ?? address)
  return { edit: item === 'edit', lines: item === 'recordings' || item === 'export' ? [item] : [] }
}

/**
 * General: the business card (Edit opens its fields) and the Calls lines. The section the page opens at, and the one
 * whose settings an AI agent can change (the top bar's "Edit with AI", AgentChange.tsx; the team, numbers, recordings,
 * API keys and the danger zone it cannot).
 */
export function WorkspaceGeneral({ canEdit, name, onRenamed, toast }: Props) {
  const t = useT()
  const [linked] = useState(linkedPart)
  const [editing, setEditing] = useState(linked.edit)
  const line = useOpenLines<Line>(linked.lines)
  const recording = useRecordingState()
  // A link to a part while General is already open (Hours' "change the time zone"): it opens too.
  useEffect(() => {
    const onHash = () => {
      const part = linkedPart()
      if (part.edit) setEditing(true)
      for (const id of part.lines) if (!line(id).open) line(id).onToggle()
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [line])
  return (
    <div className="ws-general">
      <section className="k-card ws-identity" aria-label={t('settings.workspace.nav.general.label')}>
        <div className="ws-identity-head">
          <WorkspaceMark name={name} iconUrl={workspaceIconOf(useWorkspaces(), tabWorkspace() ?? '')} size="lg" />
          <div className="ws-identity-text">
            <h2>{name}</h2>
            <IdentityLine />
          </div>
          <Button
            size="sm"
            variant={editing ? 'ghost' : 'secondary'}
            aria-expanded={editing}
            aria-controls="ws-general-fields"
            onClick={() => setEditing(open => !open)}
          >
            {editing
              ? t('settings.general.done')
              : canEdit
                ? t('settings.general.edit')
                : t('settings.general.details')}
          </Button>
        </div>
        {editing && (
          <div id="ws-general-fields" className="adm-feature-body">
            <GeneralFields canEdit={canEdit} name={name} onRenamed={onRenamed} toast={toast} />
          </div>
        )}
      </section>
      <LineGroup>{t('settings.general.calls')}</LineGroup>
      <FeatureLine
        title={t('settings.recordings.title')}
        summary={t('settings.recordings.summary')}
        help={recording?.warning ? t('settings.recordings.helpOff') : t('settings.recordings.help')}
        state={recording}
        {...line('recordings')}
      >
        <Recordings canEdit={canEdit} toast={toast} />
      </FeatureLine>
      {/* Members can't export calls (call:export): no line. */}
      {canEdit && (
        <FeatureLine
          title={t('settings.export.title')}
          summary={t('settings.export.description')}
          state={undefined}
          label={t('settings.export.open')}
          {...line('export')}
        >
          <ExportCalls toast={toast} />
        </FeatureLine>
      )}
    </div>
  )
}

/** Under the business name: its kind, its country and the time there ("11:41 PM in Los Angeles"); nothing while loading. */
function IdentityLine() {
  const t = useT()
  const data = useWorkspaceSettings().data
  const now = useNow()
  if (!data) return <Skeleton width={260} height={14} />
  const parts = [
    data.businessKind ? kindLabel(data.businessKind) : null,
    phoneCountryName(data.resolvedCountry ?? 'US', i18n()),
    data.timeZone
      ? t('settings.general.identity.time', { time: clockIn(data.timeZone, now), city: zoneCity(data.timeZone) })
      : null,
  ].filter(Boolean)
  return <span className="help">{parts.join(' · ')}</span>
}

/** The card's fields, opened with Edit (or Details). */
function GeneralFields({ canEdit, name, onRenamed, toast }: Props) {
  const appointments = useAppointmentsInUse()
  return (
    <>
      {/* Members: why nothing here can change, once at the top, not under every field. */}
      {!canEdit && <ReadOnlyNote />}
      <BusinessName canEdit={canEdit} name={name} onRenamed={onRenamed} toast={toast} />
      {/* The note above says it for every field: none of its own under the icon. */}
      <WorkspaceIconField canEdit={canEdit} name={name} readOnlyNote="" toast={toast} />
      <Kind canEdit={canEdit} />
      <Country canEdit={canEdit} />
      <TimeZone canEdit={canEdit} />
      {/* No calendar and no booking yet: nothing to multiply the appointment value by. */}
      {appointments && <Value canEdit={canEdit} toast={toast} />}
    </>
  )
}

/** The business name (the workspace's name): saved on Enter or when the field loses focus; Esc puts it back. */
function BusinessName({ canEdit, name, onRenamed, toast }: Props) {
  const t = useT()
  const write = useWriteAction()
  const [draft, setDraft] = useState(name)
  // Renamed elsewhere (another tab, onboarding): the field follows.
  useEffect(() => setDraft(name), [name])
  const { next, changed, problem } = renameCheck(draft, name)
  // Enter and then leaving the field send one rename, not two.
  const saving = useRef(false)

  // The name is the session's, not a synced row: it changes on screen once the server has saved it.
  function save() {
    if (!changed || problem || saving.current) return
    saving.current = true
    void saveRename(next, {
      write: renamed => write('workspace.rename', { name: renamed }),
      saved: renamed => {
        onRenamed(renamed)
        setDraft(renamed)
        toast(t('settings.general.name.renamed', { name: renamed }))
      },
      refused: reason => {
        setDraft(name)
        toast(rejectionText('workspace.rename', reason))
      },
    }).finally(() => {
      saving.current = false
    })
  }
  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault()
      save()
    } else if (e.key === 'Escape' && draft !== name) {
      e.stopPropagation() // Esc puts the name back; it does not leave the page
      setDraft(name)
    }
  }

  return (
    <Field id="ws-name" label={t('settings.general.name.label')} tip={t('settings.general.name.tip')} error={problem}>
      <Input
        id="ws-name"
        value={draft}
        readOnly={!canEdit}
        invalid={!!problem}
        autoComplete="organization"
        onChange={e => setDraft(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={save}
      />
    </Field>
  )
}

/**
 * Saves the country, then reads the settings again: what Automatic stands for, the language that follows the country
 * and the currency of an unset appointment value are worked out by the API.
 */
async function saveCountry(change: { country: string | null }) {
  try {
    await callAction('workspace.updateSettings', change)
  } catch (e) {
    console.warn(`could not save the workspace country: ${(e as Error).message}`)
  }
  // Also after a failure: the field goes back to what is saved.
  void refreshWorkspaceSettings()
}

/**
 * Where the business is: the default country of phone numbers, the forwarding guide, the holidays and the currency, and
 * how the assistant reads numbers callers say. Automatic until set: from the assistant's number, the business phone or
 * the holiday calendar, else the United States. Saves at once.
 */
function Country({ canEdit }: { canEdit: boolean }) {
  const t = useT()
  const settings = useWorkspaceSettings()
  const data = settings.data
  const automatic = useMemo(
    () => ({ country: data?.resolvedCountry ?? 'US', source: data?.countrySource ?? ('default' as const) }),
    [data?.resolvedCountry, data?.countrySource],
  )
  const change = (value: string) => {
    const country = value === AUTOMATIC ? null : value
    patchWorkspaceSettings(country ? explicitCountryPatch(country) : { country })
    void saveCountry({ country })
  }
  return (
    <Field id="ws-country" label={t('settings.general.country.label')} tip={t('settings.general.country.tip')}>
      <Loading
        what={t('settings.general.country.what')}
        loading={!data}
        error={settings.error}
        onRetry={() => void settings.reload()}
        skeleton={<Skeleton shape="field" width="100%" />}
      >
        {data && (
          <ValueOrControl
            id="ws-country"
            canEdit={canEdit}
            value={phoneCountryName(automatic.country, i18n())}
            source={data.country ? null : countrySourceLabel(automatic.source)}
            control={done => (
              <CountrySelect
                id="ws-country"
                value={data.country ?? AUTOMATIC}
                automatic={automatic}
                served={data.servedCountries}
                onChange={value => {
                  change(value)
                  done()
                }}
              />
            )}
          />
        )}
      </Loading>
    </Field>
  )
}

/**
 * Saves a setting put back to following the country, then reads the settings again: the value it now has (the
 * country's main time zone, its currency) is worked out by the API.
 */
async function saveFollow(change: { timeZone: null } | { jobValueCurrency: null }) {
  try {
    await callAction('workspace.updateSettings', change)
  } catch (e) {
    console.warn(`could not go back to the country default: ${(e as Error).message}`)
  }
  void refreshWorkspaceSettings()
}

/**
 * The kind of business (LIN-680): picked in onboarding; it decides which go-live steps show (a calendar, Shopify, a
 * support mailbox). Saves at once; the checklist is read again so its steps follow.
 */
function Kind({ canEdit }: { canEdit: boolean }) {
  const t = useT()
  const write = useWriteAction()
  const settings = useWorkspaceSettings()
  const data = settings.data
  const change = (businessKind: BusinessKind | typeof NO_KIND) => {
    if (!businessKind || businessKind === data?.businessKind) return
    patchWorkspaceSettings({ businessKind })
    // Saved, then the go-live checklist is read again: its steps follow the new kind without a reload.
    void write('workspace.updateSettings', { businessKind })
      .then(() => refreshGoLiveChecklist())
      .catch(e => {
        console.warn(`could not save the kind of business: ${(e as Error).message}`)
        void refreshWorkspaceSettings()
      })
  }
  return (
    <Field id="ws-kind" label={t('settings.general.kind.label')} tip={t('settings.general.kind.tip')}>
      <Loading
        what={t('settings.general.kind.what')}
        loading={!data}
        error={settings.error}
        onRetry={() => void settings.reload()}
        skeleton={<Skeleton shape="field" width="100%" />}
      >
        {data && !data.businessKind && (
          // Never picked: the list stays out, so the kind gets picked.
          <Select<BusinessKind | typeof NO_KIND>
            id="ws-kind"
            label={t('settings.general.kind.label')}
            value={NO_KIND}
            options={kindOptions()}
            onChange={change}
            disabled={!canEdit}
          />
        )}
        {data?.businessKind && (
          <ValueOrControl
            id="ws-kind"
            canEdit={canEdit}
            value={kindLabel(data.businessKind)}
            control={done => (
              <Select<BusinessKind | typeof NO_KIND>
                id="ws-kind"
                label={t('settings.general.kind.label')}
                value={data.businessKind ?? NO_KIND}
                options={kindOptions()}
                onChange={kind => {
                  change(kind)
                  done()
                }}
              />
            )}
          />
        )}
      </Loading>
    </Field>
  )
}
/** "Choose…" while no kind was ever picked (a workspace from before kinds). */
const NO_KIND = ''

/**
 * The workspace's time zone: the date and time the assistant is told, and what business hours mean. It follows the
 * country (moves into it when the country changes) until one is picked here. Saves at once.
 */
function TimeZone({ canEdit }: { canEdit: boolean }) {
  const t = useT()
  const run = useRun()
  const settings = useWorkspaceSettings()
  const data = settings.data
  const zone = data?.timeZone
  const now = useNow()
  const change = (timeZone: string) => {
    if (timeZone === zone) return
    patchWorkspaceSettings({ timeZone, timeZoneFollowsCountry: false })
    void run('workspace.updateSettings', { timeZone })
  }
  const followCountry = () => {
    patchWorkspaceSettings({
      timeZoneFollowsCountry: true,
      ...(data?.countryTimeZone ? { timeZone: data.countryTimeZone } : {}),
    })
    void saveFollow({ timeZone: null })
  }
  return (
    <Field id="ws-time-zone" label={t('settings.general.timeZone.label')} tip={t('settings.general.timeZone.tip')}>
      <Loading
        what={t('settings.general.timeZone.what')}
        loading={!zone}
        error={settings.error}
        onRetry={() => void settings.reload()}
        skeleton={<Skeleton shape="field" width="100%" />}
      >
        {zone && (
          <ValueOrControl
            id="ws-time-zone"
            canEdit={canEdit}
            value={timeZoneLabel(zone)}
            source={t('settings.general.timeZone.now', { time: clockIn(zone, now) })}
            control={done => (
              <TimeZoneSelect
                id="ws-time-zone"
                value={zone}
                onChange={value => {
                  change(value)
                  done()
                }}
                countryDefault={data?.countryTimeZone}
              />
            )}
          />
        )}
        {zone && data?.timeZoneFollowsCountry !== undefined && (
          <FollowsLine
            source="country"
            follows={data.timeZoneFollowsCountry}
            sourceDefault={timeZoneLabel(data.countryTimeZone ?? zone)}
            controlId="ws-time-zone"
            onReset={canEdit && data.countryTimeZone ? followCountry : undefined}
          />
        )}
      </Loading>
    </Field>
  )
}

/** What one booked appointment is worth on average: Insights multiplies it by the booked appointments. */
function Value({ canEdit, toast }: { canEdit: boolean; toast: (text: string) => void }) {
  const t = useT()
  const query = useWorkspaceSettings()
  const settings = query.data
  return (
    <Field id="ws-appointment-value" label={t('settings.general.value.label')} tip={t('settings.general.value.tip')}>
      <Loading
        what={t('settings.general.value.what')}
        loading={!settings}
        error={query.error}
        onRetry={() => void query.reload()}
        skeleton={
          <span className="sk-inline">
            <Skeleton shape="field" width={185} />
            <Skeleton shape="field" width={82} />
          </span>
        }
      >
        {settings && (
          <AppointmentValue
            id="ws-appointment-value"
            value={settings.jobValueCents}
            currency={settings.jobValueCurrency ?? 'USD'}
            countryDefault={settings.countryCurrency}
            canEdit={canEdit}
            onSaved={(cents, currency) => showAppointmentValue(cents, currency)}
            toast={toast}
          />
        )}
        {settings?.jobValueCurrencyFollowsCountry !== undefined && (
          <FollowsLine
            source="country"
            what="currency"
            controlId="ws-appointment-value"
            follows={settings.jobValueCurrencyFollowsCountry}
            sourceDefault={settings.countryCurrency ?? 'USD'}
            onReset={
              canEdit && settings.countryCurrency
                ? () => {
                    patchWorkspaceSettings({ jobValueCurrencyFollowsCountry: true })
                    void saveFollow({ jobValueCurrency: null })
                  }
                : undefined
            }
          />
        )}
      </Loading>
    </Field>
  )
}
