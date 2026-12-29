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
import { zodResolver } from '@hookform/resolvers/zod'
import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import * as z from 'zod'

import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

import {
  SettingsForm,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useResetForm } from '../hooks/use-reset-form'
import { useUpdateOption } from '../hooks/use-update-option'

const BUILTIN_TYPE_KEYS = ['normal_fast', 'normal', 'vat'] as const
const BUILTIN_TYPE_LABELS: Record<string, string> = {
  normal_fast: 'Standard (same-day)',
  normal: 'Standard (1–3 business days)',
  vat: 'VAT special',
}
const BUILTIN_RATE_KEYS: Record<string, string> = {
  normal_fast: 'InvoiceFeeRateFastBps',
  normal: 'InvoiceFeeRateNormalBps',
  vat: 'InvoiceFeeRateVatBps',
}

interface TypeRow {
  id: string
  key: string
  builtin: boolean
  enabled: boolean
  label: string
  ratePct: string
}

let typeRowSeq = 0
const nextRowId = () => `inv-type-${++typeRowSeq}`

const invoiceSchema = z.object({
  InvoiceEnabled: z.boolean(),
  InvoiceMinCNY: z.string().trim().min(1),
  InvoiceMaxCNY: z.string().trim().min(1),
  InvoiceCategories: z.string(),
  InvoiceItems: z.string(),
})

type InvoiceFormValues = z.infer<typeof invoiceSchema>

type InvoiceSettingsSectionProps = {
  defaultValues: InvoiceFormValues & {
    InvoiceFeeRateFastBps: number
    InvoiceFeeRateNormalBps: number
    InvoiceFeeRateVatBps: number
    InvoiceTypes: string
  }
}

const pctToBps = (pct: string): number | null => {
  const n = Number(pct)
  if (!Number.isFinite(n) || n < 0 || n > 100) return null
  return Math.round(n * 100)
}

const bpsToPct = (bps: number): string => {
  const pct = bps / 100
  return Number.isInteger(pct) ? String(pct) : String(pct)
}

// 解析 InvoiceTypes 文本为编辑器行；文本为空时用内建三档与旧 bps 费率字段兜底。
// 内建类型的标签仍是未改过的英文默认值时按界面语言本地化——管理员保存后
// 中文标签写回配置，存量英文默认值随之迁移。
function parseTypeRows(
  props: InvoiceSettingsSectionProps,
  t: (key: string) => string
): TypeRow[] {
  const localizeBuiltin = (key: string, label: string) =>
    label === BUILTIN_TYPE_LABELS[key] ? t(label) : label
  const defaults: Record<string, number> = {
    normal_fast: props.defaultValues.InvoiceFeeRateFastBps,
    normal: props.defaultValues.InvoiceFeeRateNormalBps,
    vat: props.defaultValues.InvoiceFeeRateVatBps,
  }
  const rows: TypeRow[] = []
  const seen = new Set<string>()
  for (const raw of props.defaultValues.InvoiceTypes.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const parts = line.split('|')
    if (parts.length !== 3) continue
    const [key, label, rateRaw] = parts.map((p) => p.trim())
    const rate = Number(rateRaw)
    if (!key || !label || !Number.isInteger(rate) || rate < 0) continue
    seen.add(key)
    const builtin = (BUILTIN_TYPE_KEYS as readonly string[]).includes(key)
    rows.push({
      id: nextRowId(),
      key,
      builtin,
      enabled: true,
      label: builtin ? localizeBuiltin(key, label) : label,
      ratePct: bpsToPct(rate),
    })
  }
  if (rows.length > 0) {
    for (const key of BUILTIN_TYPE_KEYS) {
      if (!seen.has(key)) {
        rows.push({
          id: nextRowId(),
          key,
          builtin: true,
          enabled: false,
          label: t(BUILTIN_TYPE_LABELS[key]),
          ratePct: bpsToPct(defaults[key]),
        })
      }
    }
    return rows
  }
  return BUILTIN_TYPE_KEYS.map((key) => ({
    id: nextRowId(),
    key,
    builtin: true,
    enabled: true,
    label: t(BUILTIN_TYPE_LABELS[key]),
    ratePct: bpsToPct(defaults[key]),
  }))
}

export function InvoiceSettingsSection(props: InvoiceSettingsSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const [types, setTypes] = useState<TypeRow[]>(() => parseTypeRows(props, t))
  const [typeError, setTypeError] = useState('')

  const form = useForm({
    resolver: zodResolver(invoiceSchema),
    defaultValues: props.defaultValues,
  })
  useResetForm(form, props.defaultValues)

  const setRow = (idx: number, patch: Partial<TypeRow>) =>
    setTypes((prev) =>
      prev.map((r, i) => (i === idx ? { ...r, ...patch } : r))
    )

  const serializeTypes = (): { text: string; rates: Record<string, number> } | null => {
    const enabled = types.filter((r) => r.enabled)
    if (enabled.length === 0) return null
    const keys = new Set<string>()
    const lines: string[] = []
    const rates: Record<string, number> = {}
    for (const row of enabled) {
      const key = row.key.trim()
      const label = row.label.trim()
      const bps = pctToBps(row.ratePct.trim())
      if (
        !key ||
        key.length > 16 ||
        keys.has(key) ||
        !label ||
        label.length > 64 ||
        bps == null
      ) {
        return null
      }
      keys.add(key)
      lines.push(`${key}|${label}|${bps}`)
      if (BUILTIN_RATE_KEYS[key]) rates[BUILTIN_RATE_KEYS[key]] = bps
    }
    return { text: lines.join('\n'), rates }
  }

  const onSubmit = async (data: InvoiceFormValues) => {
    const serialized = serializeTypes()
    if (!serialized) {
      setTypeError(
        t(
          'Keep at least one invoice type enabled; each type needs a unique key, a label and a fee rate between 0 and 100%.'
        )
      )
      return
    }
    setTypeError('')
    const pending: { key: string; value: unknown }[] = []
    for (const [key, value] of Object.entries(data)) {
      if (value !== props.defaultValues[key as keyof InvoiceFormValues]) {
        pending.push({ key, value })
      }
    }
    if (serialized.text !== props.defaultValues.InvoiceTypes) {
      pending.push({ key: 'InvoiceTypes', value: serialized.text })
    }
    for (const [optionKey, bps] of Object.entries(serialized.rates)) {
      const current = props.defaultValues[
        optionKey as keyof typeof props.defaultValues
      ] as number
      if (bps !== current) pending.push({ key: optionKey, value: bps })
    }
    for (const item of pending) {
      await updateOption.mutateAsync({ key: item.key, value: item.value as string | number | boolean })
    }
  }

  return (
    <SettingsSection title={t('Invoicing')}>
      <Form {...form}>
        <SettingsForm onSubmit={form.handleSubmit(onSubmit)}>
          <SettingsPageFormActions
            onSave={form.handleSubmit(onSubmit)}
            isSaving={updateOption.isPending}
          />
          <FormField
            control={form.control}
            name='InvoiceEnabled'
            render={({ field }) => (
              <SettingsSwitchItem>
                <SettingsSwitchContent>
                  <FormLabel>{t('Enable invoice requests')}</FormLabel>
                  <FormDescription>
                    {t(
                      'Let users request invoices; the service fee is deducted from their balance.'
                    )}
                  </FormDescription>
                </SettingsSwitchContent>
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                  />
                </FormControl>
              </SettingsSwitchItem>
            )}
          />
          <div className='grid grid-cols-1 gap-4 md:grid-cols-2'>
            <FormField
              control={form.control}
              name='InvoiceMinCNY'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Minimum invoice amount (CNY)')}</FormLabel>
                  <FormControl>
                    <Input {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='InvoiceMaxCNY'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Maximum invoice amount (CNY)')}</FormLabel>
                  <FormControl>
                    <Input {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
          <div className='space-y-2'>
            <FormLabel>{t('Invoice types')}</FormLabel>
            <FormDescription>
              {t(
                'Toggle a type on or off and set its fee as a percentage of the invoice amount.'
              )}
            </FormDescription>
            <div className='space-y-2'>
              {types.map((row, idx) => (
                <div
                  key={row.id}
                  className='flex flex-wrap items-center gap-2 rounded-md border px-3 py-2'
                >
                  <Switch
                    checked={row.enabled}
                    onCheckedChange={(v) => setRow(idx, { enabled: v })}
                    aria-label={t('Enable this invoice type')}
                  />
                  {row.builtin ? (
                    <span className='text-muted-foreground w-24 text-xs'>
                      {row.key}
                    </span>
                  ) : (
                    <Input
                      className='w-28'
                      placeholder={t('type key')}
                      value={row.key}
                      onChange={(e) => setRow(idx, { key: e.target.value })}
                    />
                  )}
                  <Input
                    className='min-w-40 flex-1'
                    placeholder={t('Type label')}
                    value={row.label}
                    onChange={(e) => setRow(idx, { label: e.target.value })}
                  />
                  <div className='flex items-center gap-1'>
                    <Input
                      className='w-20'
                      type='number'
                      min={0}
                      max={100}
                      step='0.01'
                      value={row.ratePct}
                      onChange={(e) =>
                        setRow(idx, { ratePct: e.target.value })
                      }
                    />
                    <span className='text-muted-foreground text-sm'>%</span>
                  </div>
                  {!row.builtin ? (
                    <Button
                      type='button'
                      size='sm'
                      variant='ghost'
                      onClick={() =>
                        setTypes((prev) => prev.filter((_, i) => i !== idx))
                      }
                      aria-label={t('Remove this invoice type')}
                    >
                      <Trash2 aria-hidden='true' className='size-4' />
                    </Button>
                  ) : null}
                </div>
              ))}
            </div>
            <Button
              type='button'
              size='sm'
              variant='outline'
              onClick={() =>
                setTypes((prev) => [
                  ...prev,
                  {
                    id: nextRowId(),
                    key: '',
                    builtin: false,
                    enabled: true,
                    label: '',
                    ratePct: '0',
                  },
                ])
              }
            >
              <Plus aria-hidden='true' className='size-4' />
              {t('Add invoice type')}
            </Button>
            {typeError ? (
              <p className='text-destructive text-sm'>{typeError}</p>
            ) : null}
          </div>
          <FormField
            control={form.control}
            name='InvoiceCategories'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Invoice categories')}</FormLabel>
                <FormControl>
                  <Textarea {...field} rows={3} />
                </FormControl>
                <FormDescription>
                  {t(
                    'One category per line; shown in the category dropdown of the invoice form.'
                  )}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name='InvoiceItems'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Invoice items')}</FormLabel>
                <FormControl>
                  <Textarea {...field} rows={3} />
                </FormControl>
                <FormDescription>
                  {t(
                    'One item per line; shown in the invoice item dropdown of the invoice form.'
                  )}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
