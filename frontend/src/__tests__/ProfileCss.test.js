import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const profileCssPath = resolve(dirname(fileURLToPath(import.meta.url)), "../pages/Profile.css")
const profileCss = readFileSync(profileCssPath, "utf8")
const appCss = readFileSync(resolve(dirname(profileCssPath), "../App.css"), "utf8")

function blockFor(source, token) {
  const start = source.indexOf(token)
  expect(start).toBeGreaterThanOrEqual(0)

  const open = source.indexOf("{", start)
  expect(open).toBeGreaterThanOrEqual(0)

  let depth = 0
  for (let index = open; index < source.length; index += 1) {
    const character = source[index]
    if (character === "{") {
      depth += 1
    } else if (character === "}") {
      depth -= 1
      if (depth === 0) {
        return source.slice(open + 1, index)
      }
    }
  }

  throw new Error(`Unable to find CSS block for ${token}`)
}

describe("Profile bot metrics CSS", () => {
  it("keeps user metrics flat with aligned values and theme boundaries", () => {
    const metricsCardRule = blockFor(profileCss, ".profile-card--user-metrics")
    expect(metricsCardRule).toMatch(/border-color:\s*color-mix/)
    expect(metricsCardRule).toMatch(/box-shadow:\s*none;/)

    const metricsTileRule = blockFor(profileCss, ".profile-card--user-metrics .profile-stats-grid > div")
    expect(metricsTileRule).toMatch(/display:\s*grid;/)
    expect(metricsTileRule).toMatch(/grid-template-rows:\s*auto 1fr;/)
    expect(metricsTileRule).toMatch(/background:\s*transparent;/)
    expect(metricsTileRule).toMatch(/border-top:\s*1px solid var\(--border\);/)
    expect(metricsTileRule).not.toMatch(/--metric-accent/)

    const metricsLabelRule = blockFor(profileCss, ".profile-card--user-metrics .profile-stats-grid dt")
    expect(metricsLabelRule).toMatch(/letter-spacing:\s*0;/)

    const metricsValueRule = blockFor(profileCss, ".profile-card--user-metrics .profile-stats-grid dd")
    expect(metricsValueRule).toMatch(/align-self:\s*end;/)
    expect(profileCss).not.toMatch(/\.profile-metric-tile--/)
    expect(profileCss).not.toMatch(/\.profile-card--user-metrics \.profile-stats-grid > div::before/)

    expect(profileCss).toMatch(/\n\.profile-bot-row-link\s*\{\s*font-weight:\s*400;/)
    expect(profileCss).not.toMatch(/text-decoration(?:-line)?:\s*none;/)
  })

  it("keeps profile accents full width without widening or clipping section content", () => {
    expect(blockFor(profileCss, ".profile-card--accent {")).toContain("var(--lobby-open-bg)")
    const paint = blockFor(profileCss, ".profile-card--accent::before {")
    expect(paint).toContain("inset: 0 0 -1rem;")
    expect(paint).toContain("box-shadow: 0 0 0 100vmax var(--profile-section-bg)")
    expect(paint).toContain("clip-path: inset(0 -100vmax)")
    expect(paint).toContain("pointer-events: none")
    expect(paint).not.toContain("100vw")
    expect(blockFor(profileCss, ".profile-page > .profile-card--accent:last-of-type::before {")).toContain("bottom: 0")
    expect(blockFor(profileCss, ".profile-tier-card__link::after {")).toContain("inset: 0")
    expect(blockFor(profileCss, ".profile-tier-card__body {")).not.toContain("pointer-events: none")
  })

  it("gives both Elo selectors the Lobby and Review button styles", () => {
    const normal = blockFor(appCss, ".elo-chart__track-pill,")
    expect(normal).toBe(blockFor(appCss, ".lobby-tabs button,"))
    expect(normal).toBe(blockFor(appCss, ".review-page__segmented-pill {"))
    expect(normal).toContain("min-height: 44px")
    expect(normal).toContain("background: var(--surface)")
    expect(normal).toContain("color: var(--text)")
    const selected = blockFor(appCss, '.elo-chart__track-pill[aria-selected="true"]')
    expect(selected).toBe(blockFor(appCss, '.lobby-tabs [aria-pressed="true"]'))
    expect(selected).toContain("background: var(--accent)")
    expect(selected).toContain("color: var(--on-accent)")
    expect(selected).toContain("border-color: var(--accent)")
  })

  it("keeps each Elo selector in one row with equal segments and space below Arena totals", () => {
    const group = blockFor(appCss, ".elo-chart__track-toggle {")
    expect(group).toContain("display: grid")
    expect(group).toContain("grid-auto-flow: column")
    expect(group).toContain("grid-auto-columns: minmax(0, 1fr)")
    expect(group).toContain("width: min(100%, 25rem)")
    expect(group).not.toMatch(/(?:gap|border|padding):/)
    expect(blockFor(appCss, ".elo-chart__track-pill {")).toContain("padding-inline: 0.125rem")
    expect(blockFor(profileCss, ".profile-card > p + .elo-chart__track-toggle {")).toContain("margin-top: 1rem")
  })

  it("lets color split labels wrap as whole words", () => {
    const colorSplitRule = blockFor(profileCss, ".profile-bot-mini-list > div")
    expect(colorSplitRule).toMatch(/display:\s*flex;/)
    expect(colorSplitRule).toMatch(/flex-wrap:\s*wrap;/)
    expect(colorSplitRule).toMatch(/justify-content:\s*space-between;/)
    expect(colorSplitRule).not.toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\) auto;/)

    const colorSplitLabelRule = blockFor(profileCss, ".profile-bot-mini-list dt {")
    expect(colorSplitLabelRule).toMatch(/flex:\s*0 0 auto;/)
    expect(colorSplitLabelRule).toMatch(/overflow-wrap:\s*normal;/)
  })

  it("keeps mobile opponent and ruleset rows compact", () => {
    const rowRule = blockFor(profileCss, ".profile-bot-row-list li")
    expect(rowRule).toMatch(/display:\s*grid;/)
    expect(rowRule).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\) auto;/)
    expect(rowRule).not.toMatch(/flex-direction:\s*column/)
    expect(rowRule).not.toMatch(/justify-content:\s*space-between/)

    const mobileRule = blockFor(profileCss, "@media (max-width: 700px)")
    const mobileRowRule = blockFor(mobileRule, ".profile-bot-row-list li")
    expect(mobileRowRule).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\) auto;/)
    expect(mobileRowRule).not.toMatch(/flex-direction:\s*column/)
    expect(mobileRowRule).not.toMatch(/justify-content:\s*space-between/)
  })
})
