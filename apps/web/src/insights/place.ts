// The Insights view in the address: `#insights?period=7d&metric=booked`, a custom range as
// `#insights?period=custom&from=2026-11-01&to=2026-11-15`. A link, a reload and a browser agent open the same view;
// the defaults (30 days, answered calls) are left out, so the plain address stays `#insights`.
import { type InsightPeriod, insightPeriods } from '@linedesk/actions'
import type { ChartMetric } from './insightsModel.ts'

export type InsightsPlace = {
  period: InsightPeriod | 'custom'
  /** Set with `custom`. */
  range: { from: string; to: string } | null
  metric: ChartMetric
}
export const DEFAULT_PLACE: InsightsPlace = { period: '30d', range: null, metric: 'answered' }

const METRICS: readonly ChartMetric[] = ['answered', 'booked', 'messages', 'missed']
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** The view an address names; what it does not say, or says wrongly, is the default. */
export function placeFromHash(hash: string): InsightsPlace {
  const [path, query = ''] = hash.replace(/^#/, '').split('?')
  if (path !== 'insights') return DEFAULT_PLACE
  const params = new URLSearchParams(query)
  const metric = METRICS.find(m => m === params.get('metric')) ?? DEFAULT_PLACE.metric
  const from = params.get('from') ?? ''
  const to = params.get('to') ?? ''
  if (params.get('period') === 'custom' && DAY.test(from) && DAY.test(to) && from <= to)
    return { period: 'custom', range: { from, to }, metric }
  const period = insightPeriods.find(p => p === params.get('period')) ?? DEFAULT_PLACE.period
  return { period, range: null, metric }
}

export function hashForPlace({ period, range, metric }: InsightsPlace): string {
  const params = new URLSearchParams()
  if (period === 'custom' && range) {
    params.set('period', 'custom')
    params.set('from', range.from)
    params.set('to', range.to)
  } else if (period !== 'custom' && period !== DEFAULT_PLACE.period) params.set('period', period)
  if (metric !== DEFAULT_PLACE.metric) params.set('metric', metric)
  const query = params.toString()
  return query ? `#insights?${query}` : '#insights'
}
