// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

// The page is built from the shadcn components in components/ui only: one look, one keyboard and focus
// behaviour, one set of spacing. This lists the hand-made elements that would bypass them.
const root = fileURLToPath(new URL("..", import.meta.url))

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const path = join(dir, e.name)
    if (e.isDirectory()) return files(path)
    return e.name.endsWith(".tsx") && !e.name.endsWith(".test.tsx") ? [path] : []
  })
}

const sources = [...files(join(root, "app")), ...files(join(root, "components", "monitor"))].map(path => ({
  name: relative(root, path).replaceAll("\\", "/"),
  text: readFileSync(path, "utf8"),
}))

// Allowed on purpose, with the reason.
const ALLOWED: { file: string; text: string }[] = [
  // The replay timeline is a drawing (turns, tool calls and a playhead on one track), not a progress bar.
  { file: "components/monitor/replay.tsx", text: "relative h-2.5 rounded-full bg-muted" },
]

function using(pattern: RegExp): string[] {
  return sources
    .filter(({ name, text }) => {
      const kept = ALLOWED.filter(a => a.file === name).reduce((t, a) => t.replaceAll(a.text, ""), text)
      return pattern.test(kept)
    })
    .map(s => s.name)
}

describe("only shadcn elements outside components/ui", () => {
  it.each([
    ["native select", /<select\b/],
    ["native input", /<input\b/],
    ["native table", /<table\b/],
    ["native button", /<button\b/],
    ["native label", /<label\b/],
    ["native link (one styled by buttonVariants is shadcn)", /<a\s(?![^>]*className=\{(?:cn\()?buttonVariants)/],
    ["recharts without ChartContainer", /<ResponsiveContainer\b|from "recharts"[\s\S]*<Tooltip\b/],
    ["hand-made pill", /rounded-full (border|bg-)[^"]*\bpx-1/],
    ["hand-made bar", /rounded-full bg-muted/],
  ])("%s", (_, pattern) => {
    expect(using(pattern)).toEqual([])
  })
})
