"use client"

import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { compact } from "@/lib/format"
import { useI18n } from "@/lib/i18n"
import { useSetup } from "@/lib/live"
import type { SetupReport } from "@/lib/types"
import { cn } from "@/lib/utils"
import { Chapter, H3, SUB, TAB, ROW_HEAD } from "./section"
import { Dot } from "./state"

/**
 * What the monitor found on this machine. Every other tab is built from these: when one of
 * them shows less than expected, the reason is here, next to what to do about it.
 */
/** When the weekly summary goes out, or why it does not. */
function weeklyText(notify: SetupReport["notify"], t: (key: string, vars?: Record<string, string | number>) => string, lang: string) {
  if (!notify.weekly.enabled) return t("setup.no")
  if (!notify.discord) return t("setup.weeklyNoHook")
  // 4 January 1970 was a Sunday, so day 4 + n is weekday n.
  const day = new Intl.DateTimeFormat(lang, { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(1970, 0, 4 + notify.weekly.weekday)))
  return t("setup.weeklyAt", { day, hour: String(notify.weekly.hour).padStart(2, "0") })
}

/** The budget as set: a day's and a month's, and when you are told. */
function budgetText(budget: NonNullable<SetupReport["budget"]>, t: ReturnType<typeof useI18n>["t"]) {
  if (!budget.daily && !budget.monthly) return t("setup.none")
  const dollars = (n: number) => (n ? `$${n}` : "–")
  return t("setup.budgetSet", { daily: dollars(budget.daily), monthly: dollars(budget.monthly), pct: budget.warnPct })
}

export function Setup({ active }: Readonly<{ active: boolean }>) {
  const { t, lang } = useI18n()
  const { report, failed } = useSetup(active)

  if (failed && !report) return <p className="text-sm text-error">{t("setup.failed")}</p>
  if (!report) return <Skeleton className="h-64 w-full" />

  return (
    <div className={TAB}>
      <Problems report={report} />

      <Section id="setup-opencode" title={t("setup.opencode")}>
        <Row file label={t("setup.database")} ok={report.opencode.database.found} value={<Path>{report.opencode.database.path}</Path>} />
        <Row file label={t("setup.log")} ok={report.opencode.log.found} value={<Path>{report.opencode.log.path}</Path>} />
        <Row
          file
          label={t("setup.opencodeConfig")}
          ok={report.opencode.configFiles.length > 0}
          value={
            <>
              <Path>{report.opencode.configDir}</Path>
              {report.opencode.configFiles.length > 0 && <span className="block text-xs text-muted-foreground">{report.opencode.configFiles.join(", ")}</span>}
            </>
          }
        />
        <Row label={t("setup.opencodeVersion")} value={`${report.opencode.version ?? "?"} · ${t("setup.testedWith", { v: report.opencode.tested })}`} />
      </Section>

      <Section id="setup-models" title={t("setup.models")} note={t("setup.modelsNote")}>
        {report.models.length === 0 && <p className="py-2 text-sm text-muted-foreground">{t("setup.noModels")}</p>}
        {report.models.length > 0 && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="border-b">
                  <TableHead scope="col">{t("stats.speedModel")}</TableHead>
                  <TableHead scope="col" className="text-right">{t("setup.context")}</TableHead>
                  <TableHead scope="col" className="text-right">{t("setup.output")}</TableHead>
                  <TableHead scope="col" className="text-right">{t("setup.compactAt")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report.models.map(m => (
                  <TableRow key={m.id}>
                    <TableHead scope="row" className={ROW_HEAD}>
                      <span className="font-mono text-code [overflow-wrap:anywhere]">{m.id}</span>
                      <span className="block text-xs text-muted-foreground">
                        {t("stats.speedRequests", { n: m.requests })}
                        {m.source === "monitor" && <> · {t("setup.fromMonitor")}</>}
                      </span>
                    </TableHead>
                    <TableCell className={cn("text-right tabular-nums whitespace-nowrap", m.context == null && "text-waiting")}>{m.context == null ? t("setup.limitUnknown") : compact(m.context)}</TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">{m.output == null ? "–" : compact(m.output)}</TableCell>
                    <TableCell className="py-2 text-right font-medium tabular-nums">{m.compactAt == null ? "–" : compact(m.compactAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <p className="pt-2 text-xs text-muted-foreground">
          {t(report.compaction.auto ? "setup.compactionOn" : "setup.compactionOffNote")}
          {report.compaction.reserved != null && <> {t("setup.compactionReservedNote", { n: report.compaction.reserved })}</>}
          {report.compaction.outputTokenMax != null && <> {t("setup.outputTokenMaxNote", { n: report.compaction.outputTokenMax })}</>}
        </p>
      </Section>

      <Section id="setup-notify" title={t("setup.notify")}>
        <Row label={t("setup.desktop")} ok={report.notify.desktop} value={t(report.notify.desktop ? "setup.yes" : "setup.no")} />
        <Row label={t("setup.discord")} ok={report.notify.discord} value={t(report.notify.discord ? "setup.discordSet" : "setup.no")} />
        <Row
          label={t("setup.notifyOn")}
          value={report.notify.on.length ? report.notify.on.map(s => t(`setup.on.${s}`)).join(", ") : t("setup.none")}
          note={report.notify.notOn?.length ? t("setup.notOn", { kinds: report.notify.notOn.map(k => `"${k}"`).join(", ") }) : undefined}
        />
        <Row label={t("setup.weekly")} value={weeklyText(report.notify, t, lang)} />
        {report.budget && <Row label={t("setup.budget")} value={budgetText(report.budget, t)} />}
      </Section>
      <Sent report={report} />

      <Section id="setup-monitor" title={t("setup.monitor")}>
        <Row label={t("setup.version")} value={report.monitor.version ?? "?"} />
        <Row label={t("setup.configFile")} ok={report.monitor.configFile?.found ?? false} value={<Path>{report.monitor.configFile?.path ?? ""}</Path>} note={report.monitor.configFile?.found ? undefined : t("setup.configDefaults")} />
        <Row
          label={t("setup.historyFile")}
          value={report.history.enabled ? <Path>{report.history.file}</Path> : t("setup.no")}
          note={report.history.enabled ? t("setup.keptDays", { n: report.history.retentionDays }) : undefined}
        />
        <Row label={t("setup.mcp")} value={report.mcp.length ? report.mcp.map(s => `${s.name}${s.enabled ? "" : ` (${t("stats.mcpOff")})`}`).join(", ") : t("setup.none")} />
      </Section>
    </div>
  )
}

/**
 * What was actually sent, and whether each channel took it. Without this there is no way to
 * tell "nothing happened that needed a notification" from "it was sent and got lost".
 */
function Sent({ report }: Readonly<{ report: SetupReport }>) {
  const { t, lang } = useI18n()
  const when = new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })
  const outcome = (text: string) => {
    if (text === "sent") return <span className="text-finished">{t("setup.sent")}</span>
    if (text === "off") return <span className="text-muted-foreground">{t("setup.no")}</span>
    if (text === "sending") return <span className="text-muted-foreground">{t("setup.sending")}</span>
    return <span className="font-medium text-error">{text}</span>
  }
  return (
    <div className={SUB}>
      <div>
        <h3 className={H3}>{t("setup.recent")}</h3>
        <p className="mt-0.5 max-w-prose text-xs text-muted-foreground">{t("setup.recentNote")}</p>
      </div>
      {report.notify.recent.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("setup.recentNone")}</p>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="border-b">
                <TableHead scope="col">{t("setup.recentWhen")}</TableHead>
                <TableHead scope="col">{t("setup.recentWhat")}</TableHead>
                <TableHead scope="col">{t("setup.desktop")}</TableHead>
                <TableHead scope="col">{t("setup.discord")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.notify.recent.map((n, i) => (
                <TableRow key={`${n.t}-${i}`}>
                  <TableCell className="text-xs tabular-nums whitespace-nowrap text-muted-foreground">{when.format(n.t)}</TableCell>
                  <TableHead scope="row" className={ROW_HEAD}>
                    {n.title}
                    <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{n.subject}</span>
                  </TableHead>
                  <TableCell className="whitespace-nowrap">{outcome(n.desktop)}</TableCell>
                  <TableCell className="py-2 whitespace-nowrap">{outcome(n.discord)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  )
}

/** What is missing, first: each with what it costs you and what to do. */
function Problems({ report }: Readonly<{ report: SetupReport }>) {
  const { t } = useI18n()
  if (!report.problems.length) {
    return (
      <p className="flex items-center gap-2.5 rounded-lg bg-finished-soft/60 px-3.5 py-2.5 text-sm text-finished">
        <Dot tone="ok" />
        {t("setup.noProblems")}
      </p>
    )
  }
  return (
    <Chapter id="setup-problems" first title={t("setup.problems")}>
      <ul className="divide-y rounded-xl border bg-card">
        {report.problems.map(p => (
          <li key={`${p.code}-${p.subject ?? ""}`} className="space-y-1 px-4 py-3">
            <p className="text-sm font-medium text-waiting">{t(`setup.problem.${p.code}`, { subject: p.subject ?? "" })}</p>
            <p className="max-w-prose text-sm text-muted-foreground">{t(`setup.fix.${p.code}`, { subject: p.subject ?? "" })}</p>
          </li>
        ))}
      </ul>
    </Chapter>
  )
}

/** A chapter whose content is a list of label and value rows, plus whatever follows them. */
function Section({ id, title, note, children }: Readonly<{ id: string; title: string; note?: string; children: React.ReactNode }>) {
  return (
    <Chapter id={id} title={title} note={note}>
      <div className="divide-y">{children}</div>
    </Chapter>
  )
}

/** @param file  the row is about a file: say "not found" when it is missing, not just "off" */
function Row({ label, value, ok, note, file = false }: Readonly<{ label: string; value: React.ReactNode; ok?: boolean; note?: string; file?: boolean }>) {
  const { t } = useI18n()
  return (
    <dl className="grid grid-cols-[minmax(0,1fr)] gap-x-6 gap-y-0.5 py-2.5 text-sm sm:grid-cols-[14rem_minmax(0,1fr)]">
      <dt className="flex items-center gap-2 text-muted-foreground">
        {ok != null && <Dot tone={ok ? "ok" : "unknown"} />}
        {label}
      </dt>
      <dd className="min-w-0">
        {value}
        {file && ok === false && <span className="ml-2 text-xs text-waiting">{t("setup.notFound")}</span>}
        {note && <span className="block text-xs text-muted-foreground">{note}</span>}
      </dd>
    </dl>
  )
}

function Path({ children }: Readonly<{ children: string }>) {
  return <span className="font-mono text-code [overflow-wrap:anywhere]">{children}</span>
}
