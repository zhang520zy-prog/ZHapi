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
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import type { ApiInfoItem } from '@/features/dashboard/types'

import { ApiInfoPanel } from '../api-info-panel'

let mockItems: ApiInfoItem[] = []

vi.mock('@/features/dashboard/hooks/use-status-data', () => ({
  useApiInfo: () => ({ items: mockItems, loading: false }),
}))

const BASE = { description: 'd', color: 'blue' }

afterEach(() => {
  cleanup()
  mockItems = []
})

it('renders items flat without tabs when no item has client scopes', () => {
  mockItems = [
    { ...BASE, url: 'https://a.example.com', route: 'line-a' },
    { ...BASE, url: 'https://b.example.com', route: 'line-b' },
  ]
  render(<ApiInfoPanel />)
  expect(screen.getByText('line-a')).toBeInTheDocument()
  expect(screen.getByText('line-b')).toBeInTheDocument()
  expect(screen.queryByRole('tab')).not.toBeInTheDocument()
})

it('filters items by client tab; unscoped items appear under every tab', async () => {
  mockItems = [
    { ...BASE, url: 'https://a.example.com', route: 'line-all' },
    {
      ...BASE,
      url: 'https://b.example.com',
      route: 'line-openai',
      clients: ['openai'],
    },
    {
      ...BASE,
      url: 'https://c.example.com',
      route: 'line-claude-gemini',
      clients: ['claude', 'gemini'],
    },
  ]
  render(<ApiInfoPanel />)
  const user = userEvent.setup()

  // 默认 openai tab：通用 + openai 专线
  expect(screen.getByText('line-all')).toBeInTheDocument()
  expect(screen.getByText('line-openai')).toBeInTheDocument()
  expect(screen.queryByText('line-claude-gemini')).not.toBeInTheDocument()

  await user.click(screen.getByRole('tab', { name: 'Claude' }))
  expect(screen.getByText('line-all')).toBeInTheDocument()
  expect(screen.getByText('line-claude-gemini')).toBeInTheDocument()
  expect(screen.queryByText('line-openai')).not.toBeInTheDocument()

  await user.click(screen.getByRole('tab', { name: 'Gemini' }))
  expect(screen.getByText('line-claude-gemini')).toBeInTheDocument()
  expect(screen.queryByText('line-openai')).not.toBeInTheDocument()
})

it('shows an empty state inside a client tab with no matching routes', async () => {
  mockItems = [
    {
      ...BASE,
      url: 'https://b.example.com',
      route: 'line-openai',
      clients: ['openai'],
    },
  ]
  render(<ApiInfoPanel />)
  const user = userEvent.setup()
  await user.click(screen.getByRole('tab', { name: 'Gemini' }))
  expect(
    screen.getByText('No API routes for this client')
  ).toBeInTheDocument()
})
