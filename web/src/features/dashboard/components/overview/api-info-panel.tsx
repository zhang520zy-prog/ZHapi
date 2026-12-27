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
import { Route } from 'lucide-react'
import { useState, useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { IconBadge } from '@/components/ui/icon-badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useApiInfo } from '@/features/dashboard/hooks/use-status-data'
import {
  testUrlLatency,
  getDefaultPingStatus,
} from '@/features/dashboard/lib/api-info'
import type {
  ApiInfoClient,
  PingStatusMap,
  ApiInfoItem,
} from '@/features/dashboard/types'

import { PanelWrapper } from '../ui/panel-wrapper'
import { ApiInfoItemComponent } from './api-info-item'

const CLIENT_TABS: { value: ApiInfoClient; label: string }[] = [
  { value: 'openai', label: 'OpenAI' },
  { value: 'claude', label: 'Claude' },
  { value: 'gemini', label: 'Gemini' },
]

export function ApiInfoPanel() {
  const { t } = useTranslation()
  const { items: list, loading } = useApiInfo()
  const [pingStatus, setPingStatus] = useState<PingStatusMap>({})
  const [activeClient, setActiveClient] = useState<ApiInfoClient>('openai')
  const hasClientScopes = useMemo(
    () => list.some((item) => (item.clients?.length ?? 0) > 0),
    [list]
  )
  const visibleList = useMemo(() => {
    if (!hasClientScopes) return list
    return list.filter(
      (item) =>
        !item.clients?.length || item.clients.includes(activeClient)
    )
  }, [list, hasClientScopes, activeClient])

  const handleTest = useCallback(async (url: string) => {
    setPingStatus((prev) => ({
      ...prev,
      [url]: { latency: null, testing: true, error: false },
    }))

    const result = await testUrlLatency(url)
    setPingStatus((prev) => ({ ...prev, [url]: result }))
  }, [])

  return (
    <PanelWrapper
      title={
        <span className='flex items-center gap-2'>
          <IconBadge tone='info' size='sm'>
            <Route />
          </IconBadge>
          {t('API Info')}
        </span>
      }
      description={t('Configured routes and latency checks')}
      loading={loading}
      empty={!list.length}
      emptyMessage={t('No API routes configured')}
      height='h-72'
      contentClassName='p-0'
    >
      {hasClientScopes && (
        <div className='border-border/60 border-b px-3 pt-2 sm:px-5'>
          <Tabs
            value={activeClient}
            onValueChange={(value) => setActiveClient(value as ApiInfoClient)}
          >
            <TabsList variant='line' className='h-8'>
              {CLIENT_TABS.map((tab) => (
                <TabsTrigger key={tab.value} value={tab.value}>
                  {t(tab.label)}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
      )}
      <ScrollArea className='h-72'>
        {visibleList.length ? (
          <div>
            {visibleList.map((item: ApiInfoItem, idx: number) => (
              <div
                key={item.url}
                className={
                  idx < visibleList.length - 1
                    ? 'border-border/60 border-b'
                    : ''
                }
              >
                <ApiInfoItemComponent
                  item={item}
                  status={pingStatus[item.url] || getDefaultPingStatus()}
                  onTest={handleTest}
                />
              </div>
            ))}
          </div>
        ) : (
          <div className='text-muted-foreground/60 flex h-72 items-center justify-center text-sm'>
            {t('No API routes for this client')}
          </div>
        )}
      </ScrollArea>
    </PanelWrapper>
  )
}
