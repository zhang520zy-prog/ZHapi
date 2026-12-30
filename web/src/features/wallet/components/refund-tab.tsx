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
import { useQuery } from '@tanstack/react-query'
import { FileText, Receipt, RotateCcw } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import dayjs from '@/lib/dayjs'
import { handleServerError } from '@/lib/handle-server-error'

import { listMyRefundRequests } from '@/features/refunds/api'
import { RequestRefundDialog } from '@/features/refunds/components/request-dialog'
import {
  REFUND_STATUS_LABELS,
  REFUND_STATUS_VARIANTS,
} from '@/features/refunds/lib/labels'
import type { RefundRequest } from '@/features/refunds/types'

import { getBillingSelf } from '../api'
import type { BillingEntry } from '../types'

function topUpIdOf(entry: BillingEntry): number {
  return Number.parseInt(entry.id.split(':')[1] ?? '0')
}

function refundBadge(request: RefundRequest, t: (k: string) => string) {
  return (
    <Badge variant={REFUND_STATUS_VARIANTS[request.status] ?? 'outline'}>
      {t(REFUND_STATUS_LABELS[request.status] ?? request.status)}
    </Badge>
  )
}

// 退款 tab：上半列出所有「充值成功」可退款订单（行内直接发起），
// 下半列出我的退款申请进度。入口不再藏在计费历史行内。
export function RefundTab() {
  const { t } = useTranslation()
  const [target, setTarget] = useState<BillingEntry | null>(null)

  const topups = useQuery({
    queryKey: ['wallet', 'refundable-topups'],
    queryFn: () => getBillingSelf({ p: 1, pageSize: 50, kind: 'topup' }),
  })
  const refunds = useQuery({
    queryKey: ['refunds', 'mine'],
    queryFn: listMyRefundRequests,
  })

  const refundByTopUp = useMemo(() => {
    const m = new Map<number, RefundRequest>()
    for (const r of refunds.data ?? []) {
      if (!m.has(r.top_up_id)) m.set(r.top_up_id, r)
    }
    return m
  }, [refunds.data])

  const refundable = useMemo(
    () =>
      (topups.data?.data?.items ?? []).filter(
        (e) => e.kind === 'topup' && e.status === 'success'
      ),
    [topups.data]
  )
  const myRequests = refunds.data ?? []

  if (topups.isError) handleServerError(topups.error)

  return (
    <div className='space-y-4'>
      <Card>
        <CardHeader>
          <CardTitle className='flex items-center gap-2 text-base'>
            <RotateCcw className='h-4 w-4' />
            {t('Refundable orders')}
          </CardTitle>
          <CardDescription>
            {t('Refunds are capped at the amount actually paid; promotional discounts are not returned.')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {(() => {
            if (topups.isPending) {
              return (
                <div className='space-y-3'>
                  {['a', 'b', 'c'].map((k) => (
                    <Skeleton key={k} className='h-12 w-full' />
                  ))}
                </div>
              )
            }
            if (refundable.length === 0) {
              return (
                <EmptyState
                  icon={Receipt}
                  title={t('No refundable orders')}
                  description={t('Completed top-up orders can be refunded here')}
                />
              )
            }
            return (
            <div className='divide-y'>
              {refundable.map((entry) => {
                const request = refundByTopUp.get(topUpIdOf(entry))
                return (
                  <div
                    key={entry.id}
                    className='flex flex-wrap items-center justify-between gap-3 py-3'
                  >
                    <div className='min-w-0'>
                      <div className='flex items-center gap-2'>
                        <span className='font-mono text-sm'>{entry.trade_no}</span>
                        {request ? refundBadge(request, t) : null}
                      </div>
                      <div className='text-muted-foreground mt-0.5 text-xs'>
                        {dayjs.unix(entry.create_time).format('YYYY-MM-DD HH:mm')}
                        {' · '}
                        {t('Paid')} ¥{entry.total_money}
                      </div>
                    </div>
                    {!request || request.status === 'rejected' ? (
                      <Button
                        variant='outline'
                        size='sm'
                        onClick={() => setTarget(entry)}
                      >
                        {t('Refund')}
                      </Button>
                    ) : null}
                  </div>
                )
              })}
            </div>
            )
          })()}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className='flex items-center gap-2 text-base'>
            <FileText className='h-4 w-4' />
            {t('My refund requests')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {(() => {
            if (refunds.isPending) {
              return (
                <div className='space-y-3'>
                  {['a', 'b'].map((k) => (
                    <Skeleton key={k} className='h-12 w-full' />
                  ))}
                </div>
              )
            }
            if (myRequests.length === 0) {
              return (
                <EmptyState
                  icon={FileText}
                  title={t('No refund requests yet')}
                />
              )
            }
            return (
              <div className='divide-y'>
                {myRequests.map((r) => (
                  <div key={r.id} className='flex flex-wrap items-start justify-between gap-3 py-3'>
                    <div className='min-w-0'>
                      <div className='flex items-center gap-2'>
                        <span className='font-mono text-sm'>{r.trade_no}</span>
                        {refundBadge(r, t)}
                      </div>
                      <div className='text-muted-foreground mt-0.5 text-xs'>
                        {dayjs.unix(r.created_at).format('YYYY-MM-DD HH:mm')}
                        {' · '}
                        {t('Requested')} ¥{r.request_money}
                        {' · '}
                        {t('Reason')}: {r.reason}
                      </div>
                      {r.review_note ? (
                        <div className='text-muted-foreground mt-0.5 text-xs'>
                          {t('Review note')}: {r.review_note}
                        </div>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )
          })()}
        </CardContent>
      </Card>

      <RequestRefundDialog
        entry={target}
        onOpenChange={(open) => {
          if (!open) setTarget(null)
        }}
        onSubmitted={() => void refunds.refetch()}
      />
    </div>
  )
}
