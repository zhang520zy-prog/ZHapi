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
import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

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
import { formatServerMoney } from '@/lib/currency'
import { handleServerError } from '@/lib/handle-server-error'

import type { BillingEntry } from '@/features/wallet/types'
import { createRefundRequest, getRefundQuote, uploadRefundQr } from '../api'

interface RequestRefundDialogProps {
  entry: BillingEntry | null
  onOpenChange: (open: boolean) => void
  onSubmitted: () => void
}

function topUpIdOf(entry: BillingEntry): number {
  return Number.parseInt(entry.id.split(':')[1] ?? '0')
}

// 用户退款申请弹窗：可退额度预览（余额折算、优惠已扣除）+ 自由金额 + 必填理由。
export function RequestRefundDialog(props: RequestRefundDialogProps) {
  const { t } = useTranslation()
  const entry = props.entry
  const [reason, setReason] = useState('')
  const [amount, setAmount] = useState('')
  const [payout, setPayout] = useState('')
  const [qrFile, setQrFile] = useState<File | null>(null)
  const [qrPreview, setQrPreview] = useState('')
  const topUpId = entry ? topUpIdOf(entry) : 0

  const pickQr = (file: File | null) => {
    if (qrPreview) URL.revokeObjectURL(qrPreview)
    setQrFile(file)
    setQrPreview(file ? URL.createObjectURL(file) : '')
  }

  const quote = useQuery({
    queryKey: ['refund-quote', topUpId],
    queryFn: () => getRefundQuote(topUpId),
    enabled: entry != null,
    retry: false,
    meta: { errorToast: false },
  })
  const refundable = Number.parseFloat(quote.data?.refundable_money ?? '')
  const quoteReady = quote.isSuccess && Number.isFinite(refundable) && refundable > 0

  let refundableLabel = '…'
  if (!quote.isPending) {
    refundableLabel = quoteReady
      ? formatServerMoney(quote.data?.refundable_money ?? '0', quote.data?.currency ?? '')
      : t('No refundable balance')
  }

  useEffect(() => {
    setReason('')
    setAmount('')
    setPayout('')
    pickQr(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry?.id])
  useEffect(() => {
    if (quoteReady) setAmount(refundable.toFixed(2))
  }, [quoteReady, refundable])

  const parsed = Number.parseFloat(amount)
  const amountValid =
    Number.isFinite(parsed) && parsed > 0 && quoteReady && parsed <= refundable

  const submit = useMutation({
    mutationFn: async () => {
      if (!entry) throw new Error('no order')
      let qrName = ''
      if (qrFile) qrName = await uploadRefundQr(qrFile)
      return createRefundRequest({
        top_up_id: topUpIdOf(entry),
        reason: reason.trim(),
        amount: parsed.toFixed(2),
        payout_info: payout.trim() || undefined,
        qr_file: qrName || undefined,
      })
    },
    onSuccess: () => {
      toast.success(t('Refund request submitted'))
      props.onOpenChange(false)
      props.onSubmitted()
    },
    onError: (e) => handleServerError(e, t('Refund request failed')),
  })

  if (!entry) return null

  return (
    <Dialog
      open={props.entry != null}
      onOpenChange={(open) => {
        if (!open) {
          setReason('')
          setAmount('')
          setPayout('')
          pickQr(null)
        }
        props.onOpenChange(open)
      }}
    >
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>{t('Request a refund')}</DialogTitle>
        </DialogHeader>
        <div className='space-y-2 text-sm'>
          <div className='grid grid-cols-[7rem_1fr] gap-2'>
            <span className='text-muted-foreground'>{t('Order')}</span>
            <code className='break-all font-mono'>{entry.trade_no}</code>
          </div>
          <div className='grid grid-cols-[7rem_1fr] gap-2'>
            <span className='text-muted-foreground'>{t('Total paid')}</span>
            <span className='tabular-nums'>
              {formatServerMoney(entry.total_money, entry.currency)}
            </span>
          </div>
          <div className='grid grid-cols-[7rem_1fr] gap-2'>
            <span className='text-muted-foreground'>
              {t('Refundable balance')}
            </span>
            <span className='font-medium tabular-nums'>{refundableLabel}</span>
          </div>
          <p className='text-muted-foreground text-xs'>
            {t(
              'Refunds are limited by your remaining balance and the amount actually paid; promotional credit is deducted automatically.'
            )}
          </p>
        </div>
        <div className='space-y-1.5'>
          <div className='flex items-center justify-between'>
            <Label htmlFor='refund-amount'>{t('Refund amount')}</Label>
            <Button
              type='button'
              variant='ghost'
              size='sm'
              className='h-6 px-2 text-xs'
              disabled={!quoteReady}
              onClick={() => setAmount(refundable.toFixed(2))}
            >
              {t('Full refund')}
            </Button>
          </div>
          <Input
            id='refund-amount'
            type='number'
            min='0.01'
            step='0.01'
            max={quoteReady ? refundable : undefined}
            value={amount}
            disabled={!quoteReady || submit.isPending}
            onChange={(e) => setAmount(e.target.value)}
          />
          {amount !== '' && !amountValid && quoteReady ? (
            <p className='text-destructive text-xs'>
              {t(
                'Amount must be a positive number up to the refundable balance'
              )}
            </p>
          ) : null}
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='refund-payout'>
            {t('Refund account info')} ({t('Optional')})
          </Label>
          <Input
            id='refund-payout'
            maxLength={500}
            placeholder={t(
              'Alipay / WeChat / bank account for manual payout if channel refund is unavailable'
            )}
            value={payout}
            onChange={(e) => setPayout(e.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='refund-qr'>
            {t('Payment QR code')} ({t('Optional')})
          </Label>
          <div className='flex items-center gap-3'>
            <Input
              id='refund-qr'
              type='file'
              accept='image/png,image/jpeg,image/webp,image/gif'
              className='text-xs'
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null
                if (f && f.size > 5 * 1024 * 1024) {
                  toast.error(t('Image must be under 5 MB'))
                  e.target.value = ''
                  return
                }
                pickQr(f)
              }}
            />
            {qrPreview ? (
              <img
                src={qrPreview}
                alt=''
                className='h-12 w-12 rounded border object-cover'
              />
            ) : null}
          </div>
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='refund-reason'>{t('Refund reason')}</Label>
          <Textarea
            id='refund-reason'
            rows={3}
            maxLength={500}
            placeholder={t('Tell us why you need a refund...')}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        <DialogFooter>
          <Button
            type='button'
            variant='outline'
            onClick={() => props.onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            disabled={!reason.trim() || !amountValid || submit.isPending}
            onClick={() => submit.mutate()}
          >
            {t('Submit request')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
