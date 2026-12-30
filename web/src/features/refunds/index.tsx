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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DataTablePage, useDataTable } from '@/components/data-table'
import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { hasPermission } from '@/lib/admin-permissions'
import { formatQuotaWithCurrency, formatServerMoney } from '@/lib/currency'
import dayjs from '@/lib/dayjs'
import { ROLE } from '@/lib/roles'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { adminListRefundRequests } from './api'
import { ReviewRefundDialog } from './components/review-dialog'
import { REFUND_STATUS_LABELS, REFUND_STATUS_VARIANTS } from './lib/labels'
import type { RefundRequest } from './types'

const EMPTY: never[] = []
const ts = (v: number) => (v > 0 ? dayjs.unix(v).format('MM-DD HH:mm') : '—')

function RefundRequestsTab(props: { canReview: boolean }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const invalidate = () => qc.invalidateQueries({ queryKey: ['refund-admin'] })
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState('')
  const [selected, setSelected] = useState<RefundRequest | null>(null)
  const query = useQuery({
    queryKey: ['refund-admin', 'requests', page, status],
    queryFn: () =>
      adminListRefundRequests({ p: page, page_size: 20, status: status || undefined }),
  })
  const columns = useMemo<ColumnDef<RefundRequest>[]>(
    () => [
      { accessorKey: 'id', header: 'ID' },
      {
        accessorKey: 'user_id',
        header: t('User'),
        cell: ({ row }) => (
          <div>
            <div className='font-medium'>
              {row.original.username ?? `#${row.original.user_id}`}
            </div>
            <div className='text-muted-foreground text-xs'>
              #{row.original.user_id}
            </div>
          </div>
        ),
      },
      {
        id: 'balance',
        header: t('Balance'),
        cell: ({ row }) => {
          const r = row.original
          return (
            <div className='text-xs tabular-nums'>
              <div>
                {t('Now')}{' '}
                {r.user_quota != null ? formatQuotaWithCurrency(r.user_quota) : '—'}
              </div>
              <div className='text-muted-foreground'>
                {t('At apply')} {formatQuotaWithCurrency(r.apply_quota)}
              </div>
            </div>
          )
        },
      },
      {
        accessorKey: 'trade_no',
        header: t('Order'),
        cell: ({ row }) => (
          <code className='max-w-40 truncate font-mono text-xs'>
            {row.original.trade_no}
          </code>
        ),
      },
      {
        accessorKey: 'request_money',
        header: t('Requested'),
        cell: ({ row }) => (
          <div className='tabular-nums'>
            <div className='font-medium'>
              {formatServerMoney(
                row.original.request_money,
                row.original.currency
              )}
            </div>
            <div className='text-muted-foreground text-xs'>
              {t('Refund cap')}{' '}
              {formatServerMoney(
                row.original.refundable_money,
                row.original.currency
              )}
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'paid_money',
        header: t('Paid'),
        cell: ({ row }) => (
          <div className='tabular-nums'>
            <div>
              {formatServerMoney(row.original.paid_money, row.original.currency)}
            </div>
            {Number.parseFloat(row.original.discount_money) > 0 ? (
              <div className='text-amber-600 dark:text-amber-400 text-xs'>
                {t('Promotion')} −
                {formatServerMoney(
                  row.original.discount_money,
                  row.original.currency
                )}
              </div>
            ) : null}
          </div>
        ),
      },
      {
        accessorKey: 'reason',
        header: t('Refund reason'),
        cell: ({ row }) => (
          <div className='text-muted-foreground max-w-64 line-clamp-2 text-xs break-all'>
            {row.original.reason}
          </div>
        ),
      },
      {
        accessorKey: 'status',
        header: t('Status'),
        cell: ({ row }) => (
          <Badge
            variant={REFUND_STATUS_VARIANTS[row.original.status] ?? 'outline'}
          >
            {t(REFUND_STATUS_LABELS[row.original.status] ?? row.original.status)}
          </Badge>
        ),
      },
      {
        accessorKey: 'created_at',
        header: t('Applied'),
        cell: ({ row }) => ts(row.original.created_at),
      },
      {
        id: 'actions',
        header: t('Actions'),
        cell: ({ row }) => {
          if (row.original.status !== 'pending' || !props.canReview) return null
          return (
            <Button
              size='sm'
              variant='outline'
              onClick={() => setSelected(row.original)}
            >
              {t('Review')}
            </Button>
          )
        },
      },
    ],
    [t, props.canReview]
  )
  const { table } = useDataTable({
    columns,
    data: query.data?.items ?? (EMPTY as RefundRequest[]),
    totalCount: query.data?.total ?? 0,
    pagination: { pageIndex: page - 1, pageSize: 20 },
    onPaginationChange: (u) => {
      const n =
        typeof u === 'function' ? u({ pageIndex: page - 1, pageSize: 20 }) : u
      setPage(n.pageIndex + 1)
    },
    manualPagination: true,
    enableSorting: false,
  })
  return (
    <>
      <div className='flex items-center gap-2 pb-3'>
        {(['', 'pending', 'approved', 'rejected'] as const).map((value) => (
          <button
            key={value || 'all'}
            type='button'
            aria-pressed={status === value}
            onClick={() => {
              setStatus(value)
              setPage(1)
            }}
            className={cn(
              'inline-flex h-[30px] items-center rounded-full border px-3 text-xs font-medium transition-colors outline-none',
              status === value
                ? 'bg-accent border-primary text-primary'
                : 'border-border text-muted-foreground hover:border-foreground/30 hover:text-foreground'
            )}
          >
            {value === '' ? t('All') : t(REFUND_STATUS_LABELS[value])}
          </button>
        ))}
      </div>
      <DataTablePage
        table={table}
        columns={columns}
        isLoading={query.isPending}
        emptyTitle={t('No refund requests')}
        paginationInFooter
      />
      <ReviewRefundDialog
        request={selected}
        onOpenChange={(open) => {
          if (!open) setSelected(null)
        }}
        onReviewed={invalidate}
      />
    </>
  )
}

// 退款申请管理页：payment.read 看列表，payment.review 执行审批。
export function RefundAdmin() {
  const { t } = useTranslation()
  const user = useAuthStore((s) => s.auth.user)
  if (
    !user ||
    user.role < ROLE.ADMIN ||
    !hasPermission(user, 'payment', 'read')
  ) {
    return <ErrorState title={t('Payment permission required')} />
  }
  const canReview = hasPermission(user, 'payment', 'review')
  return (
    <SectionPageLayout fixedContent>
      <SectionPageLayout.Title>{t('Refund requests')}</SectionPageLayout.Title>
      <SectionPageLayout.Description>
        {t(
          'Review refund requests. Approving records the decision; staff refund the money at the payment provider.'
        )}
      </SectionPageLayout.Description>
      <SectionPageLayout.Content>
        <RefundRequestsTab canReview={canReview} />
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
