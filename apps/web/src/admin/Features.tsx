// Server admin › Features (LIN-747, grouped in LIN-810): what workspaces get on this server, under Phone, Voice and
// Integrations. Each feature is one line with its state and Change, which opens its settings in place; the settings
// are the cards they always were, shown without their own title (CardInline).
import type { CalendarToolsData, OutboundCountriesData } from '@linedesk/actions'
import { T, useT } from '@linedesk/i18n/react'
import { brandName } from '../brand.ts'
import { useQuery } from '../cachedQuery.ts'
import { appLink } from '../ui/AppLink.tsx'
import { FeatureLine, LineGroup, type LineState, onOff, useOpenLines } from '../ui/FeatureLine.tsx'
import { Card } from '../ui/form.tsx'
import { CalendarTools, loadTools, TOOLS_QUERY } from './CalendarTools.tsx'
import { InternationalTransfers, loadTransfers, TRANSFERS_QUERY } from './InternationalTransfers.tsx'
import { ZAPIER_SETTING } from './route.ts'
import {
  CLONING,
  GERMAN_NUMBERS,
  GermanNumbers,
  loadCloning,
  loadGermanNumbers,
  loadZapierApp,
  VoiceCloning,
  ZAPIER_APP,
  Zapier,
} from './SettingsCards.tsx'

function transfersState(data: OutboundCountriesData | undefined, t: ReturnType<typeof useT>): LineState {
  if (!data) return null
  const { limits, countries } = data
  if (!limits.minutesPerWorkspaceDay || !limits.minutesInstallDay || !limits.transferMaxMinutes)
    return { text: t('admin.features.off'), on: false }
  if (!countries.length) return { text: t('admin.features.transfers.own'), on: true, value: true }
  return {
    text: t('admin.features.transfers.more', { count: countries.length }),
    on: true,
    value: true,
  }
}

function calendarState(data: CalendarToolsData | undefined, t: ReturnType<typeof useT>): LineState {
  if (!data) return null
  const modes = Object.values(data.modes)
  const on = modes.filter(mode => mode !== 'off').length
  return {
    text: t('admin.features.calendar.state', { on, total: modes.length }),
    on: on > 0,
    value: true,
  }
}

type FeatureId = 'transfers' | 'german' | 'cloning' | 'calendar' | 'zapier'

export function Features({ focus }: { focus?: string | null }) {
  const t = useT()
  const line = useOpenLines<FeatureId>(focus === ZAPIER_SETTING ? ['zapier'] : [])
  const transfers = useQuery(TRANSFERS_QUERY, loadTransfers).data
  const german = useQuery(GERMAN_NUMBERS, loadGermanNumbers).data
  const cloning = useQuery(CLONING, loadCloning).data
  const calendar = useQuery(TOOLS_QUERY, loadTools).data
  const zapier = useQuery(ZAPIER_APP, loadZapierApp).data
  return (
    <>
      <LineGroup>{t('admin.features.group.phone')}</LineGroup>
      <FeatureLine
        title={t('admin.system.transfers.title')}
        summary={t('admin.features.transfers.summary')}
        state={transfersState(transfers, t)}
        {...line('transfers')}
      >
        <InternationalTransfers />
      </FeatureLine>
      <FeatureLine
        title={t('admin.system.germanNumbers')}
        summary={t('admin.features.german.summary')}
        help={t('admin.system.germanNumbersHelp')}
        state={onOff(german?.on, t)}
        {...line('german')}
      >
        <GermanNumbers />
      </FeatureLine>
      <LineGroup>{t('admin.features.group.voice')}</LineGroup>
      <FeatureLine
        title={t('admin.system.cloning')}
        summary={t('admin.features.cloning.summary')}
        help={t('admin.system.cloningHelp', { brand: brandName() })}
        state={onOff(cloning?.on, t)}
        {...line('cloning')}
      >
        <VoiceCloning />
      </FeatureLine>
      <LineGroup>{t('admin.features.group.integrations')}</LineGroup>
      <FeatureLine
        title={t('admin.settings.calendarTools.title')}
        summary={t('admin.features.calendar.summary')}
        state={calendarState(calendar, t)}
        {...line('calendar')}
      >
        <Card
          description={
            <T k="admin.settings.calendarTools.help" values={{ link: appLink('#admin/providers/calendar') }} />
          }
        >
          <CalendarTools />
        </Card>
      </FeatureLine>
      <FeatureLine
        title={t('admin.system.zapier')}
        summary={t('admin.features.zapier.summary')}
        help={t('admin.system.zapierHelp')}
        state={
          zapier
            ? {
                text: zapier.url ? t('admin.features.zapier.linked') : t('admin.features.zapier.none'),
                on: !!zapier.url,
                value: true,
              }
            : null
        }
        {...line('zapier')}
      >
        <Zapier focused={focus === ZAPIER_SETTING} />
      </FeatureLine>
    </>
  )
}
