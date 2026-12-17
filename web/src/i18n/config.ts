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
import i18n, { type BackendModule } from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { initReactI18next } from 'react-i18next'

import { convertDetectedLanguage } from './languages'

const localeBackend: BackendModule = {
  type: 'backend',
  init() {},
  async read(language, _namespace, done) {
    const english = () => import('./locales/en.json')
    // The catalogs are synchronized. Fetch English only on demand, including
    // when a localized chunk is unavailable during a deployment.
    let locale
    try {
      if (language === 'zhCN') {
        locale = await import('./locales/zh.json').catch(english)
      } else if (language === 'zhTW') {
        locale = await import('./locales/zh-TW.json').catch(english)
      } else {
        locale = await english()
      }
    } catch (error) {
      done(error instanceof Error ? error : String(error), false)
      return
    }
    done(null, locale.default.translation)
  },
}

export const i18nReady = i18n
  .use(localeBackend)
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    initAsync: false,
    fallbackLng: { zhCN: [], zhTW: [], default: ['en'] },
    supportedLngs: ['en', 'zhCN', 'zhTW'],
    load: 'currentOnly',
    nsSeparator: false, // Allow literal colons in keys (e.g., URLs, labels)
    debug: import.meta.env.DEV,
    interpolation: {
      escapeValue: false, // not needed for react as it escapes by default
    },
    detection: {
      order: ['localStorage', 'navigator'],
      caches: ['localStorage'],
      // Browsers report `zh-CN`/`zh-TW`/`zh`; map them onto our `zhCN`/`zhTW`
      // codes (non-Chinese codes pass through for normal supportedLngs matching).
      convertDetectedLanguage,
    },
  })

export default i18n
