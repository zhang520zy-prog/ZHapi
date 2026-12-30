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
import { useMutation } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { formatQuotaWithCurrency, formatServerMoney } from '@/lib/currency'
import dayjs from '@/lib/dayjs'
import { handleServerError } from '@/lib/handle-server-error'

import { adminReviewRefundRequest, fetchRefundQrUrl } from '../api'
import { REFUND_STATUS_LABELS, REFUND_STATUS_VARIANTS } from '../lib/labels'
import type { RefundRequest } from '../types'

interface ReviewRefundDialogProps {
  request: RefundRequest | null
  onOpenChange: (open: boolean) => void
  onReviewed: () => void
}

function DetailRow(props: { label: string; value: React.ReactNode }) {
  return (
    <div className='grid grid-cols-[7rem_1fr] gap-2 text-sm'>
      <span className='text-muted-foreground'>{props.label}</span>
      <span className='break-all'>{props.value}</span>
    </div>
  )
}

// 审核界面内联收款码：经接口拉取 blob 转为 object URL，卸载/换单时释放。
function RefundQrImage(props: { requestId: number }) {
  const { t } = useTranslation()
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let objectUrl = ''
    let dead = false
    fetchRefundQrUrl(props.requestId, true)
      .then((u) => {
        if (dead) {
          URL.revokeObjectURL(u)
          return
        }
        objectUrl = u
        setUrl(u)
      })
      .catch(() => {
        if (!dead) setFailed(true)
      })
    return () => {
      dead = true
      setUrl('')
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [props.requestId])
  if (failed) {
    return <span className='text-muted-foreground text-xs'>{t('QR image unavailable')}</span>
  }
  if (!url) {
    return <span className='text-muted-foreground text-xs'>…</span>
  }
  return (
    <a href={url} target='_blank' rel='noreferrer'>
      <img
        src={url}
        alt={t('Payment QR code')}
        className='max-h-48 rounded-md border'
      />
    </a>
  )
}

// 退款审核弹窗：申请信息 + 优惠/实付快照 + 通过/驳回。
// 通过仅标记状态，实际退款由运营在支付渠道人工完成。
export function ReviewRefundDialog(props: ReviewRefundDialogProps) {
  const { t } = useTranslation()
  const req = props.request
  const [note, setNote] = useState('')

  const review = useMutation({
    mutationFn: (action: 'approve' | 'reject') => {
      if (!req) return Promise.reject(new Error('no request'))
      return adminReviewRefundRequest(req.id, {
        action,
        note: note || undefined,
        expected_version: req.version,
      })
    },
    onSuccess: () => {
      toast.success(t('Reviewed'))
      props.onOpenChange(false)
      props.onReviewed()
    },
    onError: (e) => handleServerError(e, t('Review failed')),
  })

  if (!req) return null
  const reviewable = req.status === 'pending'
  const hasDiscount = Number.parseFloat(req.discount_money) > 0
  const money = (v: string) => formatServerMoney(v, req.currency)
  // 老申请没有 refundable_money 快照时按实付兜底
  const refundableCap =
    Number.parseFloat(req.refundable_money) > 0
      ? req.refundable_money
      : req.paid_money

  return (
    <Dialog
      open={props.request != null}
      onOpenChange={(open) => {
        if (!open) setNote('')
        props.onOpenChange(open)
      }}
    >
      <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-xl'>
        <DialogHeader>
          <DialogTitle>
            {t('Refund request')} #{req.id}
          </DialogTitle>
        </DialogHeader>
        <div className='space-y-2'>
          <DetailRow
            label={t('User')}
            value={`${req.username ?? ''} #${req.user_id}`.trim()}
          />
          <DetailRow
            label={t('Balance')}
            value={
              <span className='tabular-nums'>
                {req.user_quota != null
                  ? formatQuotaWithCurrency(req.user_quota)
                  : '—'}
                <span className='text-muted-foreground'>
                  {' '}
                  · {t('At apply')} {formatQuotaWithCurrency(req.apply_quota)}
                </span>
              </span>
            }
          />
          <DetailRow
            label={t('Order')}
            value={<code className='font-mono'>{req.trade_no}</code>}
          />
          <DetailRow
            label={t('Face amount')}
            value={
              <span className='tabular-nums'>
                {money((Number.parseFloat(req.money) + Number.parseFloat(req.discount_money)).toFixed(2))}
              </span>
            }
          />
          {hasDiscount ? (
            <DetailRow
              label={t('Promotion')}
              value={
                <span className='text-amber-600 dark:text-amber-400 tabular-nums'>
                  −{money(req.discount_money)}
                </span>
              }
            />
          ) : null}
          <DetailRow
            label={t('Principal')}
            value={<span className='tabular-nums'>{money(req.money)}</span>}
          />
          <DetailRow
            label={t('Service fee')}
            value={<span className='tabular-nums'>{money(req.fee_money)}</span>}
          />
          <DetailRow
            label={t('Requested')}
            value={
              <span className='font-medium tabular-nums'>
                {money(
                  Number.parseFloat(req.request_money) > 0
                    ? req.request_money
                    : req.paid_money
                )}
              </span>
            }
          />
          <DetailRow
            label={t('Max refundable')}
            value={
              <span className='tabular-nums'>{money(refundableCap)}</span>
            }
          />
          <DetailRow
            label={t('Credited quota')}
            value={formatQuotaWithCurrency(req.credited_quota)}
          />
          {req.reversed_quota > 0 ? (
            <DetailRow
              label={t('Quota reversed')}
              value={
                <span className='tabular-nums'>
                  −{formatQuotaWithCurrency(req.reversed_quota)}
                </span>
              }
            />
          ) : null}
          <DetailRow label={t('Refund reason')} value={req.reason} />
          {req.payout_info ? (
            <DetailRow
              label={t('Refund account info')}
              value={<span className='font-mono'>{req.payout_info}</span>}
            />
          ) : null}
          {req.qr_image ? (
            <DetailRow
              label={t('Payment QR code')}
              value={<RefundQrImage requestId={req.id} />}
            />
          ) : null}
          <DetailRow
            label={t('Applied')}
            value={dayjs.unix(req.created_at).format('YYYY-MM-DD HH:mm')}
          />
          <DetailRow
            label={t('Status')}
            value={
              <Badge variant={REFUND_STATUS_VARIANTS[req.status] ?? 'outline'}>
                {t(REFUND_STATUS_LABELS[req.status] ?? req.status)}
              </Badge>
            }
          />
          {req.review_note ? (
            <DetailRow label={t('Review note')} value={req.review_note} />
          ) : null}
        </div>
        {hasDiscount && reviewable ? (
          <p className='bg-amber-500/10 text-amber-700 dark:text-amber-400 rounded-md px-3 py-2 text-xs'>
            {t(
              'This order used a promotion. Refund at most the paid amount; the promotional difference is not refundable.'
            )}
          </p>
        ) : null}
        {reviewable ? (
          <div className='space-y-1.5 pt-2'>
            <Label htmlFor='refund-review-note'>
              {t('Note (required to reject)')}
            </Label>
            <Textarea
              id='refund-review-note'
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        ) : null}
        <DialogFooter>
          <Button
            type='button'
            variant='outline'
            onClick={() => props.onOpenChange(false)}
          >
            {t('Close')}
          </Button>
          {reviewable ? (
            <>
              <Button
                type='button'
                disabled={review.isPending}
                onClick={() => review.mutate('approve')}
              >
                {t('Approve')}
              </Button>
              <Button
                type='button'
                variant='destructive'
                disabled={!note.trim() || review.isPending}
                onClick={() => review.mutate('reject')}
              >
                {t('Reject')}
              </Button>
            </>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
