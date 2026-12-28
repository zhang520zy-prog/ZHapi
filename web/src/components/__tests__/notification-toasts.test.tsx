import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { UserNotificationItem } from '@/lib/api'
import { collectIncomingNotifications } from '@/hooks/use-notifications'
import { NotificationToasts } from '../notification-toasts'

function item(id: number, read_at = 0): UserNotificationItem {
  return {
    id,
    type: 'payment_refund',
    title: `新的退款申请 #${id}`,
    content: `content ${id}`,
    read_at,
    created_at: 1798434298,
  }
}

afterEach(cleanup)

describe('collectIncomingNotifications', () => {
  it('re-surfaces up to 3 unread on first fetch and marks all ids seen', () => {
    const seen = new Set<number>()
    const items = [item(1, 100), item(2), item(3), item(4), item(5)]
    const fresh = collectIncomingNotifications(items, seen, false)
    expect(fresh.map((i) => i.id)).toEqual([2, 3, 4])
    expect(seen.size).toBe(5)
  })

  it('only surfaces new unread ids on later fetches', () => {
    const seen = new Set<number>()
    collectIncomingNotifications([item(1), item(2)], seen, false)
    const fresh = collectIncomingNotifications(
      [item(1, 100), item(2), item(3), item(4, 100)],
      seen,
      true
    )
    expect(fresh.map((i) => i.id)).toEqual([3])
  })

  it('returns nothing when every item is already seen or read', () => {
    const seen = new Set<number>([1, 2])
    expect(
      collectIncomingNotifications([item(1), item(2, 50)], seen, true)
    ).toEqual([])
  })
})

describe('NotificationToasts', () => {
  it('renders nothing without items', () => {
    const { container } = render(
      <NotificationToasts items={[]} onDismiss={vi.fn()} onOpen={vi.fn()} />
    )
    expect(container.firstChild).toBeNull()
  })

  it('dismisses via close button and opens via view button', async () => {
    const onDismiss = vi.fn()
    const onOpen = vi.fn()
    render(
      <NotificationToasts
        items={[item(9), item(10)]}
        onDismiss={onDismiss}
        onOpen={onOpen}
      />
    )
    expect(screen.getByText('新的退款申请 #9')).toBeTruthy()
    const user = userEvent.setup()
    const closes = screen.getAllByRole('button', { name: 'Close' })
    await user.click(closes[0])
    expect(onDismiss).toHaveBeenCalledWith(9)
    const views = screen.getAllByRole('button', { name: 'View' })
    await user.click(views[1])
    expect(onOpen).toHaveBeenCalledWith(10)
  })
})
