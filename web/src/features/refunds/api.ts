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
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import type {
  CreateRefundInput,
  RefundQuote,
  RefundRequest,
  ReviewRefundInput,
} from './types'

export async function createRefundRequest(
  input: CreateRefundInput
): Promise<RefundRequest> {
  const res = await api.post('/api/user/refunds', input)
  return requireServerSuccess(res.data).data as RefundRequest
}

export async function getRefundQuote(topUpId: number): Promise<RefundQuote> {
  const res = await api.get('/api/user/refunds/quote', {
    params: { top_up_id: topUpId },
  })
  return requireServerSuccess(res.data).data as RefundQuote
}

export async function uploadRefundQr(file: File): Promise<string> {
  const form = new FormData()
  form.append('file', file)
  const res = await api.post('/api/user/refunds/qr', form)
  const data = requireServerSuccess(res.data).data as { file?: string }
  return data?.file ?? ''
}

/** 审核/自查时加载收款码图片为可展示 URL（调用方负责 revokeObjectURL）。 */
export async function fetchRefundQrUrl(requestId: number, admin: boolean): Promise<string> {
  const path = admin
    ? `/api/refund/admin/requests/${requestId}/qr`
    : `/api/user/refunds/${requestId}/qr`
  const res = await api.get(path, { responseType: 'blob' })
  return URL.createObjectURL(res.data as Blob)
}

export async function listMyRefundRequests(): Promise<RefundRequest[]> {
  const res = await api.get('/api/user/refunds')
  const data = requireServerSuccess(res.data).data
  return (data as RefundRequest[]) ?? []
}

export async function adminListRefundRequests(params: {
  p?: number
  page_size?: number
  status?: string
}): Promise<{ items: RefundRequest[]; total: number }> {
  const res = await api.get('/api/refund/admin/requests', { params })
  const data = requireServerSuccess(res.data).data as {
    items?: RefundRequest[]
    total?: number
  }
  return { items: data?.items ?? [], total: data?.total ?? 0 }
}

export async function adminReviewRefundRequest(
  id: number,
  input: ReviewRefundInput
): Promise<RefundRequest> {
  const res = await api.post(`/api/refund/admin/requests/${id}/review`, input)
  return requireServerSuccess(res.data).data as RefundRequest
}
