import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { th } from "react-day-picker/locale"
import { enUS } from "react-day-picker/locale"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { I18nProvider } from "@/lib/i18n"
import { calendarLocale, ComparePicker } from "./day-picker"

// Saturday 19 December 2026, mid-morning: a 7-day period is the 13th to the 19th.
const NOW = new Date(2026, 11, 19, 10, 0, 0)

function show(props: Partial<Parameters<typeof ComparePicker>[0]> = {}) {
  const onChange = vi.fn()
  render(
    <I18nProvider>
      <ComparePicker value={null} onChange={onChange} days={7} changed={[]} {...props} />
    </I18nProvider>,
  )
  return onChange
}

const user = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
const open = async (u: ReturnType<typeof user>) => {
  await u.click(screen.getByRole("button", { name: "Compare before and after a day" }))
  return screen.getByRole("grid")
}
const day = (grid: HTMLElement, name: RegExp) => within(grid).getByRole("button", { name })

describe("ComparePicker", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(NOW)
  })
  afterEach(() => vi.useRealTimers())

  it("says there is no comparison, or the day it compares from", () => {
    show()
    expect(screen.getByRole("button", { name: "Compare before and after a day" })).toHaveTextContent("No comparison")
  })

  it("names the chosen day in the trigger", () => {
    show({ value: "2026-12-15" })
    const label = new Intl.DateTimeFormat("en", { weekday: "short", day: "numeric", month: "short" }).format(new Date(2026, 11, 15, 12))
    expect(screen.getByRole("button", { name: "Compare before and after a day" })).toHaveTextContent(`Compare from ${label}`)
  })

  it("offers only the days a period can be split at: not its first day, not the future", async () => {
    show()
    const grid = await open(user())
    expect(day(grid, /December 13, 2026/)).toBeDisabled()
    expect(day(grid, /December 20, 2026/)).toBeDisabled()
    expect(day(grid, /December 14, 2026/)).toBeEnabled()
    expect(day(grid, /December 19, 2026/)).toBeEnabled()
  })

  it("marks a day OpenCode's settings changed on, in words", async () => {
    show({ changed: ["2026-12-16"] })
    const grid = await open(user())
    expect(day(grid, /December 16, 2026/)).toHaveAccessibleName(/settings changed/)
    expect(day(grid, /December 17, 2026/)).not.toHaveAccessibleName(/settings changed/)
  })

  it("gives the chosen day as YYYY-MM-DD", async () => {
    const onChange = show()
    const u = user()
    await u.click(day(await open(u), /December 15, 2026/))
    expect(onChange).toHaveBeenCalledWith("2026-12-15")
  })

  it("turns the comparison off", async () => {
    const onChange = show({ value: "2026-12-15" })
    const u = user()
    await open(u)
    await u.click(screen.getByRole("button", { name: "No comparison" }))
    expect(onChange).toHaveBeenCalledWith(null)
  })
})

describe("calendarLocale", () => {
  it("is Thai on the Thai page, English otherwise", () => {
    expect(calendarLocale("th")).toBe(th)
    expect(calendarLocale("en")).toBe(enUS)
  })
})
