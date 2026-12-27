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
import {
  Box,
  ClipboardList,
  CreditCard,
  FileText,
  Key,
  LayoutDashboard,
  ListTodo,
  PlugZap,
  Radio,
  ServerCog,
  Settings,
  Share2,
  ShieldCheck,
  Ticket,
  User,
  Users,
  Wallet,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { NavLink, SidebarData } from '@/components/layout/types'
import { hasPermission } from '@/lib/admin-permissions'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

/**
 * Root navigation groups for the application sidebar.
 *
 * These are shown when the URL does not match any nested sidebar view
 * registered in `layout/lib/sidebar-view-registry.ts`.
 */
export function useSidebarData(): SidebarData {
  const { t } = useTranslation()
  const user = useAuthStore((s) => s.auth.user)
  const isAdmin = (user?.role ?? 0) >= ROLE.ADMIN
  const canReferralAdmin = isAdmin && hasPermission(user, 'referral', 'read')
  const canInvoiceAdmin = isAdmin && hasPermission(user, 'invoice', 'read')
  const canRefundAdmin = isAdmin && hasPermission(user, 'payment', 'read')

  // Regular users only see their own risk events; the admin view of the
  // same page lives in the Admin group below.
  const riskEventsItem: NavLink = {
    title: t('Risk events'),
    url: '/risk-events',
    icon: ShieldCheck,
  }

  return {
    navGroups: [
      {
        id: 'core',
        title: t('Core controls'),
        items: [
          {
            title: t('Dashboard'),
            url: '/dashboard',
            activeUrls: ['/dashboard'],
            icon: LayoutDashboard,
          },
          {
            title: t('API Keys'),
            url: '/keys',
            icon: Key,
          },
          {
            title: t('Model Square'),
            url: '/pricing',
            icon: Box,
          },
          {
            title: t('Usage Logs'),
            url: '/usage-logs/common',
            icon: FileText,
          },
          {
            title: t('Task Logs'),
            url: '/usage-logs/task',
            activeUrls: ['/usage-logs/drawing'],
            configUrls: ['/usage-logs/drawing', '/usage-logs/task'],
            icon: ListTodo,
          },
        ],
      },
      {
        id: 'account',
        title: t('Account settings'),
        items: [
          {
            title: t('Wallet'),
            url: '/wallet',
            icon: Wallet,
          },
          {
            title: t('Invoices'),
            url: '/invoice',
            icon: FileText,
          },
          {
            title: t('Referral rewards'),
            url: '/referral',
            icon: Share2,
          },
          ...(isAdmin ? [] : [riskEventsItem]),
          {
            title: t('Personal Settings'),
            url: '/profile',
            icon: User,
          },
        ],
      },
      {
        id: 'admin',
        title: t('Admin'),
        items: [
          {
            title: t('Channels'),
            url: '/channels',
            icon: Radio,
          },
          {
            title: t('Models'),
            url: '/models/metadata',
            icon: Box,
          },
          {
            title: t('Users'),
            url: '/users',
            icon: Users,
          },
          {
            title: t('Subscriptions'),
            url: '/subscriptions',
            icon: CreditCard,
          },
          {
            title: t('Redemption Codes'),
            url: '/redemption-codes',
            icon: Ticket,
          },
          ...(canReferralAdmin
            ? [
                {
                  title: t('Referral admin'),
                  url: '/referral/admin' as const,
                  icon: Share2,
                  requiredRole: ROLE.ADMIN,
                },
              ]
            : []),
          ...(canInvoiceAdmin
            ? [
                {
                  title: t('Invoice review'),
                  url: '/invoice/admin' as const,
                  icon: FileText,
                  requiredRole: ROLE.ADMIN,
                },
              ]
            : []),
          {
            title: t('Payment exceptions'),
            url: '/payment-events',
            icon: Wallet,
            requiredRole: ROLE.ADMIN,
          },
          ...(canRefundAdmin
            ? [
                {
                  title: t('Refund requests'),
                  url: '/refund/admin' as const,
                  icon: Wallet,
                  requiredRole: ROLE.ADMIN,
                },
              ]
            : []),
          { ...riskEventsItem, requiredRole: ROLE.ADMIN },
          {
            title: t('Audit Logs'),
            url: '/usage-logs/audit',
            icon: ClipboardList,
            requiredRole: ROLE.ADMIN,
          },
          {
            title: t('System Info'),
            url: '/system-info',
            icon: ServerCog,
            requiredRole: ROLE.SUPER_ADMIN,
          },
          {
            title: t('Task Plugins'),
            url: '/task-plugins',
            icon: PlugZap,
            requiredRole: ROLE.SUPER_ADMIN,
          },
          {
            title: t('System Settings'),
            url: '/system-settings/site',
            activeUrls: ['/system-settings'],
            icon: Settings,
          },
        ],
      },
    ],
  }
}
