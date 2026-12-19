"use client"

import { CalendarIcon } from "lucide-react"
import { useState } from "react"
import type { Locale } from "react-day-picker"
import { enUS, th } from "react-day-picker/locale"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useI18n, type Lang } from "@/lib/i18n"

const DAY_MS = 86_400_000

/** The local day of a moment, as YYYY-MM-DD: how the server names its day buckets. */
export function dayOf(t: number): string {
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

/** The days a period can be split at, newest first: every day but the first, at noon. */
export function useSplittable(days: number) {
  // Lazy initial state: the list of days is fixed when it is first needed, and reading the clock during render is not pure.
  const [today] = useState(() => new Date().setHours(12, 0, 0, 0))
  return Array.from({ length: days - 1 }, (_, i) => today - i * DAY_MS)
}

/** The calendar's month and weekday names in the page's language. */
export function calendarLocale(lang: Lang): Locale {
  return lang === "th" ? th : enUS
}

const noonOf = (day: string) => new Date(`${day}T12:00:00`)

/**
 * Picks the day to compare the period before and after. The first day of the period would leave nothing
 * before it, and days to come have no figures, so only the days between can be picked. A day OpenCode's
 * settings changed on is the day most worth splitting at, so it says so, in its name too.
 */
export function ComparePicker({ value, onChange, days, changed }: Readonly<{ value: string | null; onChange: (day: string | null) => void; days: number; changed: string[] }>) {
  const { t, lang } = useI18n()
  const [open, setOpen] = useState(false)
  const splittable = useSplittable(days)
  const allowed = new Set(splittable.map(dayOf))
  const marked = new Set(changed)
  const short = new Intl.DateTimeFormat(lang, { weekday: "short", day: "numeric", month: "short" })
  const long = new Intl.DateTimeFormat(lang, { weekday: "long", day: "numeric", month: "long", year: "numeric" })
  const selected = value ? noonOf(value) : undefined
  const newest = splittable.length ? new Date(splittable[0]!) : undefined
  const oldest = splittable.length ? new Date(splittable.at(-1)!) : undefined
  const pick = (day: string | null) => {
    onChange(day)
    setOpen(false)
  }

  let text = t("compare.off")
  if (value) {
    const from = t("compare.from", { day: short.format(noonOf(value)) })
    text = marked.has(value) ? t("config.mark", { day: from }) : from
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="outline" size="sm" className="min-w-40 justify-start font-normal" aria-label={t("compare.label")} />}>
        <CalendarIcon aria-hidden className="text-muted-foreground" />
        {text}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto gap-0 p-0">
        <Calendar
          mode="single"
          locale={calendarLocale(lang)}
          selected={selected}
          defaultMonth={selected ?? newest}
          startMonth={oldest}
          endMonth={newest}
          disabled={d => !allowed.has(dayOf(d.getTime()))}
          modifiers={{ changed: d => marked.has(dayOf(d.getTime())) }}
          modifiersClassNames={{ changed: "relative after:pointer-events-none after:absolute after:bottom-0.5 after:left-1/2 after:size-1 after:-translate-x-1/2 after:rounded-full after:bg-waiting" }}
          labels={{
            labelDayButton: (date, modifiers) => {
              const name = long.format(date)
              return modifiers.changed ? t("config.mark", { day: name }) : name
            },
          }}
          onSelect={d => d && pick(dayOf(d.getTime()))}
        />
        <div className="border-t p-2">
          <Button variant="ghost" size="sm" className="w-full" onClick={() => pick(null)}>
            {t("compare.off")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
