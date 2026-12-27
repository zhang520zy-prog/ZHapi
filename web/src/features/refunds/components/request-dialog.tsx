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
import { formatServerMoney } from '@/lib/currency'
import { handleServerError } from '@/lib/handle-server-error'

import type { BillingEntry } from '@/features/wallet/types'
import { createRefundRequest } from '../api'

interface RequestRefundDialogProps {
  entry: BillingEntry | null
  onOpenChange: (open: boolean) => void
  onSubmitted: () => void
}

function topUpIdOf(entry: BillingEntry): number {
  return Number.parseInt(entry.id.split(':')[1] ?? '0')
}

// 用户退款申请弹窗：订单摘要 + 必填退款理由（服务端同样强校验）。
export function RequestRefundDialog(props: RequestRefundDialogProps) {
  const { t } = useTranslation()
  const entry = props.entry
  const [reason, setReason] = useState('')

  const submit = useMutation({
    mutationFn: () => {
      if (!entry) return Promise.reject(new Error('no order'))
      return createRefundRequest({
        top_up_id: topUpIdOf(entry),
        reason: reason.trim(),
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
        if (!open) setReason('')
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
          <p className='text-muted-foreground text-xs'>
            {t(
              'Refunds are limited to the amount actually paid; promotional credit is not refundable.'
            )}
          </p>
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
            disabled={!reason.trim() || submit.isPending}
            onClick={() => submit.mutate()}
          >
            {t('Submit request')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
