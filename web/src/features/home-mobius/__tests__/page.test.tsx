/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { useAuthStore } from '@/stores/auth-store'

import { MobiusHome } from '..'
import * as sculpture from '../lib/scroll-engine'

let client: QueryClient
beforeEach(() => {
  useAuthStore.setState(useAuthStore.getInitialState(), true)
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})
afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
  useAuthStore.setState(useAuthStore.getInitialState(), true)
})

const renderPage = async () => {
  const router = createRouter({
    routeTree: createRootRoute({ component: MobiusHome }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

it('without canvas every section is in the document flow and reachable, in reading order', async () => {
  await renderPage()
  const main = screen.getByRole('main')
  expect(main.closest('.mobius-page')).toHaveAttribute('data-pinned', 'false')
  expect(document.documentElement).not.toHaveAttribute('data-autoplay', 'on')
  const regions = within(main).getAllByRole('region')
  expect(
    regions.map((region) => region.getAttribute('aria-labelledby'))
  ).toEqual([
    'mobius-title',
    'model-title',
    'desktop-title',
    'tools-title',
    'closing-title',
  ])
  expect(
    within(regions[0]).getByRole('heading', { level: 1 })
  ).toHaveTextContent('Intelligence,in continuous flow.')
  expect(
    within(regions[1]).getByRole('link', { name: 'Models & Pricing' })
  ).toHaveAttribute('href', '/pricing')
  for (const region of regions) {
    expect(region).not.toHaveAttribute('aria-hidden')
    expect(region).not.toHaveAttribute('inert')
  }
})

function enableMotion() {
  vi.spyOn(window, 'matchMedia').mockReturnValue(window.matchMedia('all'))
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
  vi.spyOn(sculpture, 'createScrollEngine').mockReturnValue({
    setActive: vi.fn(),
    render: vi.fn(),
    setIcons: vi.fn(),
    destroy: vi.fn(),
  })
}

it('hands the camera to the visitor on wheel input', async () => {
  enableMotion()
  await renderPage()
  expect(document.documentElement).toHaveAttribute('data-autoplay', 'on')
  fireEvent.wheel(window, { deltaY: 120 })
  expect(document.documentElement).toHaveAttribute('data-autoplay', 'off')
})

it('opens a direct download link at the product section without starting autoplay', async () => {
  enableMotion()
  window.history.replaceState(null, '', '/#relaydesk')
  const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
  await renderPage()
  expect(scroll.mock.contexts).toContain(document.querySelector('#relaydesk'))
  expect(document.documentElement).not.toHaveAttribute('data-autoplay', 'on')
})

it('the homepage shows its own brand and keeps the required upstream attribution in the footer', async () => {
  await renderPage()
  expect(screen.getByRole('link', { name: 'Go to home' })).toHaveTextContent(
    'ZH Api'
  )
  expect(
    within(screen.getByRole('contentinfo')).getByRole('link', {
      name: 'Frontend design and development by New API contributors.',
    })
  ).toHaveAttribute('href', 'https://github.com/QuantumNous/new-api')
})

it('in-page navigation targets real sections instead of switching chapters', async () => {
  await renderPage()
  const header = within(screen.getByRole('banner'))
  const relaydesk = header.getByRole('link', { name: 'Download RelayDesk' })
  expect(relaydesk).toHaveAttribute('href', '#relaydesk')
  expect(document.querySelector('#relaydesk')).toContainElement(
    screen.getByRole('heading', { name: /RelayDesk/ })
  )
  expect(document.querySelector('#models')).toHaveTextContent('OpenAI')
  expect(document.querySelector('#tools')).toHaveTextContent('Claude Code')
})

it('site links use in-app routes instead of absolute preview URLs', async () => {
  await renderPage()
  const header = within(
    screen.getByRole('navigation', { name: 'Main navigation' })
  )
  expect(header.getByRole('link', { name: 'Models' })).toHaveAttribute(
    'href',
    '/pricing'
  )
  expect(header.getByRole('link', { name: 'Console' })).toHaveAttribute(
    'href',
    '/dashboard'
  )
  for (const link of screen.getAllByRole('link')) {
    expect(link.getAttribute('href') ?? '').not.toContain('127.0.0.1')
  }
})

it('a guest sees Sign In and Get Started pointing at the auth pages', async () => {
  await renderPage()
  expect(screen.getByRole('link', { name: 'Sign In' })).toHaveAttribute(
    'href',
    '/sign-in'
  )
  for (const link of screen.getAllByRole('link', { name: 'Get Started' })) {
    expect(link).toHaveAttribute('href', '/sign-up')
  }
})

it('a signed-in user sees the console targets instead of auth pages', async () => {
  useAuthStore.setState({
    auth: {
      ...useAuthStore.getState().auth,
      user: { id: 1, username: 'tester', role: 1 },
    },
  })
  await renderPage()
  const header = within(screen.getByRole('banner'))
  const consoleLinks = header.getAllByRole('link', { name: 'Console' })
  expect(consoleLinks).toHaveLength(1)
  expect(consoleLinks[0]).toHaveAttribute('href', '/dashboard')
  // The main navigation collapses on mobile. Account actions must remain reachable.
  expect(
    header.getByRole('navigation', { name: 'Main navigation' })
  ).not.toContainElement(consoleLinks[0])
  expect(
    screen.queryByRole('link', { name: 'Sign In' })
  ).not.toBeInTheDocument()
  for (const link of screen.getAllByRole('link', { name: 'Get Started' })) {
    expect(link).toHaveAttribute('href', '/dashboard')
  }
})

it('offers both official release pages in keyboard order without waiting for animation', async () => {
  await renderPage()
  const user = userEvent.setup()
  const desktop = within(screen.getByRole('region', { name: /RelayDesk/ }))
  expect(desktop.getByText(/Claude Code, Codex, or Gemini CLI/)).toBeVisible()
  for (const [name, url] of [
    [
      'Download from GitHub',
      'https://github.com/zhang520zy-prog/RelayDesk/releases',
    ],
    [
      'Download from Gitee',
      'https://gitee.com/zhang520zy/relay-desk-warehouse/releases',
    ],
  ]) {
    const download = desktop.getByRole('link', { name })
    for (
      let step = 0;
      step < 20 && document.activeElement !== download;
      step++
    ) {
      await user.tab()
    }
    expect(download).toHaveFocus()
    expect(download).toHaveAttribute('href', url)
    expect(download).toHaveAttribute('rel', 'noopener noreferrer')
  }
})

it('does not offer a pause control when the sculpture cannot draw', async () => {
  await renderPage()
  expect(
    screen.queryByRole('button', { name: 'Pause visual effects' })
  ).not.toBeInTheDocument()
})

it('lets a visitor go directly to desktop downloads from the opening shot', async () => {
  await renderPage()
  const hero = within(screen.getAllByRole('region')[0])
  expect(
    hero.getByRole('link', { name: 'Download RelayDesk' })
  ).toHaveAttribute('href', '#relaydesk')
  expect(hero.getByRole('link', { name: 'Scroll down' })).toHaveAttribute(
    'href',
    '#models'
  )
  expect(document.querySelectorAll('canvas')).toHaveLength(1)
})

// The audit found white buttons rendering with invisible text: the page-scoped
// `a { color: inherit }` reset had gained class specificity and overrode the
// button's own dark ink. Element-level resets must stay inside :where() so the
// scope wrapper contributes zero specificity.
it('element-level resets keep zero specificity so buttons keep their own text color', () => {
  const css = readFileSync(
    path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../../styles/home-mobius.css'
    ),
    'utf-8'
  )
  // Resets derived from the old global rules must be scoped with :where().
  expect(css).toMatch(/:where\(\.mobius-page\) a\s*{[^}]*color:\s*inherit/)
  expect(css).toMatch(
    /:where\(\.mobius-page\) ::selection\s*{[^}]*color:\s*#090c0b/
  )
  // No bare `.mobius-page <element>` selector may remain — it would outrank
  // component rules like `.mobius-button { color: #111610 }`.
  expect(css).not.toMatch(
    /(?:^|[,{}])\s*\.mobius-page\s+(?:a|button|\*|::selection)/
  )
  // The light pill buttons still declare their dark ink.
  expect(css).toMatch(/\.mobius-button\s*{[^}]*color:\s*#111610/)
})
