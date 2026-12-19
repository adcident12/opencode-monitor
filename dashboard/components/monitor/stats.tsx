"use client"

import { useState } from "react"
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { DownloadIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { dailyCsv, download } from "@/lib/csv"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { compact, duration, money, quick, rough } from "@/lib/format"
import { useI18n } from "@/lib/i18n"
import { useConfigChanges, useCosts, useStats } from "@/lib/live"
import type { BudgetStanding, ConfigChange, CostReport, DayStats, McpStat, PeriodSummary, Stats as StatsData, Takeaway } from "@/lib/types"
import { cn } from "@/lib/utils"
import { Code } from "./details"
import { Hint, TIP } from "./hint"
import { Chapter, GRID, H3, SUB, TAB, ROW_HEAD } from "./section"
import { Agents, Files, Permissions, Plans, TimeSplit, Turns } from "./work"
import { ReplayLink } from "./replay-link"
import { SessionFilter } from "./session-filter"

const RANGES = [7, 14, 30] as const
// A ranked row: the figure, what it was, and when and where, each in its own column so nothing wraps under another.
// On a phone the third column has no room, so when and where go under the label instead.
const ROW = "grid grid-cols-[3.75rem_minmax(0,1fr)] items-baseline gap-x-3 gap-y-0.5 sm:grid-cols-[3.75rem_minmax(0,1fr)_auto]"

const hours = (ms: number) => Math.round((ms / 3_600_000) * 10) / 10

/** @param session  the one session to count, kept in the URL so a card can link straight here */
export function Stats({ session, onSession }: Readonly<{ session: string | null; onSession: (id: string | null) => void }>) {
  const { t } = useI18n()
  const [days, setDays] = useState<number>(14)
  // A day inside the period: what was changed that day is judged by the days on either side.
  const [split, setSplit] = useState<string | null>(null)
  const { stats, failed } = useStats(days, session, split, true)
  const changes = useConfigChanges(days, true)
  // The list comes with the figures; keep the last one so the filter does not empty while loading.
  const [choices, setChoices] = useState<StatsData["sessions"]>([])
  if (stats && stats.sessions !== choices) setChoices(stats.sessions)

  return (
    <div className={TAB}>
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
        <Select value={String(days)} onValueChange={value => setDays(Number(value))} items={RANGES.map(d => ({ value: String(d), label: t("stats.range", { n: d }) }))}>
          <SelectTrigger size="sm" aria-label={t("stats.rangeLabel")} className="min-w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {RANGES.map(d => (
              <SelectItem key={d} value={String(d)}>
                {t("stats.range", { n: d })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <SessionFilter value={session} onChange={onSession} sessions={choices} current={stats?.session} />
          {session && <ReplayLink id={session} />}
          <SplitPicker value={split} onChange={setSplit} days={days} changed={changes.map(c => dayOf(c.t))} />
          <Button
            variant="outline"
            size="sm"
            className="sm:ml-auto"
            disabled={!stats}
            onClick={() => stats && download(`opencode-days-${stats.daily[0]?.date ?? ""}-${stats.daily.at(-1)?.date ?? ""}${stats.session ? `-${stats.session.id}` : ""}.csv`, dailyCsv(stats.daily))}
          >
            <DownloadIcon aria-hidden />
            {t("csv.days")}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{t(session ? "stats.sourceSession" : "stats.source")}</p>
      </div>

      {failed && !stats && <p className="text-sm text-error">{t("stats.failed")}</p>}
      {!stats && !failed && <Loading />}
      <ConfigChanges changes={changes} days={days} split={split} onCompare={setSplit} />
      {stats?.compare && <Compare compare={stats.compare} />}
      {stats && split && !stats.compare && <p className="text-sm text-muted-foreground">{t("compare.none")}</p>}
      {stats && <Figures stats={stats} />}
    </div>
  )
}

const NO_SPLIT = "none"

/** Local calendar day, as the server names its day buckets. */
const dayOf = (t: number) => {
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

/** The days a period can be split at, newest first: every day but the first, at noon. */
function useSplittable(days: number) {
  // Lazy initial state: the list of days is fixed when it is first needed, and reading the clock during render is not pure.
  const [today] = useState(() => new Date().setHours(12, 0, 0, 0))
  return Array.from({ length: days - 1 }, (_, i) => today - i * 86_400_000)
}

const SHOWN_CHANGES = 3
const SHOWN_SETTINGS = 4

/**
 * Saves of OpenCode's config that changed a setting, each with a way to see the days before
 * it beside the days after. Left out when there were none.
 */
function ConfigChanges({ changes, days, split, onCompare }: Readonly<{ changes: ConfigChange[]; days: number; split: string | null; onCompare: (day: string) => void }>) {
  const { t, lang } = useI18n()
  const splittable = new Set(useSplittable(days).map(dayOf))
  if (!changes.length) return null
  const when = new Intl.DateTimeFormat(lang, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })
  const told = (s: ConfigChange["changes"][number]) => {
    if (s.hidden) return t("config.hidden")
    if (s.kind === "added") return `${String(s.to)} (${t("config.added")})`
    if (s.kind === "removed") return t("config.removed")
    return `${String(s.from)} → ${String(s.to)}`
  }
  const action = (day: string) => {
    if (split === day) return <span className="text-sm whitespace-nowrap text-muted-foreground">{t("config.comparing")}</span>
    if (!splittable.has(day)) return <span className="text-xs text-muted-foreground sm:max-w-40 sm:text-right">{t("config.tooEarly")}</span>
    return (
      <Button variant="outline" size="sm" className="self-start" onClick={() => onCompare(day)}>
        {t("config.compare")}
      </Button>
    )
  }
  const shown = changes.slice(0, SHOWN_CHANGES)

  return (
    <section aria-labelledby="config-changes-title" className="space-y-3 rounded-xl border bg-card px-4 py-4 sm:px-5">
      <div>
        <h3 id="config-changes-title" className={H3}>
          {t("config.title")}
        </h3>
        <p className="mt-0.5 text-xs text-muted-foreground">{t("config.note")}</p>
      </div>
      <ul className="divide-y border-t">
        {shown.map(c => {
          const day = dayOf(c.t)
          return (
            <li key={`${c.t}-${c.file}`} className="flex flex-col gap-x-4 gap-y-2 py-2.5 sm:flex-row sm:items-start">
              <div className="min-w-0 flex-1 space-y-1">
                <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                  <span className="tabular-nums">{when.format(c.t)}</span>
                  <span className="font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">{c.file}</span>
                  {!c.global && <Tag>{t("config.project")}</Tag>}
                </p>
                <ul className="space-y-0.5">
                  {c.changes.slice(0, SHOWN_SETTINGS).map(s => (
                    <li key={s.path} className="flex flex-wrap items-baseline gap-x-2 text-sm">
                      <span className="font-mono text-code [overflow-wrap:anywhere]">{s.path}</span>
                      <span className="tabular-nums text-muted-foreground">{told(s)}</span>
                    </li>
                  ))}
                  {c.changes.length - SHOWN_SETTINGS + c.more > 0 && <li className="text-xs text-muted-foreground">{t("config.more", { n: Math.max(0, c.changes.length - SHOWN_SETTINGS) + c.more })}</li>}
                </ul>
              </div>
              {action(day)}
            </li>
          )
        })}
      </ul>
      {changes.length > SHOWN_CHANGES && <p className="text-xs text-muted-foreground">{t("config.older", { n: changes.length - SHOWN_CHANGES })}</p>}
    </section>
  )
}

/** Picks the day a setting was changed. The first day of the period would leave nothing before it. */
function SplitPicker({ value, onChange, days, changed }: Readonly<{ value: string | null; onChange: (day: string | null) => void; days: number; changed: string[] }>) {
  const { t, lang } = useI18n()
  const label = new Intl.DateTimeFormat(lang, { weekday: "short", day: "numeric", month: "short" })
  const splittable = useSplittable(days)
  // A day OpenCode's settings changed on is the day most worth splitting at, so it says so.
  const choices = splittable.map(at => {
    const from = t("compare.from", { day: label.format(at) })
    return { value: dayOf(at), label: changed.includes(dayOf(at)) ? t("config.mark", { day: from }) : from }
  })
  const items = [{ value: NO_SPLIT, label: t("compare.off") }, ...choices]

  return (
    <Select value={value ?? NO_SPLIT} onValueChange={next => onChange(!next || next === NO_SPLIT ? null : String(next))} items={items}>
      <SelectTrigger size="sm" aria-label={t("compare.label")} className="min-w-40">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map(item => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

type Metric = { key: keyof PeriodSummary; better: "lower" | "higher" | null; show: (n: number) => string }

/**
 * The days before a chosen day beside the days from it on. Rates and typical values only,
 * and each change is said in words as well as coloured, because "up" is good for some rows
 * and bad for others.
 */
function Compare({ compare }: Readonly<{ compare: NonNullable<StatsData["compare"]> }>) {
  const { t, lang } = useI18n()
  const { before, after } = compare
  const day = new Intl.DateTimeFormat(lang, { day: "numeric", month: "long" }).format(new Date(`${compare.split}T12:00:00`))
  const pct = (n: number) => `${n}%`
  const metrics: Metric[] = [
    { key: "startTokens", better: "lower", show: compact },
    { key: "compactionsPerSession", better: "lower", show: String },
    { key: "rereadsPerSession", better: "lower", show: String },
    { key: "toolErrorPct", better: "lower", show: pct },
    { key: "mcpNoAnswerPct", better: "lower", show: pct },
    { key: "cachedPct", better: "higher", show: pct },
    { key: "costPerSession", better: "lower", show: money },
    { key: "writeTps", better: "higher", show: n => t("stats.speedTps", { n: n < 100 ? n.toFixed(1) : Math.round(n) }) },
    { key: "firstTokenMs", better: "lower", show: quick },
    { key: "toolCallsPerSession", better: null, show: String },
    { key: "medianAnswerMs", better: null, show: duration },
  ]
  const thin = Math.min(before.sessions, after.sessions) < 3

  return (
    <section aria-label={t("compare.title")} className="space-y-3 rounded-xl border bg-card px-4 py-4 sm:px-5">
      <div>
        <h3 className={H3}>{t("compare.heading", { day })}</h3>
        <p className="text-xs text-muted-foreground">{t("compare.note")}</p>
      </div>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow className="border-b">
              <TableHead scope="col" />
              <TableHead scope="col" className="text-right">{t("compare.before", { days: before.days, sessions: before.sessions })}</TableHead>
              <TableHead scope="col" className="text-right">{t("compare.after", { days: after.days, sessions: after.sessions })}</TableHead>
              <TableHead scope="col" className="text-right">{t("compare.change")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {metrics.map(m => {
              const a = before[m.key]
              const b = after[m.key]
              if (a == null && b == null) return null
              return (
                <TableRow key={m.key}>
                  <TableHead scope="row" className={ROW_HEAD}>
                    {t(`compare.metric.${m.key}`)}
                    {(m.key === "writeTps" || m.key === "firstTokenMs") && compare.model && <span className="block font-mono text-xs text-muted-foreground">{compare.model}</span>}
                  </TableHead>
                  <TableCell className="text-right tabular-nums whitespace-nowrap text-muted-foreground">{a == null ? "–" : m.show(a)}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums whitespace-nowrap">{b == null ? "–" : m.show(b)}</TableCell>
                  <TableCell className="py-2 text-right whitespace-nowrap">
                    <Change before={a} after={b} better={m.better} />
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
      {thin && <p className="text-xs text-waiting">{t("compare.thin")}</p>}
    </section>
  )
}

/** Whether a change is for the better, for a figure where one direction is. */
function verdictOf(better: Metric["better"], up: boolean) {
  if (better == null) return null
  return (better === "higher") === up ? "better" : "worse"
}

function Change({ before, after, better }: Readonly<{ before: number | null; after: number | null; better: Metric["better"] }>) {
  const { t } = useI18n()
  if (before == null || after == null) return <span className="text-muted-foreground">–</span>
  if (before === after) return <span className="text-muted-foreground">{t("compare.same")}</span>
  const up = after > before
  // From zero there is no percentage to give.
  const size = before === 0 ? "" : ` ${Math.round((Math.abs(after - before) / Math.abs(before)) * 100)}%`
  const verdict = verdictOf(better, up)
  return (
    <span className={cn("tabular-nums", verdict === "better" && "text-working", verdict === "worse" && "text-error", !verdict && "text-muted-foreground")}>
      {up ? "↑" : "↓"}
      {size}
      {verdict && <span className="ml-1.5 text-xs">{t(`compare.${verdict}`)}</span>}
    </span>
  )
}

/** The chapters of the page, in reading order. Each id is also where the jump links land. */
const GROUPS = ["you", "agent", "done", "model", "cost", "mcp"] as const
type GroupId = (typeof GROUPS)[number]

/**
 * A chapter: a real heading, a rule above it, and room. Without these the page was one long
 * run of equally weighted lists, and finding "how fast is the model" meant reading all of it.
 */
function Group({ id, note, children }: Readonly<{ id: GroupId; note?: string; children: React.ReactNode }>) {
  const { t } = useI18n()
  return (
    <Chapter id={`stats-${id}`} title={t(`stats.group.${id}`)} note={note}>
      {children}
    </Chapter>
  )
}

/** Plain scrolling to a chapter: the URL hash already says which tab is open. */
const goTo = (anchor: string) => {
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches
  document.getElementById(anchor)?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" })
}

/** Links to the chapters. */
function Jump({ shown }: Readonly<{ shown: GroupId[] }>) {
  const { t } = useI18n()
  const go = (id: GroupId) => goTo(`stats-${id}`)
  return (
    <nav aria-label={t("stats.jump")} className="-mx-2 flex flex-wrap items-center gap-x-1 gap-y-1 text-sm">
      <span className="px-2 text-muted-foreground">{t("stats.jump")}</span>
      {shown.map(id => (
        <button key={id} type="button" onClick={() => go(id)} className="rounded-md px-2 py-1 text-foreground/80 outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          {t(`stats.group.${id}`)}
        </button>
      ))}
    </nav>
  )
}

function Figures({ stats }: Readonly<{ stats: StatsData }>) {
  const { t } = useI18n()
  const { totals } = stats
  const costs = useCosts(true)
  // Only for someone who pays for a model, or has set a budget: to anyone else, $0.00 says nothing.
  const hasCost = Boolean(costs && (costs.any || costs.budget.daily || costs.budget.monthly))
  const hasModel = stats.usage.requests > 0 || stats.speed.models.length > 0 || stats.context != null
  const hasDone = stats.work.files.edits > 0 || stats.work.plans.total > 0
  // Chapters with nothing to show are left out, of the page and of the links to it.
  const has: Partial<Record<GroupId, boolean>> = { model: hasModel, cost: hasCost, mcp: stats.mcp.length > 0, done: hasDone }
  const shown = GROUPS.filter(id => has[id] ?? true)

  return (
    <>
      <Takeaways items={stats.takeaways} />
      <section aria-label={t("stats.summary")} className="grid grid-cols-2 gap-x-6 gap-y-6 sm:grid-cols-4">
        <Tile label={t("stats.waitTotal")} value={rough(totals.waitMs)} note={t("stats.prompts", { n: totals.prompts })} tone="waiting" />
        <Tile
          label={t("stats.medianAnswer")}
          value={totals.medianAnswerMs == null ? "–" : duration(totals.medianAnswerMs)}
          note={totals.open ? t("stats.openNow", { n: totals.open }) : t("stats.noneOpen")}
        />
        <Tile label={t("stats.stuck")} value={String(totals.stuck)} note={t("stats.stuckNote", { limit: rough(stats.stuckMs) })} tone={totals.stuck ? "stuck" : undefined} />
        <Tile label={t("stats.agentTime")} value={rough(totals.activeMs)} note={t("stats.sessions", { n: totals.sessions })} />
      </section>

      <Jump shown={shown} />

      <Group id="you">
        <div className={GRID}>
          <DayChart title={t("stats.chartWait")} days={stats.daily} pick={d => d.waitMs} color="var(--color-waiting)" />
          <Ranked title={t("stats.longestWaits")} empty={t("stats.noWaits")}>
            {stats.waits.map((w, i) => (
              <li key={`${w.at}-${i}`} className="space-y-1 py-2.5">
                <div className={ROW}>
                  <span className="font-medium tabular-nums text-waiting">{duration(w.waitMs)}</span>
                  <span className="min-w-0 text-sm [overflow-wrap:anywhere]">{w.kind === "question" ? t("stats.question") : t("stats.permission", { permission: w.permission ?? "" })}</span>
                  <When at={w.at} project={w.project} />
                </div>
                {!w.answered && <p className="pl-[4.5rem] text-xs text-muted-foreground">{t(w.abandoned ? "stats.abandoned" : "stats.stillOpen")}</p>}
                {w.detail && <Code className="pl-[4.5rem] text-muted-foreground">{w.detail}</Code>}
              </li>
            ))}
          </Ranked>
        </div>
        <Permissions work={stats.work} />
      </Group>

      <Group id="agent">
        <TimeSplit work={stats.work} />
        <div className={GRID}>
          <Turns work={stats.work} />
          <Agents work={stats.work} />
        </div>
        <div className={GRID}>
          <DayChart title={t("stats.chartActive")} days={stats.daily} pick={d => d.activeMs} color="var(--color-working)" />
          <Ranked title={t("stats.slowest")} note={t("stats.slowestNote")} empty={t("stats.noSlow")}>
            {stats.slow.map((s, i) => (
              <li key={`${s.at}-${i}`} className="space-y-1 py-2.5">
                <div className={ROW}>
                  <span className={cn("font-medium tabular-nums", s.runMs > stats.stuckMs && "text-stuck")}>{duration(s.runMs)}</span>
                  <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                    <span className="text-sm [overflow-wrap:anywhere]">{s.tool}</span>
                    {s.running && <span className="text-xs text-muted-foreground">{t("stats.stillRunning")}</span>}
                    {s.status === "error" && <span className="text-xs text-error">{t("stats.failedCall")}</span>}
                  </span>
                  <When at={s.at} project={s.project} />
                </div>
                {s.text && <Code className="pl-[4.5rem] text-muted-foreground">{s.text}</Code>}
              </li>
            ))}
          </Ranked>
        </div>

        <div className={GRID}>
          <ToolUse stats={stats} />
          <div className="space-y-8">
            <Loops loops={stats.loops} />
            <Ranked title={t("stats.rereads")} note={t("stats.rereadsNote")} empty={t("stats.noRereads")} shortBy={10}>
              {stats.rereads.map(r => (
                <li key={`${r.file}-${r.project}`} className="flex items-baseline gap-3 py-2">
                  <span className="w-9 shrink-0 font-medium tabular-nums">×{r.count}</span>
                  <Code className="min-w-0">{r.file}</Code>
                </li>
              ))}
            </Ranked>
            <Ranked title={t("stats.skills")} empty={t("stats.noSkills")}>
              {stats.skills.map(s => (
                <li key={s.name} className="flex items-baseline gap-3 py-2">
                  <span className="w-9 shrink-0 font-medium tabular-nums">×{s.count}</span>
                  <span className="text-sm">{s.name}</span>
                </li>
              ))}
            </Ranked>
          </div>
        </div>

        {(totals.abandoned > 0 || totals.abandonedCalls > 0) && (
          <p className="max-w-prose text-sm text-muted-foreground">{t("stats.abandonedNote", { prompts: totals.abandoned, calls: totals.abandonedCalls })}</p>
        )}
      </Group>

      {hasDone && (
        <Group id="done">
          <div className={GRID}>
            <Files work={stats.work} />
            <Plans work={stats.work} />
          </div>
        </Group>
      )}

      {hasModel && (
        <Group id="model">
          <Context stats={stats} />
          {totals.serverLimitCompactions > 0 && <p className="max-w-prose rounded-lg bg-stuck-soft/60 px-3 py-2 text-sm text-stuck">{t("hint.server_limit", { n: totals.serverLimitCompactions })}</p>}
          <Speed stats={stats} />
          <Usage stats={stats} />
        </Group>
      )}

      {hasCost && costs && (
        <Group id="cost" note={t("stats.costNote")}>
          <Costs costs={costs} />
        </Group>
      )}

      {stats.mcp.length > 0 && (
        <Group id="mcp" note={t("stats.mcpNote")}>
          <McpServers stats={stats} />
        </Group>
      )}
    </>
  )
}

/**
 * What the figures below say, in a sentence each, with a link to where they are. Shown only
 * when a rule held: an empty box would suggest something was looked for and not found.
 */
function Takeaways({ items }: Readonly<{ items: Takeaway[] }>) {
  const { t } = useI18n()
  if (!items.length) return null
  return (
    <section aria-labelledby="takeaways-title" className="space-y-3 rounded-xl border bg-card px-4 py-4 sm:px-5">
      <div>
        <h3 id="takeaways-title" className={H3}>
          {t("takeaways.title")}
        </h3>
        <p className="mt-0.5 text-xs text-muted-foreground">{t("takeaways.note")}</p>
      </div>
      <ul className="divide-y border-t">
        {items.map(item => (
          <li key={item.id} className="flex flex-col gap-x-4 gap-y-1 py-2.5 sm:flex-row sm:items-baseline">
            <p className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">
              {item.tone === "act" && <span className="mr-2 inline-block rounded-full border border-waiting/50 px-1.5 text-2xs leading-5 whitespace-nowrap text-waiting">{t("takeaways.act")}</span>}
              {item.since != null && t("takeaways.since", item.vars)}
              {t(`takeaways.${item.id}`, item.vars)}
            </p>
            <button type="button" onClick={() => goTo(item.anchor)} className="self-start rounded-sm text-sm whitespace-nowrap sm:self-auto text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring">
              {t("takeaways.details")}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Tile({ label, value, note, tone }: Readonly<{ label: string; value: string; note: string; tone?: "waiting" | "stuck" }>) {
  return (
    <div className="space-y-1">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className={cn("text-3xl font-light tabular-nums", tone === "waiting" && "text-waiting", tone === "stuck" && "text-stuck")}>{value}</p>
      <p className="text-xs text-muted-foreground">{note}</p>
    </div>
  )
}

function When({ at, project }: Readonly<{ at: number; project: string }>) {
  const { lang } = useI18n()
  const when = new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(at)
  return (
    <span className="col-start-2 flex max-w-[16rem] min-w-0 items-baseline gap-1.5 text-xs whitespace-nowrap text-muted-foreground sm:col-start-auto">
      {when}
      <Hint label={project} onlyWhenCut className="truncate font-mono">
        {project}
      </Hint>
    </span>
  )
}

/** @param shortBy  show only this many until asked for the rest */
function Ranked({ title, note, empty, shortBy, children }: Readonly<{ title: string; note?: string; empty: string; shortBy?: number; children: React.ReactNode[] }>) {
  const { t } = useI18n()
  const [all, setAll] = useState(false)
  const hidden = shortBy && !all ? Math.max(0, children.length - shortBy) : 0
  const shown = hidden ? children.slice(0, shortBy) : children
  return (
    <section className={SUB}>
      <div>
        <h3 className={H3}>{title}</h3>
        {note && <p className="mt-0.5 text-xs text-muted-foreground">{note}</p>}
      </div>
      {children.length ? <ol className="divide-y border-y">{shown}</ol> : <p className="text-sm text-muted-foreground">{empty}</p>}
      {hidden > 0 && (
        <button type="button" onClick={() => setAll(true)} className="rounded-sm text-sm text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          {t("stats.showAll", { n: hidden })}
        </button>
      )}
    </section>
  )
}

// Room for "$240" beside the cost charts, where "12h" needs less.
const COST_AXIS = 52

/** Spent against a budget, as a tile: the amount, and of how much. */
function budgetNote(t: ReturnType<typeof useI18n>["t"], b: BudgetStanding | null, fallback: string) {
  return b ? t("stats.costOfBudget", { limit: money(b.limit), pct: b.pct }) : fallback
}
const budgetTone = (b: BudgetStanding | null) => (b && b.level !== "ok" ? "stuck" : undefined)

/** What the agent cost: today, this month and where it heads, each day and month, by model and session. */
function Costs({ costs }: Readonly<{ costs: CostReport }>) {
  const { t } = useI18n()
  const { budget } = costs
  // Whole dollars on the axis, as hours are on the others; the exact amounts are in the tooltip.
  const dollars = (v: number) => (v >= 1000 ? `$${Math.round(v / 100) / 10}k` : `$${v}`)
  return (
    <>
      <section aria-label={t("stats.group.cost")} className="grid grid-cols-2 gap-x-6 gap-y-6 sm:grid-cols-4">
        <Tile label={t("stats.costToday")} value={money(costs.today.cost)} note={budgetNote(t, budget.daily, t("stats.requests", { n: costs.today.requests }))} tone={budgetTone(budget.daily)} />
        <Tile label={t("stats.costMonth")} value={money(costs.month.cost)} note={budgetNote(t, budget.monthly, t("stats.requests", { n: costs.month.requests }))} tone={budgetTone(budget.monthly)} />
        <Tile
          label={t("stats.costProjected")}
          value={costs.month.projected == null ? "–" : money(costs.month.projected)}
          note={budget.projected == null ? t("stats.costProjectedNote") : t("stats.costProjectedOver", { limit: money(budget.monthly?.limit ?? 0) })}
          tone={budget.projected == null ? undefined : "stuck"}
        />
      </section>
      <div className={GRID}>
        <Bars
          title={t("stats.costDaily")}
          summary={t("stats.costTotal", { cost: money(costs.daily.reduce((n, d) => n + d.cost, 0)) })}
          points={costs.daily.map(d => ({ date: d.date, value: d.cost, text: money(d.cost) }))}
          color="var(--color-working)"
          tick={dollars}
          axis={COST_AXIS}
        />
        <Bars
          title={t("stats.costMonthly")}
          summary={t("stats.costTotal", { cost: money(costs.monthly.reduce((n, m) => n + m.cost, 0)) })}
          points={costs.monthly.map(m => ({ date: m.month, value: m.cost, text: money(m.cost) }))}
          color="var(--color-working)"
          tick={dollars}
          monthly
          axis={COST_AXIS}
        />
      </div>
      <div className={GRID}>
        <section className={SUB}>
          <h3 className={H3}>{t("stats.costModels")}</h3>
          {costs.models.length ? (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="border-b">
                    <TableHead scope="col">{t("stats.speedModel")}</TableHead>
                    <TableHead scope="col" className="text-right whitespace-nowrap">{t("stats.costRequests")}</TableHead>
                    <TableHead scope="col" className="text-right whitespace-nowrap">{t("stats.costTokens")}</TableHead>
                    <TableHead scope="col" className="text-right whitespace-nowrap">{t("stats.costCost")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {costs.models.map(m => (
                    <TableRow key={m.model}>
                      <TableHead scope="row" className={ROW_HEAD}>
                        <Hint label={m.model} onlyWhenCut className="block max-w-[14rem] truncate font-mono text-code">
                          {m.model}
                        </Hint>
                      </TableHead>
                      <TableCell className="text-right tabular-nums whitespace-nowrap text-muted-foreground">{m.requests}</TableCell>
                      <TableCell className="text-right tabular-nums whitespace-nowrap text-muted-foreground">{compact(m.tokens)}</TableCell>
                      <TableCell className="py-2 text-right font-medium tabular-nums whitespace-nowrap">{money(m.cost)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("stats.costNone")}</p>
          )}
        </section>
        <Ranked title={t("stats.costSessions")} empty={t("stats.costNone")}>
          {costs.sessions.map(s => (
            <li key={s.session_id} className="space-y-1 py-2.5">
              <div className={ROW}>
                <span className="font-medium tabular-nums">{money(s.cost)}</span>
                <span className="min-w-0 text-sm [overflow-wrap:anywhere]">{s.title}</span>
                <span className="col-start-2 truncate font-mono text-xs text-muted-foreground sm:col-start-auto">{s.project}</span>
              </div>
            </li>
          ))}
        </Ranked>
      </div>
    </>
  )
}

/** The agent going round in circles: the same calls, one tool failing, its plan not moving. */
function Loops({ loops }: Readonly<{ loops: StatsData["loops"] }>) {
  const { t } = useI18n()
  if (!loops) return null
  return (
    <Ranked title={t("stats.loops")} note={t("stats.loopsNote")} empty={t("stats.noLoops")}>
      {loops.episodes.map(e => (
        <li key={`${e.session_id}-${e.kind}-${e.at}`} className="space-y-1 py-2.5">
          <div className={ROW}>
            <span className="font-medium tabular-nums text-stuck">{e.kind === "plan_stalled" ? rough(e.workMs ?? 0) : `×${e.times ?? 0}`}</span>
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <span className="text-sm [overflow-wrap:anywhere]">{t(`stats.loop.${e.kind}`, { tool: e.tool ?? e.tools?.join(" → ") ?? "", calls: e.calls ?? 0, open: e.open ?? 0 })}</span>
              {e.ongoing && <Tag tone="warn">{t("stats.loopOngoing")}</Tag>}
            </span>
            <When at={e.at} project={e.project} />
          </div>
          {e.text && <Code className="pl-[4.5rem] text-muted-foreground">{e.text}</Code>}
        </li>
      ))}
    </Ranked>
  )
}

/** One bar per day, in hours. */
function DayChart({ title, days, pick, color }: Readonly<{ title: string; days: DayStats[]; pick: (d: DayStats) => number; color: string }>) {
  const { t } = useI18n()
  const total = days.reduce((n, d) => n + pick(d), 0)
  const points = days.map(d => ({ date: d.date, value: hours(pick(d)), text: pick(d) ? duration(pick(d)) : "0" }))
  return <Bars title={title} summary={t("stats.total", { t: rough(total) })} points={points} color={color} tick={v => `${v}h`} />
}

/**
 * One bar per day, or per month (dates as "2026-10"). Single series: the title names it, so
 * there is no legend.
 */
function Bars({ title, summary, points, color, tick, monthly = false, axis = 44 }: Readonly<{ title: string; summary: string; points: { date: string; value: number; text: string }[]; color: string; tick: (v: number) => string; monthly?: boolean; axis?: number }>) {
  const { lang } = useI18n()
  const label = new Intl.DateTimeFormat(lang, monthly ? { month: "short", year: "2-digit" } : { day: "numeric", month: "short" })
  // Midday, mid-month: a day or month whatever the time zone.
  const data = points.map(p => ({ ...p, label: label.format(new Date(`${monthly ? p.date + "-15" : p.date}T12:00:00`)) }))

  return (
    <section className={SUB}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <h3 className={cn(H3, "min-w-0 [overflow-wrap:anywhere]")}>{title}</h3>
        <span className="text-sm tabular-nums text-muted-foreground">{summary}</span>
      </div>
      <div className="h-48" role="img" aria-label={title}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: -18 }} barCategoryGap={data.length > 14 ? 2 : 6}>
            <CartesianGrid vertical={false} stroke="var(--color-border)" strokeDasharray="0" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={16} tick={{ fill: "var(--color-muted-foreground)", fontSize: 12 }} />
            <YAxis tickLine={false} axisLine={false} width={axis} allowDecimals={false} tick={{ fill: "var(--color-muted-foreground)", fontSize: 12 }} tickFormatter={tick} />
            <Tooltip
              cursor={{ fill: "var(--color-muted)", opacity: 0.6 }}
              content={({ active, payload }) => {
                const item = payload?.[0]?.payload as (typeof data)[number] | undefined
                if (!active || !item) return null
                return (
                  <div className={TIP}>
                    <p className="text-background/70">{item.label}</p>
                    <p className="font-medium tabular-nums">{item.text}</p>
                  </div>
                )
              }}
            />
            <Bar dataKey="value" fill={color} radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <NumbersTable rows={data.map(d => [d.label, d.text])} />
    </section>
  )
}

/** The same figures as text, for screen readers and for reading exact values. */
function NumbersTable({ rows }: Readonly<{ rows: [string, string][] }>) {
  const { t } = useI18n()
  return (
    <Collapsible>
      <CollapsibleTrigger className="text-xs text-muted-foreground underline-offset-4 hover:underline focus-visible:underline focus-visible:outline-none">{t("stats.showNumbers")}</CollapsibleTrigger>
      <CollapsibleContent>
        <Table className="mt-2 text-xs">
          <TableBody>
            {rows.map(([day, value]) => (
              <TableRow key={day}>
                <TableHead scope="row" className="py-1 whitespace-normal">
                  {day}
                </TableHead>
                <TableCell className="py-1 text-right tabular-nums">{value}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CollapsibleContent>
    </Collapsible>
  )
}

/** Calls per tool as a bar list; errors are named in the row, not encoded by colour alone. */
function ToolUse({ stats }: Readonly<{ stats: StatsData }>) {
  const { t } = useI18n()
  const max = Math.max(1, ...stats.tools.map(x => x.count))
  const { graft, other } = stats.explore
  // Only for people who have graft: to anyone else "graft was used for 0%" means nothing.
  const hasGraft = graft > 0 || stats.mcp.some(m => m.name === "graft" && m.enabled)
  return (
    <section className={SUB}>
      <div>
        <h3 className={H3}>{t("stats.tools")}</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">{t("stats.toolsNote", { calls: stats.totals.toolCalls, errors: stats.totals.toolErrors })}</p>
      </div>
      <ul className="space-y-1.5">
        {stats.tools.map(x => (
          <li key={x.tool} className="grid grid-cols-[minmax(6rem,11rem)_1fr_auto] items-center gap-3 text-sm">
            <Hint label={x.tool} onlyWhenCut className="truncate font-mono text-code">
              {x.tool}
            </Hint>
            <span className="h-2 rounded-full bg-muted" aria-hidden>
              <span className="block h-full rounded-full bg-working/70" style={{ width: `${(x.count / max) * 100}%` }} />
            </span>
            <span className="tabular-nums text-muted-foreground">
              {x.count}
              {x.errors > 0 && <span className="text-error"> · {t("stats.errors", { n: x.errors })}</span>}
            </span>
          </li>
        ))}
      </ul>
      {hasGraft && graft + other > 0 && <p className="text-sm text-muted-foreground">{t("stats.graftShare", { graft, other, pct: Math.round((graft / (graft + other)) * 100) })}</p>}
    </section>
  )
}

/**
 * One session's context window over its requests: how full it got, where it was compacted
 * (dashed lines), and what each compaction cost in files read a second time.
 */
function Context({ stats }: Readonly<{ stats: StatsData }>) {
  const { t, lang } = useI18n()
  const context = stats.context
  if (!context || context.points.length < 2) return null
  const time = new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })
  const data = context.points.map((p, i) => ({ i, tokens: p.tokens, t: p.t }))
  const peakPct = context.limit ? Math.round((context.peak / context.limit) * 100) : null

  return (
    <section className={SUB}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div>
          <h3 className={H3}>{t("stats.context")}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t("stats.contextNote", { n: context.requests })}
            {context.compactAt != null && <> {t("stats.contextCompactAt", { n: compact(context.compactAt) })}</>}
          </p>
        </div>
        <span className="text-sm tabular-nums text-muted-foreground">
          {peakPct == null ? t("stats.contextPeak", { n: compact(context.peak) }) : t("stats.contextPeakOf", { n: compact(context.peak), limit: compact(context.limit!), pct: peakPct })}
        </span>
      </div>
      <div className="h-52" role="img" aria-label={t("stats.context")}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 6, right: 6, bottom: 0, left: -8 }}>
            <CartesianGrid vertical={false} stroke="var(--color-border)" />
            <XAxis dataKey="i" type="number" domain={[0, data.length - 1]} tickLine={false} axisLine={false} tick={false} height={6} />
            <YAxis tickLine={false} axisLine={false} width={52} domain={[0, context.limit ?? "auto"]} tick={{ fill: "var(--color-muted-foreground)", fontSize: 12 }} tickFormatter={v => compact(Number(v))} />
            <Tooltip
              cursor={{ stroke: "var(--color-muted-foreground)", strokeOpacity: 0.4 }}
              content={({ active, payload }) => {
                const item = payload?.[0]?.payload as (typeof data)[number] | undefined
                if (!active || !item) return null
                return (
                  <div className={TIP}>
                    <p className="text-background/70">{time.format(item.t)}</p>
                    <p className="font-medium tabular-nums">{t("stats.contextTokens", { n: compact(item.tokens) })}</p>
                  </div>
                )
              }}
            />
            {context.compactAt != null && <ReferenceLine y={context.compactAt} stroke="var(--color-stuck)" strokeOpacity={0.7} strokeDasharray="2 4" />}
            {context.compactions.map(c => c.at != null && <ReferenceLine key={c.t} x={c.at} stroke="var(--color-waiting)" strokeDasharray="4 3" />)}
            <Area dataKey="tokens" type="stepAfter" stroke="var(--color-working)" fill="var(--color-working)" fillOpacity={0.18} strokeWidth={1.5} isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      {context.compactions.length > 0 ? (
        <ol className="divide-y border-y text-sm">
          {context.compactions.map(c => (
            <li key={c.t} className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 py-2">
              <span className="text-xs text-muted-foreground">{time.format(c.t)}</span>
              <span className="tabular-nums">{c.before != null && c.after != null ? t("stats.contextCompacted", { before: compact(c.before), after: compact(c.after) }) : t("stats.contextCompactedPlain")}</span>
              <span className={cn("tabular-nums", c.reread > 0 ? "text-waiting" : "text-muted-foreground")}>{t("stats.contextReread", { n: c.reread })}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-muted-foreground">{t("stats.contextNoCompaction")}</p>
      )}
    </section>
  )
}

/**
 * How fast each model answers. Writing and reading are kept apart: a slow first token is a
 * long or uncached prompt, slow writing is the server itself.
 */
function Speed({ stats }: Readonly<{ stats: StatsData }>) {
  const { t } = useI18n()
  const models = stats.speed.models.filter(m => m.writeTps != null || m.readTps != null)
  if (!models.length) return null
  const main = models[0]
  const tps = (n: number | null) => (n == null ? "–" : t("stats.speedTps", { n: n < 100 ? n.toFixed(1) : Math.round(n) }))
  const points = stats.daily.map((d, i) => ({ date: d.date, value: main.daily[i] ?? 0, text: tps(main.daily[i] ?? null) }))

  return (
    <section className={SUB}>
      <div>
        <h3 className={H3}>{t("stats.speed")}</h3>
        <p className="mt-0.5 max-w-prose text-xs text-muted-foreground">{t("stats.speedNote")}</p>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-2">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="border-b">
                <TableHead scope="col">{t("stats.speedModel")}</TableHead>
                <TableHead scope="col" className="text-right">{t("stats.speedWrite")}</TableHead>
                <TableHead scope="col" className="text-right">{t("stats.speedRead")}</TableHead>
                <TableHead scope="col" className="text-right">{t("stats.speedFirst")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {models.map(m => (
                <TableRow key={m.model}>
                  <TableHead scope="row" className={ROW_HEAD}>
                    <span className="font-mono text-code [overflow-wrap:anywhere]">{m.model}</span>
                    <span className="block text-xs text-muted-foreground">{t("stats.speedRequests", { n: m.requests })}</span>
                  </TableHead>
                  <TableCell className="text-right font-medium tabular-nums whitespace-nowrap">{tps(m.writeTps)}</TableCell>
                  <TableCell className="text-right tabular-nums whitespace-nowrap text-muted-foreground">{tps(m.readTps)}</TableCell>
                  <TableCell className="py-2 text-right tabular-nums whitespace-nowrap text-muted-foreground">{m.firstTokenMs == null ? "–" : quick(m.firstTokenMs)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <Bars title={t("stats.speedChart", { model: main.model })} summary={tps(main.writeTps)} points={points} color="var(--color-working)" tick={String} />
      </div>
    </section>
  )
}

/** What the model was sent and what it wrote, and how big a session is before it starts. */
function Usage({ stats }: Readonly<{ stats: StatsData }>) {
  const { t } = useI18n()
  const { usage } = stats
  if (!usage.requests) return null
  const sent = usage.input + usage.cacheRead + usage.cacheWrite
  return (
    <section className={SUB}>
      <div>
        <h3 className={H3}>{t("stats.usage")}</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">{t("stats.usageNote", { n: usage.requests })}</p>
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
        <Tile label={t("stats.usageSent")} value={compact(sent)} note={usage.cachedPct == null ? "" : t("stats.usageCached", { pct: usage.cachedPct })} />
        <Tile label={t("stats.usageNew")} value={compact(usage.input + usage.cacheWrite)} note={t("stats.usageNewNote")} />
        <Tile label={t("stats.usageOutput")} value={compact(usage.output)} note={usage.reasoning ? t("stats.usageReasoning", { n: compact(usage.reasoning) }) : ""} />
        {usage.cost > 0 ? (
          <Tile label={t("stats.usageCost")} value={money(usage.cost)} note={t("stats.usageCostNote")} />
        ) : (
          usage.start && <Tile label={t("stats.usageStart")} value={compact(usage.start.median)} note={t("stats.usageStartRange", { min: compact(usage.start.min), max: compact(usage.start.max), n: usage.start.sessions })} />
        )}
      </div>
      {usage.cost > 0 && (
        <Bars
          title={t("stats.costChart")}
          summary={money(usage.cost)}
          points={stats.daily.map(d => ({ date: d.date, value: Math.round(d.cost * 100) / 100, text: money(d.cost) }))}
          color="var(--color-working)"
          tick={v => `$${v}`}
        />
      )}
      {usage.start && (
        <p className="max-w-prose text-sm text-muted-foreground">
          {usage.cost > 0 && <>{t("stats.usageStartLine", { median: compact(usage.start.median), n: usage.start.sessions })} </>}
          {t("stats.usageStartNote")}
        </p>
      )}
      <CacheLost drops={stats.cacheDrops} />
    </section>
  )
}

// Most worth looking into first; what compaction or a new model does anyway, last.
const CAUSES = ["new_turn", "prefix_changed", "other_session", "pause", "unexplained", "compaction", "model_changed"]

/** Prompt cache the server had and lost, by why: what made the model read again what it held. */
function CacheLost({ drops }: Readonly<{ drops: StatsData["cacheDrops"] }>) {
  const { t } = useI18n()
  if (!drops?.count) return null
  const rows = CAUSES.filter(c => drops.byCause[c])
  return (
    <div className="space-y-2">
      <p className="max-w-prose text-sm font-medium">{t("stats.cacheLost", { n: drops.count, tokens: compact(drops.tokens), checked: drops.checked })}</p>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow className="border-b">
              <TableHead scope="col">{t("stats.cacheLostCause")}</TableHead>
              <TableHead scope="col" className="text-right whitespace-nowrap">{t("stats.cacheLostTimes")}</TableHead>
              <TableHead scope="col" className="text-right whitespace-nowrap">{t("stats.cacheLostTokens")}</TableHead>
              <TableHead scope="col" className="text-right whitespace-nowrap">{t("stats.cacheLostTime")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(c => (
              <TableRow key={c}>
                <TableHead scope="row" className={ROW_HEAD}>
                  {t(`stats.cacheCause.${c}`)}
                  <span className="block text-xs text-muted-foreground">{t(`stats.cacheCause.${c}.note`)}</span>
                </TableHead>
                <TableCell className="text-right font-medium tabular-nums whitespace-nowrap">{drops.byCause[c].count}</TableCell>
                <TableCell className="text-right tabular-nums whitespace-nowrap text-muted-foreground">{compact(drops.byCause[c].tokens)}</TableCell>
                <TableCell className="py-2 text-right tabular-nums whitespace-nowrap text-muted-foreground">{drops.byCause[c].ms ? duration(drops.byCause[c].ms) : "–"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="max-w-prose text-xs text-muted-foreground">{t("stats.cacheLostNote")}</p>
    </div>
  )
}

/**
 * One row per MCP server. Failures are split in two on purpose: a tool that reported an
 * error was reached and answered, a server that did not answer is a different problem.
 */
function McpServers({ stats }: Readonly<{ stats: StatsData }>) {
  const { t, lang } = useI18n()
  if (!stats.mcp.length) return null
  const when = new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })
  const unused = stats.mcp.filter(m => m.unused)
  // A server that is off and has nothing to report does not need a row of zeros.
  const quiet = (m: McpStat) => !m.enabled && !m.calls && !m.disconnects && !m.startFailures
  const rows = stats.mcp.filter(m => !quiet(m))
  const off = stats.mcp.filter(quiet)
  // Failures logged before the oldest log line we have are unknown, not zero.
  const logShort = !stats.session && stats.mcpLogFrom != null && stats.mcpLogFrom > stats.range.from

  return (
    <div className="space-y-3">
      {rows.length > 0 && (
        <ul className="divide-y border-y">
          {rows.map(m => (
            <McpRow key={m.name} server={m} when={when} />
          ))}
        </ul>
      )}
      {off.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {t("stats.mcpOffList")} <span className="font-mono text-code">{off.map(m => m.name).join(", ")}</span>
        </p>
      )}
      {unused.length > 0 && <p className="max-w-prose text-sm text-muted-foreground">{t(stats.session ? "stats.mcpUnusedSession" : "stats.mcpUnused", { names: unused.map(m => m.name).join(", ") })}</p>}
      {stats.session && <p className="text-xs text-muted-foreground">{t("stats.mcpNoLogForSession")}</p>}
      {logShort && <p className="text-xs text-muted-foreground">{t("stats.mcpLogFrom", { t: when.format(stats.mcpLogFrom!) })}</p>}
    </div>
  )
}

function McpRow({ server: m, when }: Readonly<{ server: McpStat; when: Intl.DateTimeFormat }>) {
  const { t } = useI18n()
  const summary = (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 gap-y-1 py-2.5 text-left sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto]">
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className={cn("truncate font-mono text-code", !m.enabled && "text-muted-foreground")}>{m.name}</span>
        {!m.enabled && <Tag>{t("stats.mcpOff")}</Tag>}
        {m.scope === "project" && <Tag>{t("stats.mcpProject")}</Tag>}
        {m.unused && <Tag tone="warn">{t("stats.mcpNeverUsed")}</Tag>}
      </span>
      <span className="col-span-2 flex flex-wrap gap-x-3 gap-y-0.5 text-sm tabular-nums sm:col-span-1">
        <span>{t("stats.mcpCalls", { n: m.calls })}</span>
        {m.errors > 0 && <span className="text-muted-foreground">{t("stats.mcpErrors", { n: m.errors })}</span>}
        {m.faults > 0 && <span className="font-medium text-error">{t("stats.mcpFaults", { n: m.faults })}</span>}
        {(m.disconnects ?? 0) > 0 && <span className="font-medium text-error">{t("stats.mcpDisconnects", { n: m.disconnects! })}</span>}
        {(m.startFailures ?? 0) > 0 && <span className="font-medium text-error">{t("stats.mcpStartFailures", { n: m.startFailures! })}</span>}
        {m.avgMs != null && <span className="text-muted-foreground">{t("stats.mcpAvg", { t: quick(m.avgMs) })}</span>}
      </span>
      <span className="row-start-1 text-right text-xs text-muted-foreground sm:col-start-3">{m.lastUsedAt ? when.format(m.lastUsedAt) : "–"}</span>
    </div>
  )
  if (!m.tools.length) return <li>{summary}</li>

  return (
    <li>
      <Collapsible>
        <CollapsibleTrigger className="block w-full rounded-sm outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring" aria-label={t("stats.mcpShowTools", { name: m.name })}>
          {summary}
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ul className="space-y-1 pb-3 pl-3 text-code">
            {m.tools.map(x => (
              <li key={x.tool} className="flex flex-wrap items-baseline gap-x-3">
                <span className="font-mono text-code">{x.tool}</span>
                <span className="tabular-nums text-muted-foreground">
                  ×{x.count}
                  {x.errors > 0 && <> · {t("stats.mcpErrors", { n: x.errors })}</>}
                  {x.faults > 0 && <span className="text-error"> · {t("stats.mcpFaults", { n: x.faults })}</span>}
                </span>
              </li>
            ))}
            {m.moreTools > 0 && <li className="text-muted-foreground">{t("stats.mcpMoreTools", { n: m.moreTools })}</li>}
          </ul>
        </CollapsibleContent>
      </Collapsible>
    </li>
  )
}

function Tag({ tone, children }: Readonly<{ tone?: "warn"; children: React.ReactNode }>) {
  return <span className={cn("rounded-full border px-1.5 text-2xs leading-5 whitespace-nowrap text-muted-foreground", tone === "warn" && "border-waiting/50 text-waiting")}>{children}</span>
}

function Loading() {
  return (
    <div className="space-y-6" aria-hidden>
      <div className="grid grid-cols-2 gap-6 sm:grid-cols-4">
        {[0, 1, 2, 3].map(i => (
          <Skeleton key={i} className="h-20" />
        ))}
      </div>
      <Skeleton className="h-56 w-full" />
    </div>
  )
}
