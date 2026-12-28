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
import { Inbox, X } from 'lucide-react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import type { UserNotificationItem } from '@/lib/api'
import { formatDateTimeObject } from '@/lib/time'
import { cn } from '@/lib/utils'

interface NotificationToastsProps {
  items: UserNotificationItem[]
  onDismiss: (id: number) => void
  onOpen: (id: number) => void
}

const TYPE_DOT_CLASS: Record<string, string> = {
  invoice_issued: 'bg-emerald-500',
  refund_result: 'bg-emerald-500',
  invoice_request: 'bg-amber-500',
  payment_refund: 'bg-amber-500',
}

/**
 * Bottom-right popup stack for newly arrived in-site messages. Mounted next to
 * the notification popover so every layout header surfaces fresh messages.
 */
export function NotificationToasts({
  items,
  onDismiss,
  onOpen,
}: NotificationToastsProps) {
  const { t } = useTranslation()
  if (items.length === 0) return null

  return createPortal(
    <div
      className='fixed right-4 bottom-4 z-[80] flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2'
      role='region'
      aria-label={t('New messages')}
    >
      {items.map((item) => (
        <div
          key={item.id}
          className='bg-card animate-in slide-in-from-bottom-2 fade-in rounded-xl border p-3 shadow-xl'
        >
          <div className='flex items-start gap-2'>
            <span
              className={cn(
                'mt-1.5 inline-block size-2 shrink-0 rounded-full',
                TYPE_DOT_CLASS[item.type] ?? 'bg-primary'
              )}
              aria-hidden='true'
            />
            <div className='flex min-w-0 flex-1 flex-col gap-1'>
              <div className='flex items-center justify-between gap-2'>
                <span className='truncate text-sm font-medium'>
                  {item.title}
                </span>
                <Button
                  variant='ghost'
                  size='icon'
                  className='size-6 shrink-0'
                  aria-label={t('Close')}
                  onClick={() => onDismiss(item.id)}
                >
                  <X className='size-3.5' />
                </Button>
              </div>
              <div className='text-muted-foreground line-clamp-2 text-sm'>
                {item.content}
              </div>
              <div className='mt-1 flex items-center justify-between'>
                <span className='text-muted-foreground text-xs'>
                  {formatDateTimeObject(new Date(item.created_at * 1000))}
                </span>
                <Button
                  variant='outline'
                  size='sm'
                  className='h-7 gap-1'
                  onClick={() => onOpen(item.id)}
                >
                  <Inbox className='size-3.5' />
                  {t('View')}
                </Button>
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>,
    document.body
  )
}
