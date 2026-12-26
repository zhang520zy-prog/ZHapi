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
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { InvoiceSettingsSection } from '../invoice-settings-section'

const baseDefaults = {
  InvoiceEnabled: true,
  InvoiceMinCNY: '100.00',
  InvoiceMaxCNY: '1000000.00',
  InvoiceCategories: '信息技术服务\n咨询服务',
  InvoiceItems: '技术服务费\n软件服务费',
  InvoiceFeeRateFastBps: 1100,
  InvoiceFeeRateNormalBps: 1000,
  InvoiceFeeRateVatBps: 1600,
  InvoiceTypes:
    'normal_fast|Standard (same-day)|1100\nnormal|Standard (1–3 business days)|1000\nvat|VAT special|1600',
}

function Fixture(props: { defaults?: typeof baseDefaults }) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <div ref={setContainer} />
      <SettingsPageProvider actionsContainer={container}>
        <InvoiceSettingsSection
          defaultValues={props.defaults ?? baseDefaults}
        />
      </SettingsPageProvider>
    </>
  )
}

function renderSection(defaults?: typeof baseDefaults) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <Fixture defaults={defaults} />
    </QueryClientProvider>
  )
}

const putCalls = () =>
  vi.mocked(api.put).mock.calls.map(([, body]) => body as { key: string })

beforeEach(() => {
  vi.spyOn(api, 'put').mockResolvedValue({
    data: { success: true, message: '', data: null },
  } as never)
})

afterEach(() => {
  vi.restoreAllMocks()
})

it('renders builtin type rows with percent fee rates', () => {
  renderSection()
  const rows = screen.getAllByLabelText('Enable this invoice type')
  expect(rows).toHaveLength(3)
  // 1100/1000/1600 bps 展示为 11/10/16 的百分比输入框。
  const pctInputs = screen.getAllByDisplayValue(/^(11|10|16)$/)
  expect(pctInputs).toHaveLength(3)
  expect(screen.getByDisplayValue('Standard (same-day)')).toBeInTheDocument()
  expect(screen.getByDisplayValue('VAT special')).toBeInTheDocument()
  // 类目与项目内容框保留多行文本。
  expect(screen.getByLabelText('Invoice categories')).toHaveValue(
    '信息技术服务\n咨询服务'
  )
})

it('serializes disabled types out of InvoiceTypes on save', async () => {
  const user = userEvent.setup()
  renderSection()
  const switches = screen.getAllByLabelText('Enable this invoice type')
  await user.click(switches[2]) // 关闭 vat
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() => expect(api.put).toHaveBeenCalled())
  const typesCall = putCalls().find((c) => c.key === 'InvoiceTypes') as
    | { key: string; value: string }
    | undefined
  expect(typesCall).toBeDefined()
  expect(typesCall?.value).toBe(
    'normal_fast|Standard (same-day)|1100\nnormal|Standard (1–3 business days)|1000'
  )
  expect(typesCall?.value).not.toContain('vat')
})

it('converts edited percent back to bps for builtin rate options', async () => {
  const user = userEvent.setup()
  renderSection()
  const fastRow = screen
    .getByDisplayValue('Standard (same-day)')
    .closest('div')
  const pctInput = within(fastRow as HTMLElement).getByDisplayValue('11')
  await user.clear(pctInput)
  await user.type(pctInput, '12.5')
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() =>
    expect(putCalls()).toContainEqual({
      key: 'InvoiceFeeRateFastBps',
      value: 1250,
    })
  )
  expect(putCalls()).toContainEqual({
    key: 'InvoiceTypes',
    value:
      'normal_fast|Standard (same-day)|1250\nnormal|Standard (1–3 business days)|1000\nvat|VAT special|1600',
  })
})

it('blocks saving when every type is disabled', async () => {
  const user = userEvent.setup()
  renderSection()
  for (const sw of screen.getAllByLabelText('Enable this invoice type')) {
    await user.click(sw)
  }
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))
  expect(
    await screen.findByText(/Keep at least one invoice type enabled/)
  ).toBeInTheDocument()
  expect(api.put).not.toHaveBeenCalled()
})

it('adds and removes a custom invoice type row', async () => {
  const user = userEvent.setup()
  renderSection()
  await user.click(screen.getByRole('button', { name: 'Add invoice type' }))
  expect(screen.getAllByLabelText('Enable this invoice type')).toHaveLength(4)
  const keyInput = screen.getByPlaceholderText('type key')
  const customRow = keyInput.closest('div') as HTMLElement
  await user.type(keyInput, 'custom')
  await user.type(
    within(customRow).getByPlaceholderText('Type label'),
    'Custom type'
  )
  await user.click(screen.getByLabelText('Remove this invoice type'))
  expect(screen.getAllByLabelText('Enable this invoice type')).toHaveLength(3)
})
