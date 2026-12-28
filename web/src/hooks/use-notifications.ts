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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, useMemo, useEffect, useRef, useCallback } from 'react'

import { useStatus } from '@/hooks/use-status'
import {
  getNotice,
  getUserNotifications,
  markUserNotificationsRead,
  type UserNotificationItem,
} from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'
import { useNotificationStore } from '@/stores/notification-store'

export type NotificationTab = 'notice' | 'announcements' | 'messages'

/** How long a bottom-right incoming-message popup stays visible. */
const INCOMING_POPUP_MS = 10_000
/** Max popups re-surfaced on session start for still-unread messages. */
const INCOMING_REMINDER_COUNT = 3
/** Max simultaneous popups. */
const INCOMING_POPUP_LIMIT = 5

/**
 * Compute which notifications should surface as popups for this fetch.
 * `seenIds` tracks every notification id ever fetched this session; on the
 * first fetch (`primed === false`) the newest unread items are re-surfaced as
 * a reminder and all ids are marked seen.
 */
export function collectIncomingNotifications(
  items: UserNotificationItem[],
  seenIds: Set<number>,
  primed: boolean
): UserNotificationItem[] {
  const fresh: UserNotificationItem[] = []
  for (const item of items) {
    if (item.read_at === 0 && !seenIds.has(item.id)) {
      fresh.push(item)
    }
    seenIds.add(item.id)
  }
  if (!primed) return fresh.slice(0, INCOMING_REMINDER_COUNT)
  return fresh
}

function hashString(input: string): string {
  let hash = 0
  if (!input) return '0'

  for (let i = 0; i < input.length; i += 1) {
    const chr = input.charCodeAt(i)
    hash = (hash << 5) - hash + chr
    hash |= 0
  }

  return hash.toString(36)
}

/**
 * Generate a unique key for an announcement
 * Prefer backend id, fall back to a content hash so edits register
 */
export function getAnnouncementKey(item: Record<string, unknown>): string {
  if (!item) return ''

  if (item.id !== undefined && item.id !== null) {
    return `id:${item.id}`
  }

  const fingerprint = JSON.stringify({
    publishDate: (item?.publishDate as string) || '',
    content: ((item?.content as string) || '').trim(),
    extra: ((item?.extra as string) || '').trim(),
    type: (item?.type as string) || '',
    title: ((item?.title as string) || '').trim(),
    link: ((item?.link as string) || '').trim(),
  })
  return `hash:${hashString(fingerprint)}`
}

/**
 * Hook to manage notifications (Notice + Announcements)
 * Provides unread counts and read status management
 */
export function useNotifications() {
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [activeTab, setActiveTab] = useState<NotificationTab>('notice')
  const queryClient = useQueryClient()
  const isAuthenticated = useAuthStore((s) => s.auth.user !== null)

  // Fetch Notice from API
  const {
    data: noticeResponse,
    isLoading: noticeLoading,
    refetch: refetchNotice,
  } = useQuery({
    queryKey: ['notice'],
    queryFn: async () => requireServerSuccess(await getNotice()),
    staleTime: 1000 * 60 * 5, // 5 minutes
  })

  // Fetch Announcements from status
  const { status, loading: statusLoading } = useStatus()
  const announcementsEnabled = status?.announcements_enabled ?? false
  const announcements = useMemo<Record<string, unknown>[]>(() => {
    if (!announcementsEnabled) return []
    return ((status?.announcements || []) as Record<string, unknown>[]).slice(
      0,
      20
    )
  }, [announcementsEnabled, status?.announcements])

  // Fetch in-site user notifications
  const { data: userNotificationData } = useQuery({
    queryKey: ['user-notifications'],
    queryFn: () => getUserNotifications(1, 20),
    enabled: isAuthenticated,
    staleTime: 1000 * 30,
    refetchInterval: 1000 * 60,
  })
  const userNotifications = useMemo(
    () => userNotificationData?.page.items ?? [],
    [userNotificationData]
  )
  const userUnreadCount = userNotificationData?.unreadCount ?? 0

  // Bottom-right popups for newly arrived (or still unread) messages.
  const [incoming, setIncoming] = useState<UserNotificationItem[]>([])
  const seenIdsRef = useRef(new Set<number>())
  const primedRef = useRef(false)
  const dismissTimersRef = useRef(new Map<number, number>())

  const dismissIncoming = useCallback((id: number) => {
    const timer = dismissTimersRef.current.get(id)
    if (timer !== undefined) {
      window.clearTimeout(timer)
      dismissTimersRef.current.delete(id)
    }
    setIncoming((prev) => prev.filter((item) => item.id !== id))
  }, [])

  const scheduleDismiss = useCallback(
    (ids: number[]) => {
      for (const id of ids) {
        if (dismissTimersRef.current.has(id)) continue
        const timer = window.setTimeout(() => {
          dismissTimersRef.current.delete(id)
          setIncoming((prev) => prev.filter((item) => item.id !== id))
        }, INCOMING_POPUP_MS)
        dismissTimersRef.current.set(id, timer)
      }
    },
    []
  )

  useEffect(() => {
    const items = userNotificationData?.page.items
    if (!items) return
    const fresh = collectIncomingNotifications(
      items,
      seenIdsRef.current,
      primedRef.current
    )
    primedRef.current = true
    if (fresh.length === 0) return
    setIncoming((prev) => {
      const known = new Set(prev.map((item) => item.id))
      const added = fresh.filter((item) => !known.has(item.id))
      return [...prev, ...added].slice(-INCOMING_POPUP_LIMIT)
    })
    scheduleDismiss(fresh.map((item) => item.id))
  }, [userNotificationData, scheduleDismiss])

  // Reset tracking when the session ends so the next login re-primes.
  useEffect(() => {
    if (isAuthenticated) return
    primedRef.current = false
    seenIdsRef.current.clear()
    for (const timer of dismissTimersRef.current.values()) {
      window.clearTimeout(timer)
    }
    dismissTimersRef.current.clear()
    setIncoming([])
  }, [isAuthenticated])

  const markMessagesReadMutation = useMutation({
    mutationFn: (ids?: number[]) => markUserNotificationsRead(ids),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['user-notifications'] })
    },
  })
  const markAllMessagesRead = () => {
    if (userUnreadCount > 0) {
      markMessagesReadMutation.mutate(undefined)
    }
  }

  // Notification store
  const {
    lastReadNotice,
    markNoticeRead,
    markAnnouncementsRead,
    isAnnouncementRead,
  } = useNotificationStore()

  // Extract notice content
  const noticeContent = noticeResponse?.success
    ? (noticeResponse.data || '').trim()
    : ''

  // Calculate unread counts
  const unreadCounts = useMemo(() => {
    const noticeUnread =
      noticeContent && noticeContent !== lastReadNotice ? 1 : 0

    const announcementsUnread = announcements.filter(
      (item: Record<string, unknown>) => {
        const key = getAnnouncementKey(item)
        return !isAnnouncementRead(key)
      }
    ).length

    return {
      notice: noticeUnread,
      announcements: announcementsUnread,
      total: noticeUnread + announcementsUnread + userUnreadCount,
    }
  }, [
    noticeContent,
    lastReadNotice,
    announcements,
    isAnnouncementRead,
    userUnreadCount,
  ])

  const markAnnouncementsAsRead = () => {
    if (announcements.length > 0) {
      const allKeys = announcements.map((item: Record<string, unknown>) =>
        getAnnouncementKey(item)
      )
      markAnnouncementsRead(allKeys)
    }
  }

  // Handle popover open
  const handleOpenPopover = (tab?: NotificationTab) => {
    const nextTab = tab || activeTab

    // Mark currently visible content as read when opening the notification center
    if (noticeContent) {
      markNoticeRead(noticeContent)
    }
    if (nextTab === 'announcements') {
      markAnnouncementsAsRead()
    }
    if (nextTab === 'messages') {
      markAllMessagesRead()
    }

    setActiveTab(nextTab)
    setPopoverOpen(true)
  }

  const handlePopoverOpenChange = (open: boolean) => {
    if (open) {
      handleOpenPopover(activeTab)
      return
    }

    setPopoverOpen(false)
  }

  // Handle tab change - mark announcements as read when switching to that tab
  const handleTabChange = (tab: NotificationTab) => {
    setActiveTab(tab)

    if (tab === 'announcements') {
      markAnnouncementsAsRead()
    }
    if (tab === 'messages') {
      markAllMessagesRead()
    }
  }

  return {
    // Data
    notice: noticeContent,
    announcements,
    userNotifications,
    loading: noticeLoading || statusLoading,

    // Unread counts
    unreadCount: unreadCounts.total,
    unreadNoticeCount: unreadCounts.notice,
    unreadAnnouncementsCount: unreadCounts.announcements,

    // Bottom-right popups for incoming messages
    incoming,
    dismissIncoming,

    // Popover state
    popoverOpen,
    setPopoverOpen: handlePopoverOpenChange,
    activeTab,
    setActiveTab: handleTabChange,

    // Actions
    openPopover: handleOpenPopover,
    closePopover: () => setPopoverOpen(false),
    refetchNotice,
  }
}
