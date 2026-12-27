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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  cleanup,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { ApiInfoSection } from '../api-info-section'

const EXISTING = JSON.stringify([
  {
    id: 1,
    url: 'https://openai.example.com/v1',
    route: 'openai-line',
    description: 'd',
    color: 'blue',
    clients: ['openai'],
  },
])

function renderSection(data = EXISTING) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <ApiInfoSection enabled data={data} />
    </QueryClientProvider>
  )
}

function mockPut() {
  return vi.spyOn(api, 'put').mockImplementation(async (url) => {
    if (String(url) === '/api/option/') {
      return { data: { success: true, data: {} } }
    }
    throw new Error(`unexpected PUT ${String(url)}`)
  })
}

function savedPayload(put: ReturnType<typeof mockPut>) {
  const call = put.mock.calls.find(([url]) => String(url) === '/api/option/')
  expect(call).toBeDefined()
  const request = call?.[1] as { key: string; value: string }
  expect(request.key).toBe('console_setting.api_info')
  return JSON.parse(request.value) as Record<string, unknown>[]
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('saves selected client scopes with the route', async () => {
  const put = mockPut()
  renderSection('[]')
  const user = userEvent.setup()

  await user.click(screen.getByRole('button', { name: 'Add API' }))
  await user.type(
    screen.getByPlaceholderText('https://api.example.com'),
    'https://claude.example.com'
  )
  await user.type(screen.getByPlaceholderText(/CN2 GIA/), 'claude-line')
  await user.type(
    screen.getByPlaceholderText(/Recommended/),
    'desc'
  )
  await user.click(screen.getByRole('checkbox', { name: 'claude' }))
  await user.click(screen.getByRole('checkbox', { name: 'gemini' }))
  await user.click(screen.getByRole('button', { name: 'Add' }))
  await user.click(screen.getByRole('button', { name: 'Save Settings' }))

  await waitFor(() => expect(put).toHaveBeenCalled())
  const payload = savedPayload(put)
  expect(payload).toHaveLength(1)
  expect(payload[0].clients).toEqual(['claude', 'gemini'])
})

it('restores saved client scopes when editing a route', async () => {
  renderSection()
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Edit' }))

  await waitFor(() => screen.getByRole('dialog'))
  expect(
    screen.getByRole('checkbox', { name: 'openai' })
  ).toBeChecked()
  expect(
    screen.getByRole('checkbox', { name: 'claude' })
  ).not.toBeChecked()
})
