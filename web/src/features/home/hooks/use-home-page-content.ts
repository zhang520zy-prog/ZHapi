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
import { queryOptions, useQuery } from '@tanstack/react-query'
import i18next from 'i18next'

import { isHttpUrl } from '@/lib/content-format'
import { handleServerError } from '@/lib/handle-server-error'

import { getHomePageContent } from '../api'
import type { HomePageContentResult } from '../types'

const STORAGE_KEY = 'home_page_content'

// Share the startup request with the route, then revalidate using the ETag.
export const homePageQuery = queryOptions({
  queryKey: ['home-page-content'],
  staleTime: 10_000,
  gcTime: 30_000,
  queryFn: async () => {
    let content = ''
    try {
      const response = await getHomePageContent()
      if (response.success && response.data) content = response.data
    } catch (error) {
      handleServerError(error, i18next.t('Failed to load home page content'))
      try {
        return localStorage.getItem(STORAGE_KEY) ?? ''
      } catch {
        return ''
      }
    }
    try {
      if (content) localStorage.setItem(STORAGE_KEY, content)
      else localStorage.removeItem(STORAGE_KEY)
    } catch {
      // Storage may be unavailable in private browsing.
    }
    return content
  },
})

export function useHomePageContent(): HomePageContentResult {
  const query = useQuery(homePageQuery)
  const content = query.data ?? ''
  return { content, isLoaded: !query.isPending, isUrl: isHttpUrl(content) }
}
