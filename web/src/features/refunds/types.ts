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
export type RefundStatus = 'pending' | 'approved' | 'rejected'

/**
 * 用户退款申请。money/fee_money/paid_money/discount_money 为后端
 * decimal 序列化的 "0.00" 字符串；快照在申请时写入：
 * - amount 充值面额，money 优惠后应付本金
 * - paid_money 实付合计（本金+手续费）= 退款上限
 * - discount_money 面额优惠差额；credited_quota 到账额度
 */
export interface RefundRequest {
  id: number
  user_id: number
  top_up_id: number
  trade_no: string
  reason: string
  status: RefundStatus
  review_note: string
  reviewer_id: number
  reviewed_at: number
  amount: number
  money: string
  fee_money: string
  paid_money: string
  discount_money: string
  credited_quota: number
  currency: string
  version: number
  created_at: number
  updated_at: number
}

export interface CreateRefundInput {
  top_up_id: number
  reason: string
}

export interface ReviewRefundInput {
  action: 'approve' | 'reject'
  note?: string
  expected_version: number
}
