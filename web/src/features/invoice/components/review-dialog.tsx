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
import { useState } from 'react'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import dayjs from '@/lib/dayjs'
import { formatFeeRateBps } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'

import { adminReviewInvoice, adminUploadInvoiceFile, type InvoiceRequest } from '../api'
import {
  INVOICE_STATUS_LABELS,
  INVOICE_STATUS_VARIANTS,
  INVOICE_TYPE_LABELS,
} from '../lib/labels'

interface ReviewInvoiceDialogProps {
  invoice: InvoiceRequest | null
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

// 审核弹窗：完整开票信息 + 文件链接/备注输入 + 状态推进操作。
export function ReviewInvoiceDialog(props: ReviewInvoiceDialogProps) {
  const { t } = useTranslation()
  const inv = props.invoice
  const [note, setNote] = useState('')
  const [fileUrl, setFileUrl] = useState('')
  const [file, setFile] = useState<File | null>(null)

  const review = useMutation({
    mutationFn: async (action: 'processing' | 'issued' | 'rejected') => {
      if (!inv) throw new Error('no invoice')
      if (action === 'issued' && file) {
        await adminUploadInvoiceFile(inv.id, file)
      }
      return adminReviewInvoice(inv.id, {
        action,
        note: note || undefined,
        file_url: fileUrl || undefined,
        expected_version: inv.version,
      })
    },
    onSuccess: () => {
      toast.success(t('Reviewed'))
      props.onOpenChange(false)
      props.onReviewed()
    },
    onError: (e) => handleServerError(e, t('Review failed')),
  })

  if (!inv) return null
  const reviewable = inv.status === 'pending' || inv.status === 'processing'

  return (
    <Dialog
      open={props.invoice != null}
      onOpenChange={(open) => {
        if (!open) {
          setNote('')
          setFileUrl('')
          setFile(null)
        }
        props.onOpenChange(open)
      }}
    >
      <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-xl'>
        <DialogHeader>
          <DialogTitle>
            {t('Invoice request')} #{inv.id}
          </DialogTitle>
        </DialogHeader>
        <div className='space-y-2'>
          <DetailRow label={t('User')} value={`#${inv.user_id}`} />
          <DetailRow label={t('Buyer')} value={inv.buyer_name} />
          {inv.tax_no ? (
            <DetailRow label={t('Taxpayer ID')} value={inv.tax_no} />
          ) : null}
          <DetailRow
            label={t('Invoice type')}
            value={t(INVOICE_TYPE_LABELS[inv.invoice_type] ?? inv.invoice_type)}
          />
          {inv.category ? (
            <DetailRow label={t('Invoice category')} value={t(inv.category)} />
          ) : null}
          <DetailRow label={t('Item')} value={t(inv.item)} />
          <DetailRow
            label={t('Amount')}
            value={<span className='tabular-nums'>¥{inv.amount_cny}</span>}
          />
          <DetailRow
            label={t('Fee')}
            value={
              <span className='tabular-nums'>
                ¥{inv.fee_cny} ({formatFeeRateBps(inv.fee_rate_bps)})
              </span>
            }
          />
          <DetailRow label={t('Receiving email')} value={inv.email} />
          {inv.details ? (
            <DetailRow label={t('Details')} value={inv.details} />
          ) : null}
          <DetailRow
            label={t('Applied')}
            value={dayjs.unix(inv.created_at).format('YYYY-MM-DD HH:mm')}
          />
          <DetailRow
            label={t('Status')}
            value={
              <Badge variant={INVOICE_STATUS_VARIANTS[inv.status] ?? 'outline'}>
                {t(INVOICE_STATUS_LABELS[inv.status] ?? inv.status)}
              </Badge>
            }
          />
        </div>
        {reviewable ? (
          <div className='space-y-3 pt-2'>
            <div className='space-y-1.5'>
              <Label htmlFor='invoice-review-upload'>
                {t('Invoice PDF (upload for issuing)')}
              </Label>
              <Input
                id='invoice-review-upload'
                type='file'
                accept='application/pdf'
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
              {inv.file_name ? (
                <p className='text-muted-foreground text-xs'>
                  {t('Uploaded file')}: {inv.file_name}
                </p>
              ) : null}
            </div>
            <div className='space-y-1.5'>
              <Label htmlFor='invoice-review-file'>
                {t('File URL (for issuing)')}
              </Label>
              <Input
                id='invoice-review-file'
                placeholder='https://…'
                value={fileUrl}
                onChange={(e) => setFileUrl(e.target.value)}
              />
              <p className='text-muted-foreground text-xs'>
                {t('Use the PDF upload above or an external link; the PDF is attached to the notification email.')}
              </p>
            </div>
            <div className='space-y-1.5'>
              <Label htmlFor='invoice-review-note'>
                {t('Note (required to reject)')}
              </Label>
              <Textarea
                id='invoice-review-note'
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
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
          {reviewable && inv.status === 'pending' ? (
            <Button
              type='button'
              variant='outline'
              disabled={review.isPending}
              onClick={() => review.mutate('processing')}
            >
              {t('Start')}
            </Button>
          ) : null}
          {reviewable ? (
            <>
              <Button
                type='button'
                disabled={(!fileUrl.trim() && !file && !inv.file_name) || review.isPending}
                onClick={() => review.mutate('issued')}
              >
                {t('Issue')}
              </Button>
              <Button
                type='button'
                variant='destructive'
                disabled={!note.trim() || review.isPending}
                onClick={() => review.mutate('rejected')}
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
