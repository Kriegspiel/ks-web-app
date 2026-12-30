import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

describe("GamePage CSS", () => {
  it("keeps the signed-in line evenly spaced between the title and board area", () => {
    const css = readFileSync(resolve(process.cwd(), "src/pages/GamePage.css"), "utf8")

    expect(css).toContain("--game-page-header-spacing: 0.85rem;")
    expect(css).toContain("gap: var(--game-page-header-spacing);")
    expect(css).toContain("margin-bottom: var(--game-page-header-spacing);")
    expect(css).toContain(".game-page__title-block h1")
    expect(css).toContain("margin: 0;")
  })

  it("keeps the board card balanced with the referee panel", () => {
    const css = readFileSync(resolve(process.cwd(), "src/pages/GamePage.css"), "utf8")

    expect(css).toContain("--game-board-card-max-width: calc(38rem + 2.7rem);")
    expect(css).toContain("grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);")
    expect(css).toContain("max-width: var(--game-board-card-max-width);")
    expect(css).toContain("min-width: 0;")
    expect(css).toContain("@media (max-width: 900px)")
    expect(css).toContain("justify-self: stretch;")
  })

  it("stacks current referee messages with aligned arrows, circles and wrapping text", () => {
    const css = readFileSync(resolve(process.cwd(), "src/pages/GamePage.css"), "utf8")

    expect(css).toContain(".game-referee-latest__value--timeline")
    expect(css).toContain("grid-template-columns: 1rem 1.75rem minmax(0, 1fr);")
    expect(css).toContain("border-radius: 50%;")
    expect(css).toContain("overflow-wrap: anywhere;")
  })

  it("styles the game status code as an explicit copy control", () => {
    const css = readFileSync(resolve(process.cwd(), "src/pages/GamePage.css"), "utf8")

    expect(css).toContain(".game-status-card__copy-row")
    const shared = readFileSync(resolve(process.cwd(), "src/components/CopyCode.css"), "utf8")
    expect(shared).toContain("button.copy-code:hover,\nbutton.copy-code:focus-visible")
    const button = shared.match(/button\.copy-code\s*\{([^}]+)\}/)[1]
    expect(button).toContain("min-height: 44px;")
    expect(button).toContain("grid-template: 1.375rem / auto 1.375rem;")
    expect(button).toContain("font: 500 0.75rem/")
    expect(button).toContain("color: var(--muted);")
    expect(shared).toContain("button.copy-code:focus-visible::before")
    expect(shared).toContain('button.copy-code:has(> [role="status"])')
    expect(shared).toContain('button.copy-code:has(> [role="alert"])')
    expect(shared).toContain("ui-monospace")
    expect(shared).toContain("white-space: nowrap;")
  })
})
