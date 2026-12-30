import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import type { BillingEntry } from '@/features/wallet/types'
import { RequestRefundDialog } from '../components/request-dialog'
import { ReviewRefundDialog } from '../components/review-dialog'
import type { RefundRequest } from '../types'

const entry: BillingEntry = {
  id: 'topup:42',
  kind: 'topup',
  trade_no: 'T2026009',
  status: 'success',
  create_time: 1770000000,
  complete_time: 1770000060,
  title: '',
  payment_provider: 'stripe',
  payment_method: 'stripe',
  credited_money: '90.00',
  fee_money: '1.50',
  total_money: '91.50',
  fee_rate_bps: 0,
  currency: 'CNY',
  quota: 100,
}

const discountedRequest: RefundRequest = {
  id: 7,
  user_id: 3,
  top_up_id: 42,
  trade_no: 'T2026009',
  reason: '充错了金额',
  status: 'pending',
  review_note: '',
  reviewer_id: 0,
  reviewed_at: 0,
  amount: 100,
  money: '90.00',
  fee_money: '1.50',
  paid_money: '91.50',
  discount_money: '10.00',
  request_money: '45.00',
  refundable_money: '45.75',
  apply_quota: 25000000,
  reversed_quota: 0,
  username: 'buyer1',
  user_quota: 30000000,
  user_used_quota: 20000000,
  credited_quota: 50000000,
  currency: 'CNY',
  version: 1,
  created_at: 1770000000,
  updated_at: 1770000000,
}

function renderWithClient(ui: React.ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>)
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('RequestRefundDialog', () => {
  it('shows the refundable quote and posts reason plus amount', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: {
          refundable_money: '91.50',
          paid_money: '91.50',
          discount_money: '0.00',
          currency: 'CNY',
        },
      },
    } as never)
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: {} },
    } as never)
    renderWithClient(
      <RequestRefundDialog
        entry={entry}
        onOpenChange={() => {}}
        onSubmitted={() => {}}
      />
    )
    const submit = screen.getByRole('button', { name: 'Submit request' })
    expect(submit).toBeDisabled()
    // 报价加载后金额默认填可退上限
    const amountInput = await screen.findByLabelText('Refund amount')
    await userEvent.type(
      screen.getByLabelText('Refund reason'),
      '买错了档位，需要退回'
    )
    expect(submit).toBeEnabled()
    // 自由金额：改填部分退款
    await userEvent.clear(amountInput)
    await userEvent.type(amountInput, '45.00')
    await userEvent.click(submit)
    expect(postSpy).toHaveBeenCalledWith('/api/user/refunds', {
      top_up_id: 42,
      reason: '买错了档位，需要退回',
      amount: '45.00',
    })
  })
})

describe('ReviewRefundDialog', () => {
  it('shows the promotion breakdown and reject requires a note', async () => {
    renderWithClient(
      <ReviewRefundDialog
        request={discountedRequest}
        onOpenChange={() => {}}
        onReviewed={() => {}}
      />
    )
    // 优惠行：面额 100 = 本金 90 + 优惠 10；可退上限 = 实付 91.50
    expect(screen.getByText('Face amount')).toBeInTheDocument()
    expect(screen.getByText('Promotion')).toBeInTheDocument()
    expect(screen.getByText('Max refundable')).toBeInTheDocument()
    expect(screen.getByText('充错了金额')).toBeInTheDocument()
    expect(
      screen.getByText(/used a promotion/)
    ).toBeInTheDocument()

    const reject = screen.getByRole('button', { name: 'Reject' })
    expect(reject).toBeDisabled()
    await userEvent.type(
      screen.getByLabelText('Note (required to reject)'),
      '不符合退款条件'
    )
    expect(reject).toBeEnabled()
  })

  it('posts approve with expected_version', async () => {
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: discountedRequest },
    } as never)
    renderWithClient(
      <ReviewRefundDialog
        request={discountedRequest}
        onOpenChange={() => {}}
        onReviewed={() => {}}
      />
    )
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }))
    expect(postSpy).toHaveBeenCalledWith('/api/refund/admin/requests/7/review', {
      action: 'approve',
      note: undefined,
      expected_version: 1,
    })
  })
})
