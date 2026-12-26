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
import { isHttpUrl } from '@/lib/content-format'
import dayjs from '@/lib/dayjs'
import { formatFeeRateBps } from '@/lib/format'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { adminListInvoices, type InvoiceRequest } from './api'
import { ReviewInvoiceDialog } from './components/review-dialog'
import {
  INVOICE_STATUS_LABELS,
  INVOICE_STATUS_VARIANTS,
  INVOICE_TYPE_LABELS,
} from './lib/labels'

const EMPTY: never[] = []
const ts = (v: number) => (v > 0 ? dayjs.unix(v).format('MM-DD HH:mm') : '—')

function InvoicesTab(props: { canReview: boolean }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const invalidate = () => qc.invalidateQueries({ queryKey: ['invoice-admin'] })
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<InvoiceRequest | null>(null)
  const query = useQuery({
    queryKey: ['invoice-admin', 'invoices', page],
    queryFn: () => adminListInvoices({ p: page, page_size: 20 }),
  })
  const columns = useMemo<ColumnDef<InvoiceRequest>[]>(
    () => [
      { accessorKey: 'id', header: 'ID' },
      { accessorKey: 'user_id', header: t('User') },
      {
        accessorKey: 'buyer_name',
        header: t('Buyer'),
        cell: ({ row }) => (
          <div className='max-w-72'>
            <div className='font-medium break-all'>
              {row.original.buyer_name}
            </div>
            {row.original.tax_no ? (
              <div className='text-muted-foreground text-xs break-all'>
                {row.original.tax_no}
              </div>
            ) : null}
            {row.original.details ? (
              <div className='text-muted-foreground line-clamp-2 text-xs break-all'>
                {row.original.details}
              </div>
            ) : null}
          </div>
        ),
      },
      {
        accessorKey: 'invoice_type',
        header: t('Type'),
        cell: ({ row }) =>
          t(
            INVOICE_TYPE_LABELS[row.original.invoice_type] ??
              row.original.invoice_type
          ),
      },
      {
        accessorKey: 'amount_cny',
        header: t('Amount'),
        cell: ({ row }) => (
          <span className='tabular-nums'>¥{row.original.amount_cny}</span>
        ),
      },
      {
        accessorKey: 'fee_cny',
        header: t('Fee'),
        cell: ({ row }) => (
          <span className='tabular-nums'>
            ¥{row.original.fee_cny} (
            {formatFeeRateBps(row.original.fee_rate_bps)})
          </span>
        ),
      },
      {
        accessorKey: 'item',
        header: t('Item'),
        cell: ({ row }) => (
          <div className='max-w-48 break-all'>{t(row.original.item)}</div>
        ),
      },
      {
        accessorKey: 'status',
        header: t('Status'),
        cell: ({ row }) => (
          <Badge
            variant={INVOICE_STATUS_VARIANTS[row.original.status] ?? 'outline'}
          >
            {t(
              INVOICE_STATUS_LABELS[row.original.status] ??
                row.original.status
            )}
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
          const inv = row.original
          if (inv.status !== 'pending' && inv.status !== 'processing') {
            if (!inv.file_url) return null
            if (!isHttpUrl(inv.file_url)) {
              return (
                <span className='text-muted-foreground text-xs'>
                  {t('Invoice file link is invalid')}
                </span>
              )
            }
            return (
              <a
                href={inv.file_url}
                target='_blank'
                rel='noreferrer'
                className='text-primary text-sm hover:underline'
              >
                {t('File')}
              </a>
            )
          }
          if (!props.canReview) return null
          return (
            <Button
              size='sm'
              variant='outline'
              onClick={() => setSelected(inv)}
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
    data: query.data?.items ?? (EMPTY as InvoiceRequest[]),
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
      <DataTablePage
        table={table}
        columns={columns}
        isLoading={query.isPending}
        emptyTitle={t('No invoice requests')}
        paginationInFooter
      />
      <ReviewInvoiceDialog
        invoice={selected}
        onOpenChange={(open) => {
          if (!open) setSelected(null)
        }}
        onReviewed={invalidate}
      />
    </>
  )
}

// 发票审核管理页：invoice.read 看列表，invoice.review 执行审核操作。
export function InvoiceAdmin() {
  const { t } = useTranslation()
  const user = useAuthStore((s) => s.auth.user)
  if (
    !user ||
    user.role < ROLE.ADMIN ||
    !hasPermission(user, 'invoice', 'read')
  ) {
    return <ErrorState title={t('Invoice permission required')} />
  }
  const canReview = hasPermission(user, 'invoice', 'review')
  return (
    <SectionPageLayout fixedContent>
      <SectionPageLayout.Title>{t('Invoice review')}</SectionPageLayout.Title>
      <SectionPageLayout.Description>
        {t('Review invoice requests and issue invoices.')}
      </SectionPageLayout.Description>
      <SectionPageLayout.Content>
        <InvoicesTab canReview={canReview} />
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
