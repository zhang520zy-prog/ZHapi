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

// 发票状态与类型的展示标签（值为 i18n 键），用户列表与管理端审核共用。
export const INVOICE_STATUS_LABELS: Record<string, string> = {
  awaiting_payment: 'Awaiting payment',
  pending: 'Pending issuance',
  processing: 'Processing',
  issued: 'Issued',
  rejected: 'Rejected',
}

export const INVOICE_STATUS_VARIANTS: Record<
  string,
  'outline' | 'secondary' | 'default' | 'destructive'
> = {
  awaiting_payment: 'outline',
  pending: 'secondary',
  processing: 'outline',
  issued: 'default',
  rejected: 'destructive',
}

export const INVOICE_TYPE_LABELS: Record<string, string> = {
  normal_fast: 'Standard (same-day)',
  normal: 'Standard',
  vat: 'VAT special',
}
