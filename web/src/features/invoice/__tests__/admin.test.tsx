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
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { InvoiceAdmin } from '../admin'

const pendingInvoice = {
  id: 21,
  user_id: 826,
  buyer_name: '湖北方舟智行科技有限公司',
  tax_no: '91420106MAG0ER1W4Q',
  amount_cny: '300.00',
  fee_rate_bps: 1100,
  fee_cny: '18.00',
  invoice_type: 'vat',
  category: '信息技术服务',
  item: 'Technical service fee',
  email: 'fin@example.com',
  details: 'order 123, note',
  settlement: 'balance',
  trade_no: '',
  status: 'pending',
  review_note: '',
  file_url: '',
  version: 2,
  created_at: 1730000000,
  updated_at: 1730000000,
}

let listFixture: { items: unknown[]; total: number }

function setAdminUser(review: boolean) {
  useAuthStore.getState().auth.reset('complete')
  useAuthStore.setState((s) => ({
    auth: {
      ...s.auth,
      user: {
        id: 9,
        username: 'admin',
        role: 10,
        permissions: {
          admin_permissions: { invoice: { read: true, review } },
        },
      },
    },
  }))
}

async function renderAdmin() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <InvoiceAdmin />
    </QueryClientProvider>
  )
  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith('/api/invoice/admin/invoices', {
      params: { p: 1, page_size: 20 },
    })
  )
}

beforeEach(() => {
  listFixture = { items: [pendingInvoice], total: 1 }
  vi.spyOn(api, 'get').mockImplementation(async () => ({
    data: { success: true, data: listFixture },
  }))
  vi.spyOn(api, 'post').mockImplementation(async () => ({
    data: { success: true, data: pendingInvoice },
  }))
})

afterEach(() => {
  useAuthStore.getState().auth.reset()
  vi.restoreAllMocks()
})

it('renders type, fee rate and localized labels in the review table', async () => {
  setAdminUser(true)
  await renderAdmin()
  expect(
    await screen.findByText('湖北方舟智行科技有限公司')
  ).toBeInTheDocument()
  // 发票类型列与费率（1100 bps → 11%）。
  expect(screen.getByText('VAT special')).toBeInTheDocument()
  expect(screen.getByText('¥18.00 (11%)')).toBeInTheDocument()
  // 购方税号与详情作为次级行展示。
  expect(screen.getByText('91420106MAG0ER1W4Q')).toBeInTheDocument()
  expect(screen.getByText('order 123, note')).toBeInTheDocument()
  // 状态经标签映射（非裸英文 status 值）。
  expect(screen.getByText('Pending issuance')).toBeInTheDocument()
})

it('hides review controls for read-only admins', async () => {
  setAdminUser(false)
  await renderAdmin()
  expect(
    await screen.findByText('湖北方舟智行科技有限公司')
  ).toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Review' })
  ).not.toBeInTheDocument()
})

it('opens the review dialog and submits issue with a file url', async () => {
  setAdminUser(true)
  const user = userEvent.setup()
  await renderAdmin()
  await user.click(await screen.findByRole('button', { name: 'Review' }))

  const dialog = await screen.findByRole('dialog')
  const d = within(dialog)
  expect(d.getByText('湖北方舟智行科技有限公司')).toBeInTheDocument()
  expect(d.getByText('fin@example.com')).toBeInTheDocument()

  // 未填文件链接不能开票，未填备注不能驳回。
  expect(d.getByRole('button', { name: 'Issue' })).toBeDisabled()
  expect(d.getByRole('button', { name: 'Reject' })).toBeDisabled()

  await user.type(
    d.getByLabelText('File URL (for issuing)'),
    'https://files.example.com/21.pdf'
  )
  await user.click(d.getByRole('button', { name: 'Issue' }))
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      '/api/invoice/admin/invoices/21/review',
      {
        action: 'issued',
        note: undefined,
        file_url: 'https://files.example.com/21.pdf',
        expected_version: 2,
      }
    )
  )
})

it('submits a rejection note through the dialog', async () => {
  setAdminUser(true)
  const user = userEvent.setup()
  await renderAdmin()
  await user.click(await screen.findByRole('button', { name: 'Review' }))
  const dialog = await screen.findByRole('dialog')
  const d = within(dialog)
  await user.type(d.getByLabelText('Note (required to reject)'), 'bad title')
  await user.click(d.getByRole('button', { name: 'Reject' }))
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      '/api/invoice/admin/invoices/21/review',
      {
        action: 'rejected',
        note: 'bad title',
        file_url: undefined,
        expected_version: 2,
      }
    )
  )
})
