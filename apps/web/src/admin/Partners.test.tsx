// Server admin › Partners: "Waiting for approval" (`#admin/partners/waiting`, the link in the new-partner email) with
// the number of partners still to approve.
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { PartnerOwner, PartnerViews } from './Partners.tsx'

const link = (html: string, href: string) => html.match(new RegExp(`<a[^>]*href="${href}"[^>]*>.*?</a>`))?.[0] ?? ''

test('All and Waiting for approval: chips, each its own address; the number only while partners wait', () => {
  const html = renderToStaticMarkup(<PartnerViews waiting={false} count={2} />)
  expect(link(html, '#admin/partners')).toContain('class="k-chip"')
  expect(link(html, '#admin/partners')).toContain('aria-current="page"')
  expect(link(html, '#admin/partners/waiting')).toContain('Waiting for approval<span class="k-chip-n">2</span>')
  const none = renderToStaticMarkup(<PartnerViews waiting count={0} />)
  expect(link(none, '#admin/partners/waiting')).toContain('aria-current="page"')
  expect(none).not.toContain('k-chip-n')
})

test('the owner: name over email; an owner without a name shows the email once', () => {
  const owner = (name: string) =>
    renderToStaticMarkup(
      <PartnerOwner partner={{ owner: { userId: 'u1', name, email: 'sam@acme.example' }, ownerInvitation: null }} />,
    )
  expect(owner('Sam Lee')).toBe('<span>Sam Lee</span><span class="adm-sub">sam@acme.example</span>')
  expect(owner('')).toBe('<span>sam@acme.example</span>')
})
