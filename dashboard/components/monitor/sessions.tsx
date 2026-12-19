"use client"

import { ChartColumnIcon, HistoryIcon, RotateCcwIcon } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { buttonVariants } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { clock, duration, rough } from "@/lib/format"
import { useI18n } from "@/lib/i18n"
import type { Session } from "@/lib/types"
import { cn } from "@/lib/utils"
import { Code, Health, Hints, Output, Review, Steps, Todos, Work } from "./details"
import { STATE_STYLE, StateBadge } from "./state"
import { Hint } from "./hint"
import { useCentral } from "@/lib/central"

function useReason() {
  const { t } = useI18n()
  return (s: Session) =>
    t(`reason.${s.reason}`, { permission: s.prompt?.permission ?? "", limit: s.limitMs ? rough(s.limitMs) : "", detail: s.detail ?? "" })
}

function Project({ session }: Readonly<{ session: Session }>) {
  return (
    <Tooltip>
      <TooltipTrigger render={<span tabIndex={0} />} className="min-w-0 rounded-sm font-mono text-code text-muted-foreground outline-none [overflow-wrap:anywhere] focus-visible:ring-2 focus-visible:ring-ring">
        {session.project}
      </TooltipTrigger>
      <TooltipContent>{session.directory}</TooltipContent>
    </Tooltip>
  )
}

/** Jumps to this session's own figures and record of state changes. */
function SessionLinks({ session, history, footer = false }: Readonly<{ session: Session; history: boolean; footer?: boolean }>) {
  const { t } = useI18n()
  const central = useCentral()
  // A subagent has no entries of its own; its parent's cover it.
  const id = session.parentId ?? session.id
  return (
    <nav aria-label={t("links.label", { title: session.title || session.id })} className={cn("flex gap-4 text-xs text-muted-foreground", footer && "justify-end border-t border-border/70 pt-3")}>
      <a href={`#stats/${id}`} className={cn(buttonVariants({ variant: "quiet", size: "inline" }), "text-xs")}>
        <ChartColumnIcon aria-hidden className="size-3.5" />
        {t("links.stats")}
      </a>
      {history && (
        <a href={`#history/${id}`} className={cn(buttonVariants({ variant: "quiet", size: "inline" }), "text-xs")}>
          <HistoryIcon aria-hidden className="size-3.5" />
          {t("links.history")}
        </a>
      )}
      {!central && (
        <a href={`#replay/${id}`} className={cn(buttonVariants({ variant: "quiet", size: "inline" }), "text-xs")}>
          <RotateCcwIcon aria-hidden className="size-3.5" />
          {t("links.replay")}
        </a>
      )}
    </nav>
  )
}

/**
 * What the model server is doing while the session waits on it: reading the prompt (how much,
 * how fast), writing, or nothing at all for a while, which is the server, not the agent.
 */
function ModelProgressLine({ progress }: Readonly<{ progress: Session["modelProgress"] }>) {
  const { t, lang } = useI18n()
  if (!progress) return null
  const n = (value: number) => value.toLocaleString(lang)
  if (progress.phase === "idle") return <p className="text-sm text-stuck">{t("modelProgress.idle", { t: duration(progress.idleMs) })}</p>
  const parts =
    progress.phase === "reading"
      ? [t("modelProgress.reading", { n: n(progress.read) }), progress.cached > 0 && t("modelProgress.cached", { n: n(progress.cached) })]
      : [t("modelProgress.writing", { n: n(progress.written) })]
  if (progress.rate != null) parts.push(t("modelProgress.rate", { n: n(progress.rate) }))
  return <p className="text-sm tabular-nums text-muted-foreground">{parts.filter(Boolean).join(" · ")}</p>
}

/** The command or tool call in progress, with its output when it is a shell command. */
function Current({ session, now }: Readonly<{ session: Session; now: number }>) {
  const { t } = useI18n()
  const current = session.current
  if (!current?.summary) return null
  return (
    <div className="space-y-2 rounded-lg border border-border/80 bg-muted/40 px-3.5 py-2.5">
      <div className="flex items-baseline justify-between gap-3 text-xs text-muted-foreground">
        <span>{current.tool}</span>
        <span className="tabular-nums">{t("time.running", { t: duration(now - current.startedAt) })}</span>
      </div>
      {current.summary && <Code>{current.summary}</Code>}
      {current.tool === "bash" && current.output !== null && (
        <div className="border-t border-border/70 pt-2">
          <Output output={current.output} now={now} />
        </div>
      )}
    </div>
  )
}

function Subagents({ items, now }: Readonly<{ items: Session[]; now: number }>) {
  const { t } = useI18n()
  if (!items.length) return null
  return (
    <div className="space-y-1.5 border-t border-border/70 pt-2">
      <p className="text-xs text-muted-foreground">{t("subagents")}</p>
      {items.map(child => (
        <div key={child.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <StateBadge state={child.state} label={t(`state.${child.state}`)} className="h-5 text-xs" />
          <span className="min-w-0 break-words">{child.title || child.id}</span>
          <span className={cn("tabular-nums", STATE_STYLE[child.state].text)}>{duration(now - child.since)}</span>
        </div>
      ))}
    </div>
  )
}

/**
 * Something needs the user. The elapsed clock is the largest thing on the page: the
 * question this card answers is "how long has this been waiting on me?".
 */
export function AttentionCard({ session, subagents, now, history = false }: Readonly<{ session: Session; subagents: Session[]; now: number; history?: boolean }>) {
  const { t } = useI18n()
  const reason = useReason()
  const style = STATE_STYLE[session.state]

  return (
    <Card className={cn("relative gap-0 overflow-hidden py-0 ring-1", style.ring)}>
      <span aria-hidden className={cn("absolute inset-y-0 left-0 w-1", style.bar)} />
      <CardContent className="space-y-4 py-5 pr-5 pl-6">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <StateBadge state={session.state} label={t(`state.${session.state}`)} />
              <Project session={session} />
            </div>
            <h3 className="text-lg font-medium break-words">{session.title || session.id}</h3>
          </div>
          {/* Beside the title on a wide card; under it, lined up on the left, when the title wraps. */}
          <div className="sm:text-right">
            <p className={cn("font-light tabular-nums leading-none text-[clamp(2.25rem,6vw,3.25rem)]", style.text)} aria-label={t("time.for", { t: duration(now - session.since) })}>
              {clock(now - session.since)}
            </p>
            <p className="mt-1.5 text-xs text-muted-foreground">{t(`timer.${session.state}`)}</p>
          </div>
        </div>

        {session.prompt?.detail ? (
          <div className={cn("space-y-1 rounded-lg px-3.5 py-2.5", style.soft)}>
            <p className={cn("text-sm font-medium", style.text)}>{reason(session)}</p>
            <Code>{session.prompt.detail}</Code>
          </div>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{reason(session)}</p>
            <Current session={session} now={now} />
          </>
        )}

        {session.state !== "waiting" && session.health.lastError && (
          <div className="space-y-1 rounded-lg bg-error-soft/60 px-3.5 py-2.5">
            <p className="text-sm font-medium text-error">{t("health.lastError", { tool: session.health.lastError.tool })}</p>
            {session.health.lastError.text && <Code>{session.health.lastError.text}</Code>}
          </div>
        )}

        <Health session={session} now={now} showActivity />
        <Hints session={session} now={now} />
        <Subagents items={subagents} now={now} />
        <Work session={session} />
        <Review session={session} />
        <SessionLinks session={session} history={history} footer />
      </CardContent>
    </Card>
  )
}

/** Busy and fine: what it is doing right now and how far it has got. */
export function WorkingCard({ session, subagents, now, history = false }: Readonly<{ session: Session; subagents: Session[]; now: number; history?: boolean }>) {
  const { t } = useI18n()
  const reason = useReason()
  const { steps, todos } = session.progress
  const showSteps = steps.length > 1 || (steps.length === 1 && steps[0].status !== "running")

  return (
    <Card className="gap-0 py-0">
      <CardContent className="space-y-4 p-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <StateBadge state="working" label={t("state.working")} />
          <span className="tabular-nums text-sm text-working">{duration(now - session.since)}</span>
          <span className="ml-auto">
            <Project session={session} />
          </span>
        </div>
        <div className="space-y-0.5">
          <h3 className="text-base font-medium break-words">{session.title || session.id}</h3>
          <p className="text-sm text-muted-foreground">{reason(session)}</p>
          <ModelProgressLine progress={session.modelProgress} />
        </div>
        <Current session={session} now={now} />
        <Todos todos={todos} />
        {showSteps && <Steps steps={steps} now={now} />}
        <Health session={session} now={now} showActivity />
        <Hints session={session} now={now} />
        <Subagents items={subagents} now={now} />
        <Work session={session} />
        <Review session={session} />
        <SessionLinks session={session} history={history} footer />
      </CardContent>
    </Card>
  )
}

/** Finished or idle: one line, with the details folded away. */
export function QuietRow({ session, now, history = false }: Readonly<{ session: Session; now: number; history?: boolean }>) {
  const { t } = useI18n()
  const reason = useReason()
  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <StateBadge state={session.state} label={t(`state.${session.state}`)} className="h-5 text-xs" />
        <Hint label={session.title || session.id} onlyWhenCut className="min-w-48 flex-1 truncate text-sm">
          {session.title || session.id}
        </Hint>
        <span className="text-xs text-muted-foreground">{reason(session)}</span>
        <span className="tabular-nums text-xs text-muted-foreground">{t("time.ago", { t: rough(now - session.since) })}</span>
        <Project session={session} />
        <SessionLinks session={session} history={history} />
      </div>
      {/* A plan left part done: where it stopped is the first thing to know when coming back. */}
      {session.progress.todos && session.progress.todos.done < session.progress.todos.total && <Todos todos={session.progress.todos} />}
      {(session.review.total > 0 || session.work.warnProtected || (session.work.running?.items.length ?? 0) > 0) && (
        <div className="space-y-1">
          <Work session={session} />
          <Review session={session} />
        </div>
      )}
    </li>
  )
}
