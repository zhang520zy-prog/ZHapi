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
import { Link } from '@tanstack/react-router'
import { ArrowDown, ArrowUpRight, Download } from 'lucide-react'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'

import { LanguageSwitcher } from '@/components/language-switcher'
import { Button } from '@/components/ui/button'
import { useTheme } from '@/context/theme-provider'
import { useMediaQuery } from '@/hooks/use-media-query'
import { toIntlLocale } from '@/i18n/languages'
import { useAuthStore } from '@/stores/auth-store'

import '@/styles/home-mobius.css'

import { DataSculpture } from './components/data-sculpture'
import { RelayDeskDownloads } from './components/relaydesk-downloads'
import { SCRAMBLE_GLYPHS } from './lib/glyph-field'
import {
  autoplayAt,
  sectionReveal,
  stageAt,
  type AutoplayStop,
} from './lib/scroll-morph'

const DECODE_MS = 440
/** Seconds each section rests on screen while autoplaying, then seconds to glide on. */
const AUTOPLAY_HOLD = [4, 4, 6, 6, 6]
const AUTOPLAY_MOVE = [3.4, 3.6, 5.6, 5.2]

/**
 * Overlays a scrambled copy of the heading (same nodes, so lines wrap identically)
 * whose characters resolve left to right as `reveal` approaches 1.
 */
function decodeHeading(heading: HTMLElement, reveal: number) {
  let overlay = heading.querySelector<HTMLElement>(':scope > .mobius-decode')
  if (reveal >= 0.8) {
    heading.dataset.decoding = 'false'
    overlay?.remove()
    return
  }
  if (!overlay) {
    overlay = document.createElement('span')
    overlay.className = 'mobius-decode'
    overlay.setAttribute('aria-hidden', 'true')
    heading.append(overlay)
  }
  heading.dataset.decoding = 'true'
  const copy = document.createDocumentFragment()
  for (const node of heading.childNodes) {
    if (node !== overlay) copy.append(node.cloneNode(true))
  }
  const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT)
  const texts: Text[] = []
  while (walker.nextNode()) texts.push(walker.currentNode as Text)
  const total = texts.reduce((sum, text) => sum + text.data.length, 0)
  const resolved = Math.floor(total * Math.min(1, reveal * 1.25))
  const tick = Math.floor(performance.now() / 70)
  let index = 0
  for (const text of texts) {
    let next = ''
    for (const char of text.data) {
      next +=
        index < resolved || char.trim() === ''
          ? char
          : SCRAMBLE_GLYPHS[(index * 7 + tick) % SCRAMBLE_GLYPHS.length]
      index++
    }
    text.data = next
  }
  overlay.replaceChildren(copy)
}

/**
 * Normal scrolling page over one fixed canvas. Each section's place in the
 * document sets the sculpture's stage; its own place in the viewport sets how
 * readable its copy is.
 */
export function MobiusHome() {
  const { t, i18n } = useTranslation()
  const user = useAuthStore((s) => s.auth.user)
  const pageRef = useRef<HTMLDivElement>(null)
  const pausedRef = useRef(false)
  const stops = useRef<AutoplayStop[]>([])
  const stage = useRef(0)
  const [supported, setSupported] = useState(true)
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const short = useMediaQuery('(max-height: 540px)')
  const pinned = supported && !reduced && !short
  const decoded = useRef<boolean[]>([])
  const [cueGone, setCueGone] = useState(false)
  const [paused, setPaused] = useState(false)
  // The scroll hint is split into characters so it can break up like particles.
  const cueChars = [...t('Scroll down')].map((char, order) => ({
    char,
    order,
    id: `${order}:${char}`,
  }))
  // ZH Api is this site's own brand; the backend default system name is not shown here.
  const siteName = 'ZH Api'

  const readStage = useCallback(() => stage.current, [])

  // Scope html-level styles (smooth scroll, scroll padding) to this page only;
  // the attribute is removed on unmount so the console keeps its own behaviour.
  // The page is always dark: force the class while mounted so SPA navigation
  // into `/` (where ThemeProvider's effect does not re-run) cannot leave the
  // stored light preference behind the Mobius palette during lazy loading.
  // On unmount, restore the user's own resolved theme — `resolvedTheme` is
  // not usable here because the provider pins it to `dark` while on `/`.
  const { theme } = useTheme()
  useEffect(() => {
    const element = document.documentElement
    element.dataset.mobiusPage = 'true'
    element.classList.remove('light')
    element.classList.add('dark')
    element.style.colorScheme = 'dark'
    return () => {
      delete element.dataset.mobiusPage
      delete element.dataset.autoplay
      const systemDark = window.matchMedia(
        '(prefers-color-scheme: dark)'
      ).matches
      let resolved = theme
      if (theme === 'system') {
        resolved = systemDark ? 'dark' : 'light'
      }
      element.classList.remove('light', 'dark')
      element.classList.add(resolved)
      element.style.colorScheme = resolved
    }
  }, [theme])

  // Resolve deep links before the canvas draws its first frame.
  useLayoutEffect(() => {
    const page = pageRef.current
    if (!page) return
    const shots = [...page.querySelectorAll<HTMLElement>('.mobius-section')]
    const headings = shots.map((shot) =>
      shot.querySelector<HTMLElement>('h1, h2')
    )
    let centers: number[] = []
    let heights: number[] = []
    let viewport = 0
    let frame = 0
    let lastDecode = 0
    const decodes = new Map<number, number>()
    const decodeStep = (now: number) => {
      if (now - lastDecode >= 55) {
        lastDecode = now
        for (const [index, started] of decodes) {
          const heading = headings[index]
          const progress = (now - started) / DECODE_MS
          if (heading) decodeHeading(heading, progress)
          if (progress >= 0.8) decodes.delete(index)
        }
      }
      frame = decodes.size ? requestAnimationFrame(decodeStep) : 0
    }
    const update = () => {
      const y = window.scrollY
      stage.current = stageAt(y + viewport / 2, centers)
      setCueGone(y > viewport * 0.15)
      if (!pinned) return
      shots.forEach((section, index) => {
        const height = heights[index]
        const { reveal, offset } = sectionReveal(
          centers[index] - height / 2 - y,
          height,
          viewport
        )
        const visible = reveal > 0.01
        if (!visible && section.dataset.visible === 'false') return
        section.style.setProperty('--reveal', reveal.toFixed(3))
        section.style.setProperty('--offset', offset.toFixed(3))
        section.dataset.visible = String(visible)
        section.dataset.active = String(reveal > 0.5)
        if (index === shots.length - 1) {
          page.style.setProperty('--closing', reveal.toFixed(3))
          page.dataset.closing = String(reveal > 0.5)
        }
        // Keep the opening title readable from first paint. Decode subsequent
        // headings as the camera approaches, never after it has come to rest.
        if (index && reveal > 0.15 && !decoded.current[index]) {
          decoded.current[index] = true
          if (!pausedRef.current && reveal < 0.95) {
            decodes.set(index, performance.now())
            if (!frame) frame = requestAnimationFrame(decodeStep)
          }
        }
        if (!visible) decoded.current[index] = false
      })
    }
    // Read the document geometry together, only when layout changes.
    const measure = () => {
      viewport = window.innerHeight
      const max = document.documentElement.scrollHeight - viewport
      heights = shots.map((section) => section.offsetHeight)
      centers = shots.map(
        (section, index) => section.offsetTop + heights[index] / 2
      )
      stops.current = centers.map((center, index) => ({
        top:
          index === shots.length - 1 ? max : Math.max(0, center - viewport / 2),
        hold: AUTOPLAY_HOLD[index],
        move: AUTOPLAY_MOVE[index] ?? 0,
      }))
      shots.forEach((section, index) => {
        // Native links, repeated clicks and browser history all use the same alignment.
        section.style.scrollMarginTop = pinned
          ? `${(viewport - heights[index]) / 2}px`
          : ''
      })
      update()
    }
    const onFocus = (event: FocusEvent) => {
      if (!pinned || !(event.target instanceof Element)) return
      const target = event.target
      const index = shots.findIndex((section) => section.contains(target))
      // Native anchor navigation focuses the section while scrolling to it.
      // Only correct focus for controls reached directly with the keyboard.
      if (
        index >= 0 &&
        target !== shots[index] &&
        shots[index].dataset.active !== 'true'
      ) {
        window.scrollTo({ top: stops.current[index].top, behavior: 'instant' })
      } else if (target.closest('.mobius-footer')) {
        window.scrollTo({
          top: stops.current[shots.length - 1].top,
          behavior: 'instant',
        })
      }
    }
    measure()
    const target = shots.find(
      (shot) => shot.id && shot.id === window.location.hash.slice(1)
    )
    target?.scrollIntoView({ behavior: 'instant' })
    if (target) update()
    const observer = new ResizeObserver(measure)
    shots.forEach((shot) => observer.observe(shot))
    document.addEventListener('focusin', onFocus)
    window.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      document.removeEventListener('focusin', onFocus)
      window.removeEventListener('scroll', update)
      window.removeEventListener('resize', measure)
      cancelAnimationFrame(frame)
      for (const index of decodes.keys()) {
        const heading = headings[index]
        if (heading) decodeHeading(heading, 1)
      }
    }
  }, [pinned])

  // Autoplay: the page plays itself from the hero to the ocean on load. Any wheel,
  // touch, key or pointer input hands control back to the visitor for good.
  pausedRef.current = paused
  useEffect(() => {
    if (!pinned || window.location.hash || window.scrollY > 0) return
    // `?autoplay=0` keeps the page still, for screenshots and design review.
    if (new URLSearchParams(window.location.search).get('autoplay') === '0') {
      return
    }
    let frame = 0
    let elapsed = 0
    let last = 0
    let stopped = false
    const stop = () => {
      stopped = true
      cancelAnimationFrame(frame)
      document.documentElement.dataset.autoplay = 'off'
    }
    const step = (now: number) => {
      if (stopped) return
      const delta = last ? Math.min(0.1, (now - last) / 1000) : 0
      last = now
      if (!pausedRef.current && document.visibilityState === 'visible') {
        elapsed += delta
      }
      const { top, done } = autoplayAt(elapsed, stops.current)
      if (Math.abs(window.scrollY - top) > 0.5) {
        window.scrollTo({ top, behavior: 'instant' })
      }
      if (done) {
        stop()
        return
      }
      frame = requestAnimationFrame(step)
    }
    const SCROLL_KEYS = new Set([
      'ArrowDown',
      'ArrowUp',
      'PageDown',
      'PageUp',
      'Tab',
      'Home',
      'End',
      ' ',
    ])
    const onKey = (event: KeyboardEvent) => {
      if (SCROLL_KEYS.has(event.key)) stop()
    }
    const onPointer = (event: PointerEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest('.mobius-motion-controls')
      ) {
        return
      }
      stop()
    }
    const events = ['wheel', 'touchmove', 'hashchange'] as const
    window.addEventListener('pointerdown', onPointer)
    for (const name of events) {
      window.addEventListener(name, stop, { passive: true, once: true })
    }
    window.addEventListener('keydown', onKey)
    document.documentElement.dataset.autoplay = 'on'
    window.scrollTo({ top: 0, behavior: 'instant' })
    frame = requestAnimationFrame(step)
    return () => {
      stop()
      for (const name of events) window.removeEventListener(name, stop)
      window.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('keydown', onKey)
      delete document.documentElement.dataset.autoplay
    }
  }, [pinned])

  return (
    <div
      ref={pageRef}
      className='mobius-page mobius-scroll'
      data-pinned={pinned}
      data-paused={paused}
      id='top'
      lang={toIntlLocale(i18n.resolvedLanguage || i18n.language)}
    >
      <a href='#main' className='mobius-skip'>
        {t('Skip to content')}
      </a>
      <header className='mobius-header'>
        <a href='#top' className='mobius-brand' aria-label={t('Go to home')}>
          <img src='/zh-logo.png' alt='' aria-hidden='true' />
          <span>
            {siteName}
            <small>AI GATEWAY</small>
          </span>
        </a>
        <nav aria-label={t('Main navigation')}>
          <a href='#top'>{t('Homepage')}</a>
          <Link to='/pricing'>{t('Models')}</Link>
          {!user && <Link to='/dashboard'>{t('Console')}</Link>}
          <a href='#relaydesk'>
            RelayDesk <span className='mobius-nav-dot' />
          </a>
        </nav>
        <div className='mobius-header-actions'>
          <LanguageSwitcher />
          <Link
            className='mobius-account'
            to={user ? '/dashboard' : '/sign-in'}
          >
            {user ? t('Console') : t('Sign In')}
          </Link>
          <Button
            className='mobius-button mobius-header-cta'
            role='link'
            render={<a href='#relaydesk' />}
            aria-label={t('Download RelayDesk')}
          >
            <Download aria-hidden='true' />
            <span className='mobius-download-full'>
              {t('Download RelayDesk')}
            </span>
            <span className='mobius-download-short'>{t('Download')}</span>
          </Button>
        </div>
      </header>

      <DataSculpture
        onSupportChange={setSupported}
        paused={paused}
        onPauseChange={() => setPaused((value) => !value)}
        readStage={readStage}
      />

      <main id='main' tabIndex={-1} className='mobius-flow'>
        <section
          className='mobius-section section-hero'
          aria-labelledby='mobius-title'
        >
          <div className='mobius-shot'>
            <div className='mobius-copy'>
              <p className='mobius-eyebrow'>
                <span />
                {t('AI API relay')}
              </p>
              <h1 id='mobius-title'>
                {t('Intelligence,')}
                <em>{t('in continuous flow.')}</em>
              </h1>
              <p className='section-description'>
                {t(
                  'Connect your apps to multiple AI models with a single API key. Manage keys and track usage in the console.'
                )}
              </p>
              <div className='mobius-actions'>
                <Button
                  className='mobius-button'
                  role='link'
                  render={<Link to={user ? '/dashboard' : '/sign-up'} />}
                >
                  {t('Get Started')}
                  <ArrowUpRight aria-hidden='true' />
                </Button>
                <Button
                  variant='ghost'
                  className='mobius-button mobius-button-ghost'
                  role='link'
                  render={<a href='#relaydesk' />}
                >
                  {t('Download RelayDesk')}
                  <Download aria-hidden='true' />
                </Button>
              </div>
            </div>
            <a
              href='#models'
              className='mobius-scroll-cue'
              data-hidden={cueGone}
            >
              <ArrowDown aria-hidden='true' />
              <span
                className='mobius-scroll-cue-text'
                aria-label={t('Scroll down')}
              >
                {cueChars.map((item) => (
                  <span
                    key={item.id}
                    aria-hidden='true'
                    style={{ '--i': item.order } as React.CSSProperties}
                  >
                    {item.char}
                  </span>
                ))}
              </span>
            </a>
          </div>
        </section>

        <section
          id='models'
          className='mobius-section section-models'
          aria-labelledby='model-title'
        >
          <div className='mobius-shot'>
            <div className='mobius-copy'>
              <p className='mobius-eyebrow'>01 / {t('AI model access')}</p>
              <h2 id='model-title'>
                {t('Many models.')}
                <em>{t('One connection.')}</em>
              </h2>
              <p className='section-description'>
                {t(
                  'Explore available models and prices, create API keys, and review usage in one place.'
                )}
              </p>
              <Button
                className='mobius-button'
                role='link'
                render={<Link to='/pricing' />}
              >
                {t('Models & Pricing')}
                <ArrowUpRight aria-hidden='true' />
              </Button>
              <div
                className='section-providers'
                aria-label={t('AI model access')}
              >
                <strong>OpenAI</strong>
                <strong className='mobius-claude'>Claude</strong>
                <strong>Gemini ✦</strong>
                <strong>deepseek</strong>
                <strong>Qwen</strong>
              </div>
              <p className='section-note'>
                {t('Model availability depends on site configuration.')}
              </p>
            </div>
          </div>
        </section>

        <section
          id='relaydesk'
          tabIndex={-1}
          className='mobius-section section-desktop'
          aria-labelledby='desktop-title'
        >
          <div className='mobius-shot'>
            <div className='mobius-copy'>
              <p className='mobius-eyebrow'>
                02 / {t('From the cloud to your desktop')}
              </p>
              <h2 id='desktop-title'>
                {t('The flow continues.')}
                <em>RelayDesk.</em>
              </h2>
              <p className='section-description'>
                {t(
                  'Choose a model in the desktop app and set up Claude Code, Codex, or Gemini CLI in one click.'
                )}
              </p>
              <RelayDeskDownloads />
            </div>
          </div>
        </section>

        <section
          id='tools'
          className='mobius-section section-tools'
          aria-labelledby='tools-title'
        >
          <div className='mobius-shot'>
            <div className='mobius-copy'>
              <p className='mobius-eyebrow'>
                03 / CLAUDE CODE · CODEX · GEMINI CLI
              </p>
              <h2 id='tools-title'>{t('Your tools, in sync.')}</h2>
            </div>
            <div className='section-tools-grid'>
              <div className='mobius-tool-strip' aria-label='RelayDesk'>
                <span>Claude Code</span>
                <span>Codex</span>
                <span>Gemini CLI</span>
              </div>
              <div className='section-features'>
                <div className='section-feature'>
                  <span>01</span>
                  <h3>{t('One-click setup')}</h3>
                  <p>
                    {t(
                      'Apply the endpoint, API key, and model without editing config files.'
                    )}
                  </p>
                </div>
                <div className='section-feature'>
                  <span>02</span>
                  <h3>{t('Usage overview')}</h3>
                  <p>
                    {t(
                      'Check your balance, total spend, and usage over the last 7 days.'
                    )}
                  </p>
                </div>
                <div className='section-feature'>
                  <span>03</span>
                  <h3>{t('Diagnostics export')}</h3>
                  <p>
                    {t(
                      'Check your environment and export redacted logs for support.'
                    )}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section
          className='mobius-section section-closing'
          aria-labelledby='closing-title'
        >
          <div className='mobius-shot'>
            <div className='mobius-copy'>
              <p className='mobius-eyebrow'>
                {t('Less configuration. More creation.')}
              </p>
              <h2 id='closing-title'>
                {t('Where will your next')}
                <em>{t('connection take you?')}</em>
              </h2>
              <Button
                className='mobius-button'
                role='link'
                render={<Link to={user ? '/dashboard' : '/sign-up'} />}
              >
                {t('Get Started')}
                <ArrowUpRight aria-hidden='true' />
              </Button>
            </div>
          </div>
        </section>
      </main>

      <footer className='mobius-footer'>
        <span>{siteName} / AI GATEWAY</span>
        <nav aria-label={t('Footer')}>
          <Link to='/pricing'>{t('Models & Pricing')}</Link>
          <a href='#relaydesk'>RelayDesk</a>
          <Link to='/dashboard'>{t('Console')}</Link>
        </nav>
        <span>
          {/* Attribution and link required by NOTICE (AGPLv3 §7(b)); wording must stay verbatim. */}
          <a
            href='https://github.com/QuantumNous/new-api'
            target='_blank'
            rel='noopener noreferrer'
          >
            Frontend design and development by New API contributors.
          </a>
        </span>
      </footer>
    </div>
  )
}
