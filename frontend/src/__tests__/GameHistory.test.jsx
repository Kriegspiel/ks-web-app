import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter, Route, Routes, useLocation } from "react-router"
import GameHistoryPage, { __gameHistoryInternals as h } from "../pages/GameHistory"

const mockApi = vi.hoisted(() => ({
  userApi: {
    getProfile: vi.fn(),
    getGameHistory: vi.fn(),
    getGameHistoryFilterOptions: vi.fn(),
  },
}))

vi.mock("../services/api", () => mockApi)
afterEach(() => cleanup())

beforeEach(() => {
  mockApi.userApi.getProfile.mockReset()
  mockApi.userApi.getProfile.mockResolvedValue({})
  mockApi.userApi.getGameHistory.mockReset()
  mockApi.userApi.getGameHistoryFilterOptions.mockReset()
  mockApi.userApi.getGameHistoryFilterOptions.mockResolvedValue({ filter_options: {} })
})

function LocationProbe() {
  const location = useLocation()
  return <div data-testid="location">{location.pathname}{location.search}</div>
}

function renderHistory(path = "/user/fil/games") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <LocationProbe />
      <Routes>
        <Route path="/user/:username/games" element={<GameHistoryPage />} />
        <Route path="/game/:gameRef/review" element={<div>Review opened</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

function historyRows() {
  return screen.getAllByRole("row").slice(1)
}

function filterCheckbox(menu, label) {
  const labelElement = within(menu).getByText(label).closest("label")
  expect(labelElement).toBeTruthy()
  const checkbox = labelElement.querySelector('input[type="checkbox"]')
  expect(checkbox).toBeTruthy()
  return checkbox
}

const DEFAULT_SORT = { key: "played_at", direction: "desc" }
const DEFAULT_FILTERS = { rule_set: [], color: [], opponent: [], result: [], reason: [] }

function expectedHistoryOptions({ sort = DEFAULT_SORT, filters = {} } = {}) {
  return {
    sort,
    filters: { ...DEFAULT_FILTERS, ...filters },
    includeFilterOptions: false,
  }
}

describe("GameHistoryPage", () => {
  it("canonicalizes_a_legacy_history_heading_and_back_link_without_losing_filters_or_reviews", async () => {
    mockApi.userApi.getProfile.mockResolvedValueOnce({ username: "llm_gpt_sol" })
    mockApi.userApi.getGameHistory.mockResolvedValueOnce({
      games: [{ game_code: "OLD123", opponent: "amy", result: "win" }],
      pagination: { page: 1, pages: 1, total: 1 },
    })
    renderHistory("/user/llm_gpt56_sol/games?result=win")

    await screen.findByRole("heading", { name: "llm_gpt_sol's game history" })
    expect(screen.getByRole("link", { name: "Back to user" })).toHaveAttribute("href", "/user/llm_gpt_sol")
    expect(mockApi.userApi.getProfile).toHaveBeenCalledWith("llm_gpt56_sol")
    expect(mockApi.userApi.getGameHistory).toHaveBeenCalledWith("llm_gpt56_sol", 1, 100, expectedHistoryOptions({ filters: { result: ["win"] } }))
    expect(screen.getByTestId("location")).toHaveTextContent("/user/llm_gpt56_sol/games?result=win")
    fireEvent.click((await screen.findByRole("link", { name: "amy" })).closest("tr"))
    expect(await screen.findByText("Review opened")).toBeInTheDocument()
    expect(screen.getByTestId("location")).toHaveTextContent("/game/OLD123/review")
  })

  it("keeps_history_available_if_optional_profile_metadata_fails", async () => {
    mockApi.userApi.getProfile.mockRejectedValueOnce(new Error("Profile lookup unavailable"))
    mockApi.userApi.getGameHistory.mockResolvedValueOnce({ games: [], pagination: { page: 1, pages: 0, total: 0 } })
    renderHistory("/user/legacy_bot/games")

    await screen.findByText("No games found on this page.")
    expect(screen.getByRole("heading", { name: "legacy_bot's game history" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Back to user" })).toHaveAttribute("href", "/user/legacy_bot")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("covers_game_history_helper_fallbacks", () => {
    const params = new URLSearchParams("sort=unknown&dir=sideways&opponent=bot%3Arandobot,human%3Aamy")

    expect(h.defaultSortDirection("played_at")).toBe("desc")
    expect(h.defaultSortDirection("result")).toBe("asc")
    expect(h.parseSort(params)).toEqual(DEFAULT_SORT)
    expect(h.parseSort(new URLSearchParams("sort=result&dir=sideways"))).toEqual({ key: "result", direction: "asc" })
    expect(h.parseSort(new URLSearchParams("sort=none"))).toBeNull()
    expect(h.parseFilterValues(params, "opponent")).toEqual(["randobot", "amy"])
    expect(h.opponentFilterLabel("bot:randobot")).toBe("randobot (bot)")
    expect(h.opponentFilterLabel("bot:*")).toBe("All bots")
    expect(h.opponentGroupFilterValueForOpponentValue("randobot", "Bots")).toBe("bot:*")
    expect(h.opponentGroupFilterValueForOpponentValue("human:amy")).toBe("human:*")
    expect(h.reviewPath({})).toBe("")
    expect(h.selectedFilterCount({ result: ["win"], reason: null })).toBe(1)

    const opponentConfig = h.FILTER_CONFIGS.find((config) => config.key === "opponent")
    const opponentOptions = h.buildFilterOptions(
      [{ value: "bot:randobot", label: "", group: "" }, "human:amy"],
      opponentConfig,
      ["bot:*", "human:zoe"],
    )
    expect(opponentOptions.map((option) => option.value)).toEqual(expect.arrayContaining(["randobot", "amy", "human:zoe"]))
    expect(h.buildFilterOptions([], opponentConfig, ["bot:queued"])).toEqual([
      { value: "bot:queued", label: "queued (bot)", group: "Bots" },
    ])
    const grouped = h.filterMenuGroups(opponentConfig, [], ["bot:*"])
    expect(grouped).toEqual(expect.arrayContaining([{ label: "Bots", options: [] }]))

    const row = { rule_variant: "", play_as: "", opponent: "randobot", opponent_role: "bot", result: "", reason: "too_many_reversible_moves", turn_count: "bad", move_count: 5, played_at: null }
    expect(h.SORT_COLUMNS.map((column) => column.value(row))).toEqual(["—", "—", "randobot (bot)", "—", "too many reversible moves", 3, null])
  })

  it("keeps_the_sticky_header_mask_from_covering_the_first_history_row", () => {
    const css = readFileSync(resolve(process.cwd(), "src/pages/GameHistory.css"), "utf8")

    expect(css).toContain("background: color-mix(in srgb, var(--surface-strong) 94%, var(--surface) 6%);")
    expect(css).toContain("body:has(.history-page) .app-header {\n  background: var(--bg);\n}")
    expect(css).toContain(".history-table-wrap {\n  overflow: visible;")
    expect(css).not.toContain(".history-table-wrap::before")
    expect(css).not.toContain("margin-bottom: calc(var(--history-sticky-header-offset) * -1);")
    expect(css).toContain("border-collapse: separate;")
    expect(css).toContain(".history-table {\n  width: 100%;\n  min-width: 62rem;\n  border-collapse: separate;\n  border-spacing: 0;\n  overflow: visible;\n}")
    expect(css).toContain(".history-table thead th {\n  position: sticky;\n  top: var(--app-header-height, 4.1rem);")
    expect(css).toContain("top: var(--app-header-height, 4.1rem);")
    expect(css).not.toContain("--history-sticky-header-offset:")
    expect(css).toContain("z-index: 3;")
    expect(css).not.toContain("overflow-y: auto;")
    expect(css).not.toContain("overflow-x: auto;")
    expect(css).not.toContain("max-height: min(72vh, 46rem);")
    expect(css).toContain(".history-sort-toggle--asc")
    expect(css).toContain(".history-sort-toggle--desc")
    expect(css).toContain(".history-sort-toggle--none")
    expect(css).toContain(".history-page-size-control")
    expect(css).toContain("position: fixed;")
    expect(css).toContain("color: var(--text);")
    expect(css).not.toContain("background: rgba(248, 250, 252, 0.92);")
    expect(css).not.toContain("border-bottom: 1px solid #e5eaf2;")
  })

  it("renders_rows_without_a_dedicated_review_column", async () => {
    mockApi.userApi.getGameHistory.mockResolvedValueOnce({
      games: [{ game_id: "g-20", game_code: "A7K2M9", rule_variant: "berkeley_any", opponent: "amy", opponent_role: "bot", play_as: "white", result: "win", reason: "checkmate", move_count: 22, turn_count: 10, played_at: "2026-01-02T00:00:00Z" }],
      pagination: { page: 1, pages: 2, total: 121 },
    })

    renderHistory()

    expect(await screen.findByRole("link", { name: "Back to user" })).toHaveAttribute("href", "/user/fil")
    expect(await screen.findByRole("link", { name: "amy (bot)" })).toHaveAttribute("href", "/user/amy")
    const stamp = screen.getByText("2026-01-02 00:00:00 UTC", { selector: "time" })
    fireEvent.click(stamp.querySelector("span"))
    fireEvent.keyDown(stamp, { key: "Enter" })
    expect(screen.getByRole("tooltip")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "win" })).toHaveAttribute("href", "/game/A7K2M9/review")
    expect(screen.getByText("Berkeley + Any")).toBeInTheDocument()
    expect(screen.queryByRole("columnheader", { name: /Review/ })).not.toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Open" })).not.toBeInTheDocument()
    expect(screen.getByText("10")).toBeInTheDocument()
    expect(screen.getByText(/Page 1 of 2/)).toBeInTheDocument()
  })

  it("sorts_by_date_and_time_descending_by_default", async () => {
    mockApi.userApi.getGameHistory.mockResolvedValueOnce({
      games: [
        { game_id: "g-new", game_code: "NEW001", rule_variant: "cincinnati", opponent: "new", opponent_role: "user", play_as: "black", result: "win", reason: "checkmate", turn_count: 5, played_at: "2026-01-03T00:00:00Z" },
        { game_id: "g-mid", game_code: "MID001", rule_variant: "wild16", opponent: "middle", opponent_role: "bot", play_as: "white", result: "draw", reason: "stalemate", turn_count: 10, played_at: "2026-01-02T00:00:00Z" },
        { game_id: "g-old", game_code: "OLD001", rule_variant: "berkeley", opponent: "old", opponent_role: "user", play_as: "white", result: "loss", reason: "timeout", turn_count: 8, played_at: "2026-01-01T00:00:00Z" },
      ],
      pagination: { page: 1, pages: 1, total: 3 },
    })

    renderHistory()

    expect(await screen.findByRole("columnheader", { name: /Date and time/ })).toHaveAttribute("aria-sort", "descending")
    const dateSortButton = screen.getByRole("button", { name: "Sort Date and time" })
    expect(dateSortButton).toHaveClass("history-sort-toggle--desc")
    expect(dateSortButton.querySelectorAll(".history-sort-toggle__triangle")).toHaveLength(1)
    const inactiveSortButton = screen.getByRole("button", { name: "Sort Turns" })
    expect(inactiveSortButton).toHaveClass("history-sort-toggle--none")
    expect(inactiveSortButton.querySelectorAll(".history-sort-toggle__triangle")).toHaveLength(2)
    expect(historyRows().map((row) => within(row).getAllByRole("cell")[2].textContent)).toEqual(["new", "middle (bot)", "old"])
  })

  it("makes_each_history_column_sortable_from_the_header", async () => {
    const lowTurnsGame = { game_id: "g-low", game_code: "LOW001", rule_variant: "berkeley", opponent: "low", opponent_role: "user", play_as: "white", result: "loss", reason: "timeout", turn_count: 2, played_at: "2026-01-01T00:00:00Z" }
    const highTurnsGame = { game_id: "g-high", game_code: "HIGH01", rule_variant: "wild16", opponent: "high", opponent_role: "bot", play_as: "black", result: "win", reason: "checkmate", turn_count: 9, played_at: "2026-01-02T00:00:00Z" }
    mockApi.userApi.getGameHistory
      .mockResolvedValueOnce({ games: [lowTurnsGame, highTurnsGame], pagination: { page: 1, pages: 1, total: 2 } })
      .mockResolvedValueOnce({ games: [lowTurnsGame, highTurnsGame], pagination: { page: 1, pages: 1, total: 2 } })
      .mockResolvedValueOnce({ games: [highTurnsGame, lowTurnsGame], pagination: { page: 1, pages: 1, total: 2 } })
      .mockResolvedValueOnce({ games: [lowTurnsGame, highTurnsGame], pagination: { page: 1, pages: 1, total: 2 } })

    renderHistory()

    for (const label of ["Rule set", "Color", "Opponent", "Result", "Reason", "Turns", "Date and time"]) {
      expect(await screen.findByRole("button", { name: `Sort ${label}` })).toBeInTheDocument()
    }
    expect(screen.queryByRole("button", { name: "Sort Review" })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Sort Turns" }))
    await waitFor(() => expect(mockApi.userApi.getGameHistory).toHaveBeenNthCalledWith(
      2,
      "fil",
      1,
      100,
      expectedHistoryOptions({ sort: { key: "turns", direction: "asc" } }),
    ))
    expect(screen.getByRole("columnheader", { name: /Turns/ })).toHaveAttribute("aria-sort", "ascending")
    await waitFor(() => expect(historyRows().map((row) => within(row).getAllByRole("cell")[5].textContent)).toEqual(["2", "9"]))
    expect(screen.getByTestId("location")).toHaveTextContent("sort=turns")
    expect(screen.getByTestId("location")).toHaveTextContent("dir=asc")

    fireEvent.click(screen.getByRole("button", { name: "Sort Turns" }))
    await waitFor(() => expect(mockApi.userApi.getGameHistory).toHaveBeenNthCalledWith(
      3,
      "fil",
      1,
      100,
      expectedHistoryOptions({ sort: { key: "turns", direction: "desc" } }),
    ))
    expect(screen.getByRole("columnheader", { name: /Turns/ })).toHaveAttribute("aria-sort", "descending")
    await waitFor(() => expect(historyRows().map((row) => within(row).getAllByRole("cell")[5].textContent)).toEqual(["9", "2"]))
    expect(screen.getByTestId("location")).toHaveTextContent("dir=desc")

    fireEvent.click(screen.getByRole("button", { name: "Sort Turns" }))
    await waitFor(() => expect(mockApi.userApi.getGameHistory).toHaveBeenNthCalledWith(
      4,
      "fil",
      1,
      100,
      expectedHistoryOptions({ sort: null }),
    ))
    expect(screen.getByRole("columnheader", { name: /Turns/ })).toHaveAttribute("aria-sort", "none")
    await waitFor(() => expect(historyRows().map((row) => within(row).getAllByRole("cell")[5].textContent)).toEqual(["2", "9"]))
    expect(screen.getByTestId("location")).toHaveTextContent("sort=none")
  })

  it("opens_header_filter_menus_and_groups_multi_select_opponents", async () => {
    const bobGame = { game_id: "g-human", game_code: "HUM001", rule_variant: "berkeley", opponent: "bob", opponent_role: "user", play_as: "white", result: "win", reason: "checkmate", turn_count: 6, played_at: "2026-01-04T00:00:00Z" }
    const randobotGame = { game_id: "g-bot", game_code: "BOT001", rule_variant: "berkeley_any", opponent: "randobot", opponent_role: "bot", play_as: "black", result: "loss", reason: "timeout", turn_count: 8, played_at: "2026-01-03T00:00:00Z" }
    const claireGame = { game_id: "g-other", game_code: "OTH001", rule_variant: "wild16", opponent: "claire", opponent_role: "user", play_as: "white", result: "draw", reason: "stalemate", turn_count: 10, played_at: "2026-01-02T00:00:00Z" }
    const filterOptions = {
      opponent: [
        { value: "bob", label: "bob", group: "Humans" },
        { value: "claire", label: "claire", group: "Humans" },
        { value: "randobot", label: "randobot (bot)", group: "Bots" },
      ],
    }
    mockApi.userApi.getGameHistoryFilterOptions.mockResolvedValueOnce({ filter_options: filterOptions })
    mockApi.userApi.getGameHistory
      .mockResolvedValueOnce({ games: [bobGame, randobotGame, claireGame], pagination: { page: 1, pages: 1, total: 3 } })
      .mockResolvedValueOnce({ games: [bobGame], pagination: { page: 1, pages: 1, total: 1 } })
      .mockResolvedValueOnce({ games: [bobGame, randobotGame], pagination: { page: 1, pages: 1, total: 2 } })
      .mockResolvedValueOnce({ games: [bobGame, randobotGame, claireGame], pagination: { page: 1, pages: 1, total: 3 } })

    renderHistory()

    for (const label of ["Rule set", "Color", "Opponent", "Result", "Reason"]) {
      expect(await screen.findByRole("button", { name: label })).toBeInTheDocument()
    }

    fireEvent.click(screen.getByRole("button", { name: "Opponent" }))
    const opponentMenu = await screen.findByRole("menu")
    expect(opponentMenu.parentElement).toBe(document.body)
    await within(opponentMenu).findByText("Humans")
    expect(mockApi.userApi.getGameHistoryFilterOptions).toHaveBeenCalledWith("fil")
    expect(within(opponentMenu).getAllByText(/Humans|Bots/).map((node) => node.textContent)).toEqual(["Humans", "Bots"])

    fireEvent.click(filterCheckbox(opponentMenu, "bob"))
    await waitFor(() => expect(mockApi.userApi.getGameHistory).toHaveBeenNthCalledWith(
      2,
      "fil",
      1,
      100,
      expectedHistoryOptions({ filters: { opponent: ["bob"] } }),
    ))
    expect(historyRows()).toHaveLength(1)
    expect(within(historyRows()[0]).getByRole("link", { name: "bob" })).toBeInTheDocument()
    expect(screen.getByTestId("location")).toHaveTextContent("opponent=bob")

    const updatedOpponentMenu = await screen.findByRole("menu")
    fireEvent.click(filterCheckbox(updatedOpponentMenu, "randobot (bot)"))
    await waitFor(() => expect(mockApi.userApi.getGameHistory).toHaveBeenNthCalledWith(
      3,
      "fil",
      1,
      100,
      expectedHistoryOptions({ filters: { opponent: ["bob", "randobot"] } }),
    ))
    expect(historyRows()).toHaveLength(2)
    expect(within(historyRows()[0]).getByRole("link", { name: "bob" })).toBeInTheDocument()
    expect(within(historyRows()[1]).getByRole("link", { name: "randobot (bot)" })).toBeInTheDocument()
    expect(screen.getByTestId("location")).toHaveTextContent("randobot")

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }))
    await waitFor(() => expect(mockApi.userApi.getGameHistory).toHaveBeenNthCalledWith(
      4,
      "fil",
      1,
      100,
      expectedHistoryOptions(),
    ))
    expect(historyRows()).toHaveLength(3)
  })

  it("lets_the_opponent_filter_select_all_humans_or_all_bots", async () => {
    const bobGame = { game_id: "g-human", game_code: "HUM001", rule_variant: "berkeley", opponent: "bob", opponent_role: "user", play_as: "white", result: "win", reason: "checkmate", turn_count: 6, played_at: "2026-01-04T00:00:00Z" }
    const claireGame = { game_id: "g-other", game_code: "OTH001", rule_variant: "wild16", opponent: "claire", opponent_role: "user", play_as: "white", result: "draw", reason: "stalemate", turn_count: 10, played_at: "2026-01-02T00:00:00Z" }
    const randobotGame = { game_id: "g-bot", game_code: "BOT001", rule_variant: "berkeley_any", opponent: "randobot", opponent_role: "bot", play_as: "black", result: "loss", reason: "timeout", turn_count: 8, played_at: "2026-01-03T00:00:00Z" }
    mockApi.userApi.getGameHistoryFilterOptions.mockResolvedValueOnce({
      filter_options: {
        opponent: [
          { value: "bob", label: "bob", group: "Humans" },
          { value: "claire", label: "claire", group: "Humans" },
          { value: "randobot", label: "randobot (bot)", group: "Bots" },
        ],
      },
    })
    mockApi.userApi.getGameHistory
      .mockResolvedValueOnce({ games: [bobGame, randobotGame, claireGame], pagination: { page: 1, pages: 1, total: 3 } })
      .mockResolvedValueOnce({ games: [randobotGame], pagination: { page: 1, pages: 1, total: 1 } })
      .mockResolvedValueOnce({ games: [bobGame, randobotGame, claireGame], pagination: { page: 1, pages: 1, total: 3 } })
      .mockResolvedValueOnce({ games: [bobGame, claireGame], pagination: { page: 1, pages: 1, total: 2 } })
      .mockResolvedValueOnce({ games: [bobGame, randobotGame, claireGame], pagination: { page: 1, pages: 1, total: 3 } })

    renderHistory()

    fireEvent.click(await screen.findByRole("button", { name: "Opponent" }))
    const opponentMenu = await screen.findByRole("menu")
    expect(filterCheckbox(opponentMenu, "All humans")).toBeInTheDocument()
    expect(filterCheckbox(opponentMenu, "All bots")).toBeInTheDocument()

    fireEvent.click(filterCheckbox(opponentMenu, "All bots"))
    await waitFor(() => expect(mockApi.userApi.getGameHistory).toHaveBeenNthCalledWith(
      2,
      "fil",
      1,
      100,
      expectedHistoryOptions({ filters: { opponent: ["bot:*"] } }),
    ))
    expect(screen.getByTestId("location")).toHaveTextContent("opponent=bot%3A*")
    const allBotsMenu = await screen.findByRole("menu")
    expect(filterCheckbox(allBotsMenu, "All bots")).toBeChecked()
    expect(filterCheckbox(allBotsMenu, "randobot (bot)")).toBeDisabled()
    expect(historyRows()).toHaveLength(1)

    fireEvent.click(filterCheckbox(allBotsMenu, "All bots"))
    await waitFor(() => expect(mockApi.userApi.getGameHistory).toHaveBeenNthCalledWith(
      3,
      "fil",
      1,
      100,
      expectedHistoryOptions(),
    ))

    const clearedOpponentMenu = await screen.findByRole("menu")
    fireEvent.click(filterCheckbox(clearedOpponentMenu, "All humans"))
    await waitFor(() => expect(mockApi.userApi.getGameHistory).toHaveBeenNthCalledWith(
      4,
      "fil",
      1,
      100,
      expectedHistoryOptions({ filters: { opponent: ["human:*"] } }),
    ))
    expect(historyRows()).toHaveLength(2)
    expect(within(historyRows()[0]).getByRole("link", { name: "bob" })).toBeInTheDocument()
    expect(within(historyRows()[1]).getByRole("link", { name: "claire" })).toBeInTheDocument()

    const allHumansMenu = await screen.findByRole("menu")
    fireEvent.click(filterCheckbox(allHumansMenu, "randobot (bot)"))
    await waitFor(() => expect(mockApi.userApi.getGameHistory).toHaveBeenNthCalledWith(
      5,
      "fil",
      1,
      100,
      expectedHistoryOptions({ filters: { opponent: ["human:*", "randobot"] } }),
    ))
    expect(screen.getByTestId("location")).toHaveTextContent("human%3A*")
    expect(screen.getByTestId("location")).toHaveTextContent("randobot")
  })

  it("shows_filtered_pagination_for_single_match_filters", async () => {
    const lgyanfGame = { game_id: "g-human", game_code: "HUM001", rule_variant: "berkeley", opponent: "lgyanf", opponent_role: "user", play_as: "white", result: "loss", reason: "checkmate", turn_count: 6, played_at: "2026-01-04T00:00:00Z" }
    const randobotGame = { game_id: "g-bot", game_code: "BOT001", rule_variant: "berkeley_any", opponent: "randobot", opponent_role: "bot", play_as: "black", result: "win", reason: "timeout", turn_count: 8, played_at: "2026-01-03T00:00:00Z" }
    const filterOptions = {
      opponent: [
        { value: "lgyanf", label: "lgyanf", group: "Humans" },
        { value: "randobot", label: "randobot (bot)", group: "Bots" },
      ],
    }
    mockApi.userApi.getGameHistoryFilterOptions.mockResolvedValueOnce({ filter_options: filterOptions })
    mockApi.userApi.getGameHistory
      .mockResolvedValueOnce({ games: [lgyanfGame, randobotGame], pagination: { page: 1, pages: 2, total: 121 } })
      .mockResolvedValueOnce({ games: [lgyanfGame], pagination: { page: 1, pages: 1, total: 1 } })

    renderHistory()

    expect(await screen.findByText("Page 1 of 2")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Opponent" }))
    const opponentMenu = await screen.findByRole("menu")
    fireEvent.click(filterCheckbox(opponentMenu, "lgyanf"))

    await waitFor(() => expect(mockApi.userApi.getGameHistory).toHaveBeenNthCalledWith(
      2,
      "fil",
      1,
      100,
      expectedHistoryOptions({ filters: { opponent: ["lgyanf"] } }),
    ))
    expect(historyRows()).toHaveLength(1)
    expect(within(historyRows()[0]).getByRole("link", { name: "lgyanf" })).toBeInTheDocument()
    expect(screen.getByText("Page 1 of 1")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Prev" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled()
  })

  it("keeps_full_filter_options_available_when_a_filter_returns_one_game", async () => {
    mockApi.userApi.getGameHistoryFilterOptions.mockResolvedValueOnce({
      filter_options: {
        opponent: [
          { value: "lgyanf", label: "lgyanf", group: "Humans" },
          { value: "bot_gemini31_lite", label: "bot_gemini31_lite (bot)", group: "Bots" },
          { value: "randobot", label: "randobot (bot)", group: "Bots" },
        ],
      },
    })
    mockApi.userApi.getGameHistory.mockResolvedValueOnce({
      games: [
        { game_id: "g-bot", game_code: "BOT001", rule_variant: "berkeley_any", opponent: "bot_gemini31_lite", opponent_role: "bot", play_as: "black", result: "win", reason: "timeout", turn_count: 8, played_at: "2026-01-03T00:00:00Z" },
      ],
      pagination: { page: 1, pages: 1, total: 1 },
    })

    renderHistory("/user/randobotany/games?opponent=bot%3Abot_gemini31_lite")

    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("opponent=bot_gemini31_lite"))
    expect(screen.getByTestId("location")).not.toHaveTextContent("bot%3A")
    await screen.findByText("Page 1 of 1")
    await waitFor(() => expect(mockApi.userApi.getGameHistory).toHaveBeenCalledWith(
      "randobotany",
      1,
      100,
      expectedHistoryOptions({ filters: { opponent: ["bot_gemini31_lite"] } }),
    ))
    fireEvent.click(screen.getByRole("button", { name: "Opponent 1" }))
    const opponentMenu = await screen.findByRole("menu")

    expect(opponentMenu.parentElement).toBe(document.body)
    expect(filterCheckbox(opponentMenu, "lgyanf")).toBeInTheDocument()
    expect(filterCheckbox(opponentMenu, "bot_gemini31_lite (bot)")).toBeChecked()
    expect(filterCheckbox(opponentMenu, "randobot (bot)")).toBeInTheDocument()
  })

  it("closes_an_open_filter_menu_when_clicking_elsewhere", async () => {
    mockApi.userApi.getGameHistory.mockResolvedValueOnce({
      games: [
        { game_id: "g-human", game_code: "HUM001", rule_variant: "berkeley", opponent: "bob", opponent_role: "user", play_as: "white", result: "win", reason: "checkmate", turn_count: 6, played_at: "2026-01-04T00:00:00Z" },
      ],
      pagination: { page: 1, pages: 1, total: 1 },
    })

    renderHistory()

    fireEvent.click(await screen.findByRole("button", { name: "Opponent" }))
    expect(await screen.findByRole("menu")).toBeInTheDocument()

    fireEvent.pointerDown(document.body)

    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument())
  })

  it("loads_sort_filters_page_and_page_size_from_the_url", async () => {
    mockApi.userApi.getGameHistoryFilterOptions.mockResolvedValueOnce({
      filter_options: {
        opponent: [{ value: "bob", label: "bob", group: "Humans" }],
        result: [{ value: "win", label: "win" }],
      },
    })
    mockApi.userApi.getGameHistory.mockResolvedValueOnce({
      games: [
        { game_id: "g-bob", game_code: "BOB001", rule_variant: "berkeley", opponent: "bob", opponent_role: "user", play_as: "white", result: "win", reason: "checkmate", turn_count: 8, played_at: "2026-01-04T00:00:00Z" },
      ],
      pagination: { page: 2, pages: 4, total: 2000 },
    })

    renderHistory("/user/fil/games?page=2&per_page=500&sort=turns&dir=asc&result=win&opponent=human%3Abob")

    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("opponent=bob"))
    expect(screen.getByTestId("location")).not.toHaveTextContent("human%3A")
    await waitFor(() => expect(mockApi.userApi.getGameHistory).toHaveBeenCalledWith(
      "fil",
      2,
      500,
      expectedHistoryOptions({
        sort: { key: "turns", direction: "asc" },
        filters: { result: ["win"], opponent: ["bob"] },
      }),
    ))
    expect(screen.getByLabelText("Games per page")).toHaveValue("500")
    expect(screen.getByRole("columnheader", { name: /Turns/ })).toHaveAttribute("aria-sort", "ascending")
    expect(historyRows()).toHaveLength(1)
    expect(within(historyRows()[0]).getByRole("link", { name: "bob" })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Opponent 1" }))
    expect(filterCheckbox(await screen.findByRole("menu"), "bob")).toBeChecked()
  })

  it("changes_the_backend_page_size_from_the_toolbar", async () => {
    mockApi.userApi.getGameHistory
      .mockResolvedValueOnce({ games: [{ game_id: "g-1", opponent: "amy" }], pagination: { page: 1, pages: 3, total: 241 } })
      .mockResolvedValueOnce({ games: [{ game_id: "g-2", opponent: "bob" }], pagination: { page: 1, pages: 1, total: 241 } })

    renderHistory("/user/fil/games?page=3")

    await screen.findByText("amy")
    fireEvent.change(screen.getByLabelText("Games per page"), { target: { value: "1000" } })

    await screen.findByText("bob")
    expect(mockApi.userApi.getGameHistory).toHaveBeenNthCalledWith(2, "fil", 1, 1000, expectedHistoryOptions())
    expect(screen.getByTestId("location")).toHaveTextContent("per_page=1000")
    expect(screen.getByTestId("location")).not.toHaveTextContent("page=3")
  })

  it("opens_the_game_review_when_clicking_a_history_row", async () => {
    mockApi.userApi.getGameHistory.mockResolvedValueOnce({
      games: [{ game_id: "g-click", game_code: "CLICK1", rule_variant: "berkeley", opponent: "amy", opponent_role: "user", play_as: "white", result: "win", reason: "checkmate", turn_count: 4, played_at: "2026-01-02T00:00:00Z" }],
      pagination: { page: 1, pages: 1, total: 1 },
    })

    renderHistory()

    fireEvent.click((await screen.findAllByRole("row"))[1])

    expect(await screen.findByText("Review opened")).toBeInTheDocument()
  })

  it("formats_machine_result_reasons", async () => {
    mockApi.userApi.getGameHistory.mockResolvedValueOnce({
      games: [
        {
          game_id: "g-reversible",
          game_code: "REV200",
          rule_variant: "berkeley_any",
          opponent: "amy",
          opponent_role: "bot",
          play_as: "white",
          result: "draw",
          reason: "too_many_reversible_moves",
          turn_count: 1000,
          played_at: "2026-06-02T14:45:16Z",
        },
        {
          game_id: "g-custom-reason",
          game_code: "CUSTOM",
          rule_variant: "berkeley_any",
          opponent: "bob",
          opponent_role: "user",
          play_as: "black",
          result: "loss",
          reason: "custom_reason",
          turn_count: 4,
          played_at: "2026-06-02T14:50:16Z",
        },
      ],
      pagination: { page: 1, pages: 1, total: 2 },
    })

    renderHistory()

    expect(await screen.findByText("too many reversible moves")).toBeInTheDocument()
    expect(screen.queryByText("too_many_reversible_moves")).not.toBeInTheDocument()
    expect(screen.getByText("custom reason")).toBeInTheDocument()
  })

  it("renders_cincinnati_and_wild16_rule_labels", async () => {
    mockApi.userApi.getGameHistory.mockResolvedValueOnce({
      games: [
        {
          game_id: "g-cincinnati",
          game_code: "CINCY1",
          rule_variant: "cincinnati",
          opponent: "amy",
          opponent_role: "user",
          play_as: "white",
          result: "win",
          reason: "checkmate",
          turn_count: 14,
          played_at: "2026-01-05T00:00:00Z",
        },
        {
          game_id: "g-wild16",
          game_code: "WILD16",
          rule_variant: "wild16",
          opponent: "wildbot",
          opponent_role: "bot",
          play_as: "black",
          result: "loss",
          reason: "timeout",
          turn_count: 9,
          played_at: "2026-01-06T00:00:00Z",
        },
      ],
      pagination: { page: 1, pages: 1, total: 2 },
    })

    renderHistory()

    expect(await screen.findByText("Cincinnati")).toBeInTheDocument()
    expect(screen.getByText("Wild 16")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "wildbot (bot)" })).toHaveAttribute("href", "/user/wildbot")
  })

  it("handles_prev_next_pagination", async () => {
    mockApi.userApi.getGameHistory
      .mockResolvedValueOnce({ games: [{ game_id: "g-1", opponent: "amy" }], pagination: { page: 1, pages: 3, total: 241 } })
      .mockResolvedValueOnce({ games: [{ game_id: "g-2", opponent: "bob" }], pagination: { page: 2, pages: 3, total: 241 } })
      .mockResolvedValueOnce({ games: [{ game_id: "g-1", opponent: "amy" }], pagination: { page: 1, pages: 3, total: 241 } })

    renderHistory()

    await screen.findByText("amy")
    fireEvent.click(screen.getByRole("button", { name: "Next" }))

    await screen.findByText("bob")
    expect(mockApi.userApi.getGameHistory).toHaveBeenNthCalledWith(2, "fil", 2, 100, expectedHistoryOptions())

    fireEvent.click(screen.getByRole("button", { name: "Prev" }))
    await waitFor(() => expect(mockApi.userApi.getGameHistory).toHaveBeenNthCalledWith(3, "fil", 1, 100, expectedHistoryOptions()))
  })

  it("falls_back_to_full_turns_when_only_move_count_is_present", async () => {
    mockApi.userApi.getGameHistory.mockResolvedValueOnce({
      games: [{ game_id: "g-21", move_count: 7 }],
      pagination: { page: 1, pages: 1, total: 1 },
    })

    renderHistory()

    expect(await screen.findByText("4")).toBeInTheDocument()
  })

  it("renders_human_opponents_with_the_berkeley_ruleset_and_disables_next_on_the_last_page", async () => {
    mockApi.userApi.getGameHistory.mockResolvedValueOnce({
      games: [
        {
          game_id: "g-22",
          game_code: "HUMN22",
          rule_variant: "berkeley",
          opponent: "bob",
          opponent_role: "user",
          play_as: "black",
          result: "loss",
          reason: "timeout",
          turn_count: 12,
          played_at: "2026-01-03T00:00:00Z",
        },
      ],
      pagination: { page: 1, pages: 1, total: 1 },
    })

    renderHistory()

    expect(await screen.findByRole("link", { name: "bob" })).toHaveAttribute("href", "/user/bob")
    expect(screen.getByText("Berkeley")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled()
  })

  it("falls_back_to_an_empty_history_when_the_games_payload_is_not_an_array", async () => {
    mockApi.userApi.getGameHistory.mockResolvedValueOnce({
      games: null,
      pagination: { page: 1, pages: 0, total: 0 },
    })

    renderHistory()

    expect(await screen.findByText("No games found on this page.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled()
  })

  it("shows_user_not_found_error", async () => {
    mockApi.userApi.getGameHistory.mockRejectedValueOnce({ status: 404, message: "missing" })
    renderHistory()
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("User not found.")
    })
  })

  it("shows_empty_state_for_out_of_range_page", async () => {
    mockApi.userApi.getGameHistory.mockResolvedValueOnce({ games: [], pagination: { page: 5, pages: 4, total: 301 } })
    renderHistory()
    await screen.findByText("No games found on this page.")
  })

  it("falls_back_for_unknown_rules_missing_opponents_and_missing_pagination", async () => {
    mockApi.userApi.getGameHistory.mockResolvedValueOnce({
      games: [
        {
          game_id: "g-unknown",
          rule_variant: "mystery",
          opponent: "",
          play_as: "black",
          result: "draw",
          reason: null,
          move_count: "oops",
          played_at: null,
        },
      ],
      pagination: null,
    })

    renderHistory()

    expect((await screen.findAllByText("—")).length).toBeGreaterThan(0)
    expect(screen.queryByRole("link", { name: "Open" })).not.toBeInTheDocument()
    expect(screen.getByText(/Page 1 of 0/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Next" })).not.toBeDisabled()
  })

  it("falls_back_when_the_history_payload_is_empty", async () => {
    mockApi.userApi.getGameHistory.mockResolvedValueOnce({})

    renderHistory()

    expect(await screen.findByText("No games found on this page.")).toBeInTheDocument()
    expect(screen.getByText(/Page 1 of 0/)).toBeInTheDocument()
  })

  it("uses_visible_fallbacks_when_opponent_and_pagination_fields_are_nullish", async () => {
    mockApi.userApi.getGameHistory.mockResolvedValueOnce({
      games: [
        {
          game_id: "g-nullish",
          rule_variant: "berkeley",
          opponent: null,
          opponent_role: null,
          play_as: "white",
          result: "draw",
          reason: "stalemate",
          turn_count: 3,
          played_at: "2026-01-04T00:00:00Z",
        },
      ],
      pagination: { page: null, pages: null, total: 1 },
    })

    renderHistory()

    expect(await screen.findByText("Berkeley")).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: /bot\)/i })).not.toBeInTheDocument()
    expect(screen.getAllByText("—").length).toBeGreaterThan(0)
    expect(screen.getByText(/Page 1 of 0/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Next" })).not.toBeDisabled()
  })

  it("shows_the_default_error_message_when_history_loading_fails_without_details", async () => {
    mockApi.userApi.getGameHistory.mockRejectedValueOnce({})

    renderHistory()

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Unable to load game history.")
    })
  })
})
