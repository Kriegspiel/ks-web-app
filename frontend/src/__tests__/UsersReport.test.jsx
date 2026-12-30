import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, render, screen, within } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import UsersReportPage from "../pages/UsersReport"

vi.mock("../services/api", () => ({
  techApi: {
    getUsersReport: vi.fn(),
  },
}))

const { techApi } = await import("../services/api")

function deferredRequest() {
  let resolve
  let reject
  const promise = new Promise((resolveRequest, rejectRequest) => {
    resolve = resolveRequest
    reject = rejectRequest
  })
  return { promise, resolve, reject }
}

afterEach(() => {
  vi.restoreAllMocks()
  cleanup()
})

describe("UsersReportPage", () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it("renders_activity_sections_and_last_user_games", async () => {
    const nowSpy = vi.spyOn(Date, "now")
    nowSpy.mockReturnValueOnce(1_000).mockReturnValueOnce(1_246)
    techApi.getUsersReport.mockResolvedValue({
      timezone: "America/New_York",
      sections: [
        {
          key: "dau",
          title: "DAU",
          rows: [
            { label: "2026-04-30", active_users: 1, active_bots: 2, total_games: 4 },
            { label: "2026-05-01", active_users: 2, active_bots: 1, total_games: 3 },
          ],
        },
        {
          key: "wau",
          title: "WAU",
          rows: [{ label: "2026-04-27", active_users: 3, active_bots: 2, total_games: 6 }],
        },
        {
          key: "mau",
          title: "MAU",
          rows: [{ label: "2026-05", active_users: 4, active_bots: 2, total_games: 8 }],
        },
      ],
      last_games: [
        {
          game_id: "gid-1",
          game_code: "USER01",
          rule_variant: "crazykrieg",
          white: { username: "fil", role: "user" },
          black: { username: "llm_gptnano", role: "bot" },
          result: { winner: "white", reason: "checkmate" },
          played_at: "2026-05-01T12:00:00+00:00",
          review_path: "/game/USER01/review",
        },
        {
          game_id: "gid-2",
          game_code: "LIVE02",
          rule_variant: "wild16",
          white: { username: "fil", role: "user" },
          black: { username: "llm_gptnano", role: "bot" },
          result: {},
          played_at: "2026-05-01T12:05:00+00:00",
          review_path: "/game/LIVE02/review",
        },
        {
          game_id: "gid-3",
          game_code: "WINNER",
          rule_variant: "berkeley",
          white: { username: "amy", role: "user" },
          black: { username: "sam", role: "user" },
          result: { winner: "black" },
          played_at: "2026-05-01T12:06:00+00:00",
          review_path: "/game/WINNER/review",
        },
      ],
    })

    render(<MemoryRouter><UsersReportPage /></MemoryRouter>)

    expect(await screen.findByRole("heading", { name: "Users report" })).toBeInTheDocument()
    expect(screen.getByText("Loaded in 246 ms.")).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "DAU" })).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "WAU" })).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "MAU" })).toBeInTheDocument()
    expect(screen.getAllByText("Active users").length).toBeGreaterThan(0)
    expect(screen.getAllByText("Total games").length).toBeGreaterThan(0)

    const gamesSection = screen.getByRole("heading", { name: "Last 100 games by users" }).closest("section")
    const userRow = within(gamesSection).getByRole("row", { name: /USER01/i })
    const liveRow = within(gamesSection).getByRole("row", { name: /LIVE02/i })
    expect(within(userRow).getByRole("button", { name: "Copy game code USER01" })).toHaveClass("copy-code")
    expect(within(userRow).getByRole("link", { name: "Review" })).toHaveAttribute("href", "/game/USER01/review")
    expect(within(liveRow).getByRole("button", { name: "Copy game code LIVE02" })).toHaveClass("copy-code")
    expect(within(liveRow).getByRole("link", { name: "Review" })).toHaveAttribute("href", "/game/LIVE02/review")
    expect(within(gamesSection).getByText("CrazyKrieg")).toBeInTheDocument()
    expect(within(userRow).getByRole("link", { name: "fil" })).toHaveAttribute("href", "/user/fil")
    expect(within(userRow).getByRole("link", { name: "llm_gptnano (bot)" })).toHaveAttribute("href", "/user/llm_gptnano")
    expect(within(userRow).getByText("white, checkmate")).toBeInTheDocument()
    expect(within(gamesSection).getByText("black")).toBeInTheDocument()
    expect(liveRow).toHaveTextContent("—")
    expect(within(gamesSection).getByText(/^2026-05-01 12:00:00 UTC$/, { selector: "time" })).toBeInTheDocument()

    nowSpy.mockRestore()
  })

  it("renders_empty_state_for_missing_arrays", async () => {
    techApi.getUsersReport.mockResolvedValue({ sections: null, last_games: null })

    render(<MemoryRouter><UsersReportPage /></MemoryRouter>)

    expect(await screen.findByText("No user games found.")).toBeInTheDocument()
  })

  it("renders_fallbacks_for_sparse_sections_and_games", async () => {
    techApi.getUsersReport.mockResolvedValue({
      timezone: "",
      sections: [
        {
          key: "dau",
          title: "DAU",
          rows: [
            { label: null, active_users: "oops", active_bots: null, total_games: undefined },
          ],
        },
        {
          key: "bad",
          title: "Bad rows",
          rows: null,
        },
      ],
      last_games: [
        {
          rule_variant: "berkeley",
          white: { username: "uncoded", role: "user" },
        },
        {
          game_id: "gid-only",
          rule_variant: "",
          white: { role: "guest" },
          black: { username: "guest_user", role: "guest" },
          result: null,
          played_at: "",
        },
        {
          game_code: "DRAW01",
          rule_variant: "berkeley",
          white: { username: "human", role: "user" },
          black: null,
          result: { winner: "", reason: "stalemate" },
          played_at: "not-a-date",
        },
      ],
    })

    render(<MemoryRouter><UsersReportPage /></MemoryRouter>)

    expect(await screen.findByText("Activity periods are grouped in America/New_York. Games include active and archived records.")).toBeInTheDocument()
    expect(screen.getByText("Bad rows")).toBeInTheDocument()
    expect(screen.getAllByText("0").length).toBeGreaterThan(0)

    const gamesSection = screen.getByRole("heading", { name: "Last 100 games by users" }).closest("section")
    const missing = within(gamesSection).getByRole("row", { name: /uncoded/ })
    expect(missing.cells[0]).toHaveTextContent("—")
    expect(within(missing).queryByRole("button")).toBeNull()
    expect(within(gamesSection).getByText("gid-only")).toBeInTheDocument()
    expect(within(gamesSection).queryByRole("link", { name: "gid-only" })).not.toBeInTheDocument()
    expect(within(gamesSection).getByRole("link", { name: "guest_user (guest)" })).toHaveAttribute("href", "/user/guest_user")
    expect(within(gamesSection).getByText("draw, stalemate")).toBeInTheDocument()
    expect(within(gamesSection).getByText("not-a-date")).toBeInTheDocument()
  })

  it("shows_the_default_error_message_when_the_report_request_has_no_details", async () => {
    const nowSpy = vi.spyOn(Date, "now")
    nowSpy.mockReturnValueOnce(2_000).mockReturnValueOnce(2_333)
    techApi.getUsersReport.mockRejectedValue({})

    render(<MemoryRouter><UsersReportPage /></MemoryRouter>)

    expect(await screen.findByRole("alert")).toHaveTextContent("Unable to load users report.")
    expect(screen.getByText("Request failed after 333 ms.")).toBeInTheDocument()

    nowSpy.mockRestore()
  })

  it.each(["resolve", "reject"])("ignores_a_late_%s_after_unmount", async (outcome) => {
    const request = deferredRequest()
    techApi.getUsersReport.mockReturnValueOnce(request.promise)
    const { unmount } = render(<MemoryRouter><UsersReportPage /></MemoryRouter>)

    unmount()
    await act(async () => {
      if (outcome === "resolve") request.resolve({ sections: [], last_games: [] })
      else request.reject(new Error("offline"))
      await request.promise.catch(() => undefined)
    })

    expect(techApi.getUsersReport).toHaveBeenCalledTimes(1)
  })
})
