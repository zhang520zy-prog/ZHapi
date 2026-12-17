/* Copyright (C) 2023-2026 QuantumNous — AGPL-3.0-or-later */
import { ArrowUpRight, Download } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { IconGithub } from '@/assets/brand-icons/icon-github'
import { Button } from '@/components/ui/button'

import { RELAYDESK_GITEE_URL, RELAYDESK_RELEASES_URL } from '../constants'

export function RelayDeskDownloads() {
  const { t } = useTranslation()

  return (
    <div className='mobius-downloads'>
      <div className='mobius-actions'>
        <Button
          className='mobius-button'
          role='link'
          render={
            <a
              href={RELAYDESK_RELEASES_URL}
              target='_blank'
              rel='noopener noreferrer'
            />
          }
        >
          <IconGithub aria-hidden='true' />
          {t('Download from GitHub')}
          <ArrowUpRight aria-hidden='true' />
        </Button>
        <Button
          variant='outline'
          className='mobius-button mobius-button-ghost'
          role='link'
          render={
            <a
              href={RELAYDESK_GITEE_URL}
              target='_blank'
              rel='noopener noreferrer'
            />
          }
        >
          <Download aria-hidden='true' />
          {t('Download from Gitee')}
          <ArrowUpRight aria-hidden='true' />
        </Button>
      </div>
      <p className='mobius-platforms'>
        Windows <span>/</span> macOS <span>/</span> Linux
      </p>
    </div>
  )
}
