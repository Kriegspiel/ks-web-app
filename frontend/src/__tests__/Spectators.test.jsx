import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router"
import { PublicGames, SpectatorControls } from "../components/Spectators"
import { ReplayLayout } from "../pages/FinishedWatch"
import ReviewPage from "../pages/Review"
import WatchPage from "../pages/WatchPage"
import { buildCampaignVisitPayload } from "../attribution"

const auth = vi.hoisted(() => ({ user: null, bootstrapping: false, playAsGuest: vi.fn() }))
vi.mock("../hooks/useAuth", () => ({ useAuth: () => auth }))

const getProfile = vi.hoisted(() => vi.fn())
const getGameReview = vi.hoisted(() => vi.fn())
const getGamePublicStatus = vi.hoisted(() => vi.fn())
vi.mock("../services/api", () => ({ userApi: { getProfile }, getGameReview, getGamePublicStatus }))

const fetchMock = vi.fn()
const loadSvg = vi.fn()
const send = value => ({ ok: true, json: async () => value })
const next = value => fetchMock.mockResolvedValueOnce(send(value))
const tick = async (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const item = { game_code: "ABC234", rule_variant: "wild16", white: "Anna", black: "Bo" }
const settings = { white: "off", black: "public", effective: "off", link: null, guests: 0, registered: [], requests: [] }
const position = {
  ...item, status: "live", turn: "white", move_number: 1, cursor: "0", moves: [],
  boards: { white: "8/8/8/8/8/8/8/4K3", black: "4k3/8/8/8/8/8/8/8", full: "4k3/8/8/8/8/8/8/4K3" },
  clock: { white_remaining: 1500, black_remaining: 1500, active_color: null },
}
const archive = {
  game: {
    ...item, state: "completed", created_at: "2026-04-05T12:00:00Z", updated_at: "2026-04-05T12:03:12Z",
    white: { username: "Anna" }, black: { username: "Bo", role: "bot" },
    result: { winner: "black", reason: "checkmate" }, rating_snapshot: { overall: { black_before: 1472 } },
  },
  transcript: { moves: [{ ply: 1, color: "white", uci: "e2e4", move_done: true, answer: { main: "REGULAR_MOVE" },
    replay_fen: { full: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1" } }] },
}
function watch() {
  return render(<MemoryRouter initialEntries={["/game/ABC234/watch#token"]}>
    <Routes>
      <Route path="/game/:gameCode" element={<ReplayLayout />}>
        <Route path="watch" element={<WatchPage />} />
        <Route path="review" element={<ReviewPage />} />
      </Route>
    </Routes>
  </MemoryRouter>)
}
beforeEach(() => {
  vi.useFakeTimers()
  getProfile.mockReset()
  getGameReview.mockReset()
  getGamePublicStatus.mockReset()
  auth.playAsGuest.mockReset()
  auth.actionError = ""
  auth.user = null
  auth.bootstrapping = false
  fetchMock.mockReset().mockImplementation(() => new Promise(() => {}))
  loadSvg.mockReset().mockResolvedValue({ ok: true, text: async () => "<svg/>" })
  vi.stubGlobal("fetch", (url, options) => (url.endsWith(".svg") ? loadSvg : fetchMock)(url, options))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("spectator access", () => {
  it("lists public games, retires stale rows and recovers after a failed refresh", async () => {
    next([item])
    fetchMock.mockResolvedValueOnce({ ok: false })
    next([])
    render(<MemoryRouter><PublicGames /></MemoryRouter>)
    expect(screen.getByText("Checking for games…")).toBeInTheDocument()
    await tick()
    expect(screen.getByRole("link", { name: "Anna" })).toHaveAttribute("href", "/user/Anna")
    expect(screen.getByRole("link", { name: "Bo" })).toHaveAttribute("href", "/user/Bo")
    expect(screen.getByRole("link", { name: "Watch Anna vs Bo" })).toHaveAttribute("href", "/game/ABC234/watch")
    expect(fetchMock).toHaveBeenCalledWith("/api/game/public/live", expect.objectContaining({ method: "GET" }))
    await tick(3000)
    expect(screen.getByText(/Unable to refresh/)).toBeInTheDocument()
    await tick(3000)
    expect(screen.getByText(/No public games/)).toBeInTheDocument()
    await tick(6000)
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it("links both seats and labels catalog bots without changing the watch links", async () => {
    const games = [
      { ...item, white: "fil", black: "SimpleHeuristics" },
      { ...item, game_code: "DEF567", white: "randobot", black: "fil" },
    ]
    next(games)
    const lobby = bots => <MemoryRouter><PublicGames botUsernames={bots} viewer={{ username: "fil" }} /></MemoryRouter>
    const { rerender } = render(lobby(null))
    await tick()
    expect(screen.getByRole("link", { name: "SimpleHeuristics" })).toHaveAttribute("href", "/user/SimpleHeuristics")
    rerender(lobby(new Set(["simpleheuristics", "randobot"])))
    expect(screen.getAllByRole("link", { name: "fil" })).toHaveLength(2)
    expect(screen.getByRole("link", { name: "SimpleHeuristics (bot)" })).toHaveAttribute("href", "/user/SimpleHeuristics")
    expect(screen.getByRole("link", { name: "randobot (bot)" })).toHaveAttribute("href", "/user/randobot")
    expect(screen.getByRole("link", { name: "Watch fil vs SimpleHeuristics" })).toHaveAttribute("href", "/game/ABC234/watch")
    expect(getProfile).not.toHaveBeenCalled()
  })

  it("checks missing roles once per player and keeps links when a profile is unavailable", async () => {
    const games = [
      { ...item, white: "Offline", black: "Robin" },
      { ...item, game_code: "DEF567", white: "Robin", black: "Offline" },
      { ...item, game_code: "GHI890", white: "A+B", black: "Robin" },
    ]
    next(games)
    next(games)
    getProfile.mockImplementation(async username => {
      if (username === "A+B") throw new Error("offline")
      return { role: username === "Offline" ? "bot" : "user" }
    })
    render(<MemoryRouter><PublicGames botUsernames={new Set()} /></MemoryRouter>)
    await tick()
    await tick(3000)
    expect(getProfile).toHaveBeenCalledTimes(3)
    expect(screen.getAllByRole("link", { name: "Offline (bot)" })).toHaveLength(2)
    expect(screen.getAllByRole("link", { name: "Robin" })).toHaveLength(3)
    expect(screen.getByRole("link", { name: "A+B" })).toHaveAttribute("href", "/user/A%2BB")
    expect(screen.getByRole("link", { name: "Watch A+B vs Robin" })).toHaveAttribute("href", "/game/GHI890/watch")
  })

  it("shows both choices, requests, viewer names and guests, and copies a single stable link", async () => {
    const writeText = vi.fn().mockResolvedValueOnce().mockRejectedValueOnce(new Error("denied"))
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } })
    next(settings)
    const request = { username: "Carol", request_id: "req", white: false, black: false }
    const access = { ...settings, white: "approval", effective: "approval", link: "secret", requests: [request] }
    next(access)
    next({ ...access, requests: [{ ...request, white: true, black: true }], registered: ["Carol"], guests: 2 })
    next({ ...access, requests: [] })
    fetchMock.mockRejectedValueOnce(new Error("offline"))
    render(<SpectatorControls gameCode="ABC234" color="white" />)
    await tick()
    fireEvent.click(screen.getByText(/Spectators/))
    const sliders = screen.getAllByRole("slider")
    const sliderColumn = sliders[0].closest(".spectator-sliders")
    expect(sliderColumn).toContainElement(sliders[1])
    expect(sliderColumn.nextElementSibling).toContainElement(screen.getByText("Watching now"))
    expect(sliders.map(input => input.getAttribute("aria-label"))).toEqual(["You", "Opponent"])
    expect(sliders[0].closest("label")).toHaveTextContent("You · White")
    expect(sliders[1].closest("label")).toHaveTextContent("Opponent · Black · Read only")
    expect(screen.getByLabelText("Opponent")).toBeDisabled()
    expect(screen.getByLabelText("Opponent")).toHaveValue("3")
    fireEvent.change(screen.getByLabelText("You"), { target: { value: "1" } })
    await tick()
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ mode: "approval" })
    expect(screen.getByText(/1 awaiting/)).toBeInTheDocument()
    expect(screen.getByText("Decline")).toBeInTheDocument()
    fireEvent.click(screen.getByText("Approve"))
    await tick()
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({ request_id: "req", approve: true })
    expect(screen.getByText(/Carol · Guests 2/)).toBeInTheDocument()
    expect(screen.getByText(/3 watching/)).toBeInTheDocument()
    fireEvent.click(screen.getByText("Revoke"))
    await tick()
    expect(JSON.parse(fetchMock.mock.calls[3][1].body)).toEqual({ request_id: "req", approve: false })
    fireEvent.click(screen.getByText("Copy spectator link"))
    await tick()
    expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/\/game\/ABC234\/watch#secret$/))
    expect(screen.getByText("Link copied")).toBeInTheDocument()
    fireEvent.click(screen.getByText("Copy spectator link"))
    await tick()
    const input = screen.getByLabelText("Spectator link")
    fireEvent.focus(input)
    expect(input.selectionEnd).toEqual(input.value.length)
    fireEvent.change(screen.getByLabelText("You"), { target: { value: "2" } })
    await tick()
    expect(screen.getByText(/Could not refresh/)).toBeInTheDocument()
  })

  it("saves only the final slider stop and never publishes cancelled drags", async () => {
    next(settings)
    next({ ...settings, white: "public", effective: "public" })
    render(<SpectatorControls gameCode="ABC234" color="white" />)
    await tick()
    const slider = screen.getByLabelText("You")
    fireEvent.pointerDown(slider)
    fireEvent.change(slider, { target: { value: "1" } })
    fireEvent.pointerCancel(slider)
    expect(slider).toHaveValue("0")
    fireEvent.pointerDown(slider)
    fireEvent.pointerUp(slider)
    fireEvent.pointerDown(slider)
    fireEvent.change(slider, { target: { value: "2" } })
    fireEvent.change(slider, { target: { value: "3" } })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    fireEvent.pointerUp(slider)
    await tick()
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ mode: "public" })
  })

  it("keeps the latest black preference when stale reads finish or fail", async () => {
    let resolve
    next(settings)
    fetchMock.mockImplementationOnce(() => new Promise(r => { resolve = r }))
    next({ ...settings, black: "link" })
    const view = render(<SpectatorControls gameCode="ABC234" color="black" />)
    await tick(3000)
    fireEvent.change(screen.getByLabelText("You"), { target: { value: "2" } })
    await tick()
    resolve(send(settings))
    await tick()
    expect(screen.getByLabelText("You")).toHaveValue("2")
    let reject
    fetchMock.mockImplementationOnce(() => new Promise((_r, fail) => { reject = fail }))
    await tick(3000)
    view.unmount()
    reject(new Error("aborted"))
    await tick()
  })

  it("shows the live seats, public ratings and game details below the board and log", async () => {
    getProfile.mockResolvedValueOnce({ role: "bot", stats: { ratings: {
      overall: { elo: 1298 }, vs_humans: { elo: 1394 }, vs_bots: { elo: 1408 },
    } } }).mockResolvedValueOnce({ role: "user", stats: { elo: 1512 } })
    next({ ...position, white: "Anna+1", created_at: "2026-12-30T14:22:58Z", move_number: 23 })
    watch()
    await tick()
    const stats = screen.getByRole("region", { name: "Game stats" })
    expect(screen.getByLabelText("Public referee log").compareDocumentPosition(stats) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const [white, black, details] = within(stats).getAllByRole("article")
    expect(within(white).getByRole("heading", { name: "White: Anna+1 (bot)" })).toBeVisible()
    expect(within(white).getByRole("link")).toHaveAttribute("href", "/user/Anna%2B1")
    expect(white).toHaveTextContent("Overall1298vs Humans1394vs Bots1408")
    expect(within(black).getByRole("heading", { name: "Black: Bo" })).toBeVisible()
    expect(within(black).getByRole("link")).toHaveAttribute("href", "/user/Bo")
    expect(black).toHaveTextContent("Overall1512")
    expect(within(details).getByRole("button", { name: "Copy game code ABC234" })).toBeVisible()
    expect(details).toHaveTextContent("RulesWild 16")
    expect(details).toHaveTextContent("StatusLive")
    expect(details).toHaveTextContent("TurnWhite")
    expect(details).toHaveTextContent("Move number12")
    expect(details).toHaveTextContent("2026-12-30 14:22:58 UTC")
    expect(stats).not.toHaveTextContent("token")
    fireEvent.click(screen.getByRole("tab", { name: "Black bottom" }))
    fireEvent.click(screen.getByRole("tab", { name: "Black" }))
    expect(white).toHaveTextContent("White: Anna+1 (bot)")
    expect(black).toHaveTextContent("Black: Bo")
    expect(getProfile).toHaveBeenCalledTimes(2)
  })

  it("keeps the seat names when profiles fail and drops late responses on access loss", async () => {
    let resolveBlack
    getProfile.mockRejectedValueOnce(new Error("offline"))
      .mockImplementationOnce(() => new Promise(resolve => { resolveBlack = resolve }))
    next({ status: "link" })
    next(position)
    let revoke
    fetchMock.mockImplementationOnce(() => new Promise(resolve => { revoke = resolve }))
    watch()
    await tick()
    expect(getProfile).not.toHaveBeenCalled()
    await tick(2501)
    expect(screen.getByRole("heading", { name: "White: Anna" })).toBeVisible()
    expect(screen.getByRole("heading", { name: "Black: Bo" })).toBeVisible()
    expect(screen.getByRole("grid")).toBeVisible()
    revoke(send({ status: "off" }))
    await tick()
    resolveBlack({ role: "bot", stats: { elo: 1500 } })
    await tick()
    expect(screen.queryByRole("region", { name: "Game stats" })).toBeNull()
    expect(screen.queryByText(/Anna|Bo|1500/)).toBeNull()
  })

  it("projects the opening clock while waiting for a public call", async () => {
    next(position)
    watch()
    await tick()
    expect(screen.getByText(/White to move/)).toBeInTheDocument()
    expect(screen.getByText("Waiting for the first call.")).toBeInTheDocument()
    fireEvent.keyDown(window, { key: "ArrowLeft" })
    expect(screen.getByText("Following live")).toBeInTheDocument()
    await tick(500)
    expect(screen.getAllByText("25:00")).toHaveLength(2)
  })

  it("reuses the review views independently of orientation, handles live updates and removes the board on revocation", async () => {
    next(position)
    next({ status: "unchanged" })
    next({ status: "refresh" })
    next({ ...position, turn: "black", cursor: "1", move_number: 2,
      clock: { ...position.clock, active_color: "black", opening_remaining: 54 },
      moves: [{ ply: 1, color: "white", uci: "e2e4", move_done: true,
        answer: { main: "REGULAR_MOVE", next_turn_pawn_tries: 0 } }] })
    let revoke
    fetchMock.mockImplementationOnce(() => new Promise(r => { revoke = r }))
    watch()
    await tick(300)
    expect(fetchMock.mock.calls[0][0]).toBe("/api/game/ABC234/watch")
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).link).toBe("token")
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).cursor).toBe("0")
    expect(JSON.parse(fetchMock.mock.calls[3][1].body).cursor).toBeNull()
    expect(screen.getByText("No pawn captures")).toBeInTheDocument()
    expect(screen.getByText(/Black to move/)).toBeInTheDocument()
    expect(screen.getByText(/First move · 54s/)).toBeInTheDocument()
    expect(document.querySelectorAll(".square img")).toHaveLength(2)
    expect(screen.getByLabelText("Square e1")).toBeDisabled()
    fireEvent.click(screen.getByRole("tab", { name: "White" }))
    expect(document.querySelectorAll(".square img")).toHaveLength(1)
    fireEvent.click(screen.getByRole("tab", { name: "Black bottom" }))
    expect(document.querySelector(".chess-board")).toHaveAttribute("data-orientation", "black")
    revoke(send({ status: "off" }))
    await tick()
    expect(screen.queryByRole("grid")).toBeNull()
    expect(screen.queryByLabelText("Remaining piece status")).toBeNull()
    expect(screen.getByText(/Spectating is off/)).toBeInTheDocument()
  })

  it.each(["cincinnati", "rand", "wild16"])("tracks captures at the exact attempt in %s across views", async rule_variant => {
    const before = { ...position.boards, full: "4k3/8/8/3p4/4P3/8/8/4K3" }
    const boards = { ...position.boards, full: "4k3/8/8/3P4/8/8/8/4K3" }
    const moves = [
      { ply: 1, color: "white", uci: "e4f5", move_done: false, answer: { main: "ILLEGAL_MOVE" }, replay_fen: before },
      { ply: 2, color: "white", uci: "e4d5", move_done: true, replay_fen: boards,
        answer: { main: "CAPTURE_DONE", capture_square: "d5", captured_piece_announcement: "pawn" } },
    ]
    next({ ...position, moves, boards, rule_variant, turn: "black" })
    watch()
    await tick()
    const boxes = within(screen.getByLabelText("Spectator board")).getByLabelText("Remaining piece status")
    const click = name => fireEvent.click(screen.getByRole("button", { name }))
    expect(boxes).toHaveTextContent("Black pieces remain: 1")
    expect(boxes).toHaveTextContent("Black pieces captured: 1")
    expect(boxes).toHaveTextContent("Black pawns remain: 0")
    expect(boxes).toHaveTextContent("Black pawns captured: 1")
    fireEvent.click(screen.getByRole("tab", { name: "Black" }))
    fireEvent.click(screen.getByRole("tab", { name: "Black bottom" }))
    expect(boxes).toHaveTextContent("White pieces remain: 2")
    expect(boxes).toHaveTextContent("White pawns remain: 1")
    click(/White, Attempt 1/)
    expect(boxes).toHaveTextContent("Black pieces remain: 2")
    expect(boxes).toHaveTextContent("Black pawns remain: 1")
    expect(boxes).toHaveTextContent("Black pawns captured: 0")
    click("Starting position")
    expect(boxes).toHaveTextContent("White pieces remain: 16")
    expect(boxes).toHaveTextContent("Black pawns remain: 8")
    click("Back to live")
    expect(boxes).toHaveTextContent("Black pawns captured: 1")
  })

  it("keeps CrazyKrieg reserves read-only and distinguishes captures, drops and pieces on the board", async () => {
    const afterCapture = { ...position.boards, full: "4k3/8/8/3R4/8/8/8/4K3[N]" }
    const afterReply = { ...position.boards, full: "8/4k3/8/3R4/8/8/8/4K3[N]" }
    const boards = { ...position.boards, full: "8/4k3/8/3R4/2N5/8/8/4K3[]" }
    const moves = [
      { ply: 1, color: "white", uci: "d1d5", move_done: true, replay_fen: afterCapture,
        answer: { main: "CAPTURE_DONE", capture_square: "d5", captured_piece_announcement: "knight" } },
      { ply: 2, color: "black", uci: "e8e7", move_done: true, replay_fen: afterReply, answer: { main: "REGULAR_MOVE" } },
      { ply: 3, color: "white", uci: "N@c4", move_done: true, replay_fen: boards, answer: { main: "REGULAR_MOVE" } },
    ]
    next({ ...position, rule_variant: "crazykrieg", moves, boards, turn: "black" })
    watch()
    await tick()
    const boxes = screen.getByLabelText("Remaining piece status")
    const reserve = within(boxes).getByLabelText("White reserve")
    expect(within(boxes).queryByRole("button")).toBeNull()
    expect(within(boxes).getByLabelText("Black reserve")).toBeVisible()
    expect(boxes).not.toHaveTextContent("pawns captured")
    expect(boxes).toHaveTextContent("White pieces remain: 3")
    expect(boxes).toHaveTextContent("Black pieces captured: 1")
    expect(within(reserve).getByLabelText("Knight reserve piece (0)")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Previous entry" }))
    expect(within(reserve).getByLabelText("Knight reserve piece (1)")).toBeVisible()
    expect(boxes).toHaveTextContent("White pieces remain: 2")
    expect(boxes).toHaveTextContent("Black pieces captured: 1")
    fireEvent.click(screen.getByRole("button", { name: "Back to live" }))
    expect(within(reserve).getByLabelText("Knight reserve piece (0)")).toBeVisible()
    expect(boxes).toHaveTextContent("White pieces remain: 3")
  })

  it("pins each attempt while play continues, and follows the newest entry or Back to live", async () => {
    const boards = { white: "8/8/8/8/8/8/4K3/8", black: position.boards.black, full: "4k3/8/8/8/8/8/4K3/8" }
    const blackMoved = { ...boards, full: "8/4k3/8/8/8/8/4K3/8" }
    const question = { ply: 1, color: "white", question_type: "ASK_ANY", uci: null,
      answer: { main: "NO_ANY" }, move_done: false, replay_fen: position.boards }
    const rejected = { ply: 2, color: "white", uci: "e1e3",
      answer: { main: "ILLEGAL_MOVE" }, move_done: false, replay_fen: position.boards }
    const accepted = { ply: 3, color: "white", uci: "e1e2",
      answer: { main: "REGULAR_MOVE", next_turn_pawn_tries: 1 }, move_done: true, replay_fen: boards }
    const reply = { ply: 4, color: "black", uci: "e8e7",
      answer: { main: "REGULAR_MOVE" }, move_done: true, replay_fen: blackMoved }
    const moves = [question, rejected, accepted]
    next({ ...position, rule_variant: "dutch", moves, boards, cursor: "3", turn: "black", move_number: 2 })
    let receive, again, disconnect
    fetchMock.mockImplementationOnce(() => new Promise(r => { receive = r }))
    fetchMock.mockImplementationOnce(() => new Promise(r => { again = r }))
    fetchMock.mockImplementationOnce(() => new Promise(r => { disconnect = r }))
    watch()
    await tick(5)
    const button = name => screen.getByRole("button", { name })
    const occupied = square => screen.getByLabelText("Square " + square).querySelector("img")
    const click = name => fireEvent.click(button(name))
    const material = screen.getByLabelText("Remaining piece status")
    expect(material).toHaveTextContent("White pieces captured: 0")
    expect(material).not.toHaveTextContent(/pawns|reserve/)
    expect(screen.getByText("Can-I? No")).toBeInTheDocument()
    expect(screen.getByText("1 pawn try")).toBeInTheDocument()
    expect(occupied("e2")).toBeTruthy()
    expect(button(/White, Attempt 2/)).toHaveAttribute("aria-current", "step")
    expect(screen.getByText("Move 1")).toBeInTheDocument()
    const board = screen.getByLabelText("Spectator board")
    board.scrollIntoView = vi.fn()
    click(/White, Attempt 1/)
    expect(board.scrollIntoView).not.toHaveBeenCalled()
    expect(screen.getByText("Reviewing · Move 1 · White · Attempt 1")).toBeInTheDocument()
    expect(occupied("e1")).toBeTruthy()
    expect(document.querySelector(".board-overlay__badge-label")).toHaveTextContent("1")
    expect(document.querySelector(".board-overlay__arrow--success")).toBeNull()
    const details = screen.getByRole("heading", { name: "Game details" }).closest("article")
    expect(details).toHaveTextContent("TurnBlack")
    expect(details).toHaveTextContent("Move number1")
    receive(send({ ...position, rule_variant: "dutch", moves: [...moves, reply], boards: blackMoved, cursor: "4", move_number: 3 }))
    await tick(5)
    expect(screen.getByText("2 behind live")).toBeInTheDocument()
    expect(details).toHaveTextContent("TurnWhite")
    expect(details).toHaveTextContent("Move number2")
    expect(getProfile).toHaveBeenCalledTimes(2)
    expect(occupied("e1")).toBeTruthy()
    expect(screen.getByText("1 pawn try")).toBeInTheDocument()
    click("Previous entry")
    expect(screen.getByText("Reviewing · Move 1 · White · Pawn question")).toBeInTheDocument()
    expect(document.querySelector(".board-overlay__arrow")).toBeNull()
    click("Next entry")
    vi.spyOn(board, "getBoundingClientRect").mockReturnValueOnce({ top: -180 })
    click("Move 1, White")
    expect(board.scrollIntoView).toHaveBeenCalledWith({ block: "start" })
    expect(document.querySelectorAll(".board-overlay__arrow")).toHaveLength(2)
    expect(occupied("e2")).toBeTruthy()
    expect(occupied("e8")).toBeTruthy()
    fireEvent.click(screen.getByRole("tab", { name: "Black" }))
    expect(document.querySelector(".board-overlay__arrow")).toBeNull()
    fireEvent.click(screen.getByRole("tab", { name: "Referee" }))
    click(/Move 1, Black, Attempt 1/)
    expect(button("Live")).toBeDisabled()
    expect(occupied("e7")).toBeTruthy()
    const whiteMoved = { ...blackMoved, full: "8/4k3/8/8/8/4K3/8/8" }
    again(send({ ...position, moves: [...moves, reply, { ...accepted, ply: 5, uci: "e2e3", replay_fen: whiteMoved }],
      boards: whiteMoved, cursor: "5", turn: "black" }))
    await tick(5)
    expect(occupied("e3")).toBeTruthy()
    expect(button(/Move 2, White, Attempt 1/)).toHaveAttribute("aria-current", "step")
    click("Starting position")
    expect(document.querySelectorAll(".square img")).toHaveLength(32)
    expect(button("Previous entry")).toBeDisabled()
    fireEvent.keyDown(window, { key: "ArrowRight" })
    expect(occupied("e1")).toBeTruthy()
    fireEvent.keyDown(window, { key: "ArrowLeft" })
    expect(button("Previous entry")).toBeDisabled()
    click("Back to live")
    expect(occupied("e3")).toBeTruthy()
    click("Previous entry")
    click("Next entry")
    expect(button("Live")).toBeDisabled()
    click(/White, Attempt 1, \[e1e3\]/)
    disconnect(send({ status: "approval" }))
    await tick()
    expect(screen.queryByRole("grid")).toBeNull()
    expect(screen.queryByText("Referee log")).toBeNull()
    expect(screen.queryByText(/e1e3/)).toBeNull()
  })

  it("offers sign-in for anonymous visitors and keeps invite tokens out of attribution", async () => {
    next({ status: "approval" })
    watch()
    await tick()
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth/login")
    const visit = buildCampaignVisitPayload({ pathname: "/game/ABC234/watch", search: "?utm_source=test", hash: "#private" })
    expect(visit.landing_path).toBe("/game/ABC234/watch?utm_source=test")
  })

  it("keeps guests out of approval and returns seated players to their game", async () => {
    auth.user = { role: "guest", username: "guest" }
    next({ status: "approval" })
    next({ status: "participant" })
    watch()
    await tick()
    expect(screen.queryByRole("button")).toBeNull()
    await tick(2500)
    expect(screen.getByText("Return to game")).toHaveAttribute("href", "/game/ABC234")
  })

  it("handles requests and retries access after connection failure", async () => {
    auth.user = { role: "user", username: "Carol" }
    next({ status: "approval" })
    fetchMock.mockResolvedValueOnce({ ok: false })
    next({ status: "pending" })
    fetchMock.mockRejectedValueOnce(new Error("offline"))
    next({ status: "ended" })
    getGameReview.mockRejectedValueOnce({ status: 404 })
    watch()
    await tick()
    fireEvent.click(screen.getByText("Request approval"))
    await tick()
    expect(screen.getByRole("alert")).toHaveTextContent("Unable to request")
    fireEvent.click(screen.getByText("Request approval"))
    await tick()
    expect(screen.getByText(/Waiting for both/)).toBeInTheDocument()
    await tick(2500)
    expect(screen.getByText(/Connection lost/)).toBeInTheDocument()
    await tick(2500)
    expect(screen.getByText(/no longer live/)).toBeInTheDocument()
  })

  it("shows the result and delayed awards, then opens the standard review page with the loaded replay", async () => {
    auth.user = { role: "user", username: "Carol" }
    next(position)
    let finish
    fetchMock.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    next({ status: "pending" })
    next({ status: "ready", population: 50, groups: [{
      username: "Bo", color: "black", items: [{ id: "knightfall", name: "Knightfall", level: 1, holders: 8 }],
    }] })
    getGameReview.mockResolvedValueOnce(archive)
    watch()
    await tick(5)
    expect(screen.getByText("Following live")).toBeVisible()
    expect(getGameReview).not.toHaveBeenCalled()
    finish(send({ status: "ended" }))
    await tick()
    expect(screen.getByText("Game ended · 0–1")).toBeVisible()
    expect(screen.getByRole("heading", { name: "Bo wins by checkmate" })).toBeVisible()
    expect(screen.queryByText("Following live")).toBeNull()
    const final = screen.getByRole("region", { name: "Final position" })
    expect(within(final).getByRole("grid")).toBeVisible()
    expect(within(final).getByLabelText("Square e4").querySelector("img")).toBeTruthy()
    expect(within(final).getByLabelText("Square e2").querySelector("img")).toBeNull()
    expect(screen.queryByLabelText("Replay controls")).toBeNull()
    const stats = screen.getByRole("region", { name: "Game stats" })
    expect(stats).toHaveTextContent("Black wins by checkmate")
    expect(stats).toHaveTextContent("Finished")
    expect(stats).toHaveTextContent("3m 12s")
    expect(within(stats).getAllByText("At game")).toHaveLength(2)
    expect(within(stats).getByText("1472")).toBeVisible()
    expect(screen.queryByText("Achievements earned")).toBeNull()
    await tick(450)
    expect(screen.getByRole("region", { name: "Achievements earned" })).toHaveTextContent("Bo’s achievements · black")
    expect(screen.getByText("Knightfall")).toBeVisible()
    expect(loadSvg).toHaveBeenCalledTimes(12)
    expect(screen.getByText(/offline in this tab/)).toBeVisible()
    const link = screen.getByRole("link", { name: "Review game" })
    expect(link).toHaveAttribute("href", "/game/ABC234/review")
    fireEvent.click(link)
    await tick()
    expect(screen.getByRole("heading", { name: "Game review" })).toBeVisible()
    expect(screen.queryByRole("heading", { name: "Bo wins by checkmate" })).toBeNull()
    expect(screen.queryByRole("link", { name: "Review game" })).toBeNull()
    expect(document.querySelector(".piece__image")).toHaveAttribute("src", "data:image/svg+xml,%3Csvg%2F%3E")
    expect(screen.getByRole("grid")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Next" }))
    expect(screen.getByLabelText("Replay position counter")).toHaveTextContent("1W/1W")
    fireEvent.click(screen.getByRole("tab", { name: "Black bottom" }))
    expect(document.querySelector(".chess-board")).toHaveAttribute("data-orientation", "black")
    await tick(5000)
    expect(getGameReview).toHaveBeenCalledWith("ABC234")
    expect(getGameReview).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls.map(call => call[0])).toEqual([
      "/api/game/ABC234/watch", "/api/game/ABC234/watch",
      "/api/game/ABC234/achievements", "/api/game/ABC234/achievements", "/api/game/ABC234/achievements",
    ])
    expect(getGamePublicStatus).not.toHaveBeenCalled()
  })

  it.each([
    [{ winner: "white", reason: "resignation" }, "Game ended · 1–0", "Anna wins by resignation"],
    [{ winner: null, reason: "insufficient" }, "Game ended · ½–½", "Draw by insufficient material"],
    [null, "Game ended", "Result unavailable"],
  ])("opens a completed watch link under a guest session for %j", async (result, label, title) => {
    auth.user = { role: "guest", username: "Guest" }
    next({ status: "ended" })
    next({ status: "ready", groups: [] })
    getGameReview.mockResolvedValueOnce({ ...archive, game: { ...archive.game, result } })
    watch()
    await tick()
    expect(screen.getByText(label)).toBeVisible()
    expect(screen.getByRole("heading", { name: title, level: 1 })).toBeVisible()
    expect(screen.queryByText("Achievements earned")).toBeNull()
    expect(screen.getByRole("link", { name: "Review game" })).toBeVisible()
  })

  it("freezes the final referee board with only the last side’s attempts, questions and capture", async () => {
    auth.user = { role: "guest", username: "Guest" }
    next({ status: "ended" })
    next({ status: "ready", groups: [] })
    const before = { full: "4k3/8/8/3p4/4P3/8/8/4K3" }
    const moves = [
      { ply: 1, color: "white", uci: "e2e4", move_done: true, replay_fen: before, answer: { main: "REGULAR_MOVE" } },
      { ply: 2, color: "black", question_type: "ASK_ANY", replay_fen: before, answer: { main: "HAS_ANY" } },
      ...["d5c4", "d5d3"].map((uci, i) => ({ ply: i + 3, color: "black", uci, move_done: false,
        answer: { main: "ILLEGAL_MOVE" }, replay_fen: before })),
      { ply: 5, color: "black", uci: "d5e4", move_done: true, replay_fen: { full: "4k3/8/8/8/4p3/8/8/4K3" },
        answer: { main: "CAPTURE_DONE", capture_square: "e4", special: "CHECKMATE_BLACK_WINS" } },
    ]
    getGameReview.mockResolvedValueOnce({ game: { ...archive.game, rule_variant: "berkeley_any" }, transcript: { moves } })
    watch()
    await tick()
    const board = screen.getByRole("region", { name: "Final position" })
    expect(screen.getByRole("heading", { name: "Move 1 · Black" })).toBeVisible()
    expect(screen.queryByText(/e2e4/)).toBeNull()
    expect(screen.getByText("Has pawn captures")).toBeVisible()
    expect(screen.getByText("[d5c4] Illegal move")).toBeVisible()
    expect(screen.getByText("[d5d3] Illegal move")).toBeVisible()
    expect(screen.getByText("[d5e4] Capture at E4 · Checkmate — Black wins")).toBeVisible()
    expect([...document.querySelectorAll(".review-page__announcement-badge")].map(e => e.textContent)).toEqual(["?", "1", "2", "3"])
    expect([...board.querySelectorAll(".board-overlay__badge-label")].map(e => e.textContent)).toEqual(["1", "2"])
    expect(board.querySelectorAll(".board-overlay__arrow--illegal")).toHaveLength(2)
    expect(board.querySelectorAll(".board-overlay__arrow--success")).toHaveLength(1)
    expect(board.querySelectorAll("button:disabled")).toHaveLength(64)
    expect(screen.queryByRole("button", { name: /Attempt/ })).toBeNull()
    expect(screen.queryByLabelText("Replay controls")).toBeNull()
    fireEvent.keyDown(window, { key: "ArrowLeft" })
    expect(within(board).getByLabelText("Square d5").querySelector("img")).toBeNull()
    expect(within(board).getByLabelText("Square e4")).toHaveClass("square--capture")
    expect(within(board).getByLabelText("Square e4").querySelector("img")).toHaveAttribute("alt", "Black pawn")
    expect(within(board).getByLabelText("Square e1").querySelector("img")).toBeTruthy()
    expect(within(board).getByLabelText("Square e8").querySelector("img")).toBeTruthy()
  })

  it("keeps the last played move when the other side times out after a rejected attempt", async () => {
    auth.user = { role: "guest", username: "Guest" }
    next({ status: "ended" })
    next({ status: "ready", groups: [] })
    const [played] = archive.transcript.moves
    const rejected = { ply: 2, color: "black", uci: "e7e4", move_done: false,
      answer: { main: "ILLEGAL_MOVE" }, replay_fen: played.replay_fen }
    getGameReview.mockResolvedValueOnce({
      game: { ...archive.game, result: { winner: "white", reason: "timeout" } },
      transcript: { moves: [played, rejected] },
    })
    watch()
    await tick()
    const board = screen.getByRole("region", { name: "Final position" })
    expect(within(board).getByLabelText("Square e4").querySelector("img")).toHaveAttribute("alt", "White pawn")
    expect(screen.getByText("Move 1 · White")).toBeVisible()
    expect(screen.getByText("[e2e4] Move complete")).toBeVisible()
    expect(screen.getByText("Move 1 · Black")).toBeVisible()
    expect(screen.getByText("[e7e4] Illegal move")).toBeVisible()
    expect(board.querySelector(".board-overlay__badge-label")).toHaveTextContent("1")
    expect(board.querySelectorAll(".board-overlay__arrow--success")).toHaveLength(1)
  })

  it("shows the starting position if nobody moved and never invents a missing final board", async () => {
    auth.user = { role: "guest", username: "Guest" }
    for (const moves of [[], [{ ...archive.transcript.moves[0], replay_fen: null }]]) {
      next({ status: "ended" })
      next({ status: "ready", groups: [] })
      getGameReview.mockResolvedValueOnce({ game: { ...archive.game, result: { winner: "black", reason: "resignation" } },
        transcript: { moves } })
      const view = watch()
      await tick()
      if (!moves.length) {
        expect(screen.getByRole("grid").querySelectorAll("img")).toHaveLength(32)
        expect(document.querySelector(".board-overlay")).toBeNull()
        expect(screen.queryByText(/Move 1/)).toBeNull()
      } else {
        expect(screen.queryByRole("grid")).toBeNull()
      }
      expect(screen.getByRole("link", { name: "Review game" })).toHaveAttribute("href", "/game/ABC234/review")
      view.unmount()
    }
  })

  it("requests a fresh review if the viewer changes during navigation", async () => {
    auth.user = { role: "user", username: "Carol" }
    next({ status: "ended" })
    next({ status: "ready", groups: [] })
    getGameReview.mockResolvedValueOnce(archive).mockRejectedValueOnce(new Error("Review unavailable"))
    watch()
    await tick()
    auth.user = { role: "guest", username: "Guest" }
    fireEvent.click(screen.getByRole("link", { name: "Review game" }))
    await tick()
    expect(screen.getByRole("alert")).toHaveTextContent("Review unavailable")
    expect(screen.queryByRole("grid")).toBeNull()
    expect(getGameReview).toHaveBeenCalledTimes(2)
  })

  it("retains the online replay when a piece fails to load and discards late image responses", async () => {
    auth.user = { role: "user", username: "Carol" }
    getGameReview.mockResolvedValue(archive)
    loadSvg.mockResolvedValueOnce({ ok: false })
    next({ status: "ended" })
    const first = watch()
    await tick()
    expect(screen.queryByText(/offline in this tab/)).toBeNull()
    fireEvent.click(screen.getByRole("link", { name: "Review game" }))
    await tick()
    expect(document.querySelector(".piece__image").src).toMatch(/svg$/)
    first.unmount()

    let finish
    loadSvg.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    next({ status: "ended" })
    const second = watch()
    await tick()
    second.unmount()
    expect(loadSvg.mock.lastCall[1].signal.aborted).toBe(true)
    finish({ ok: true, text: async () => "<svg/>" })
    await tick()
  })

  it("checks only public completion before offering a choice of guest access or sign-in", async () => {
    next({ status: "ended" })
    getGamePublicStatus.mockResolvedValueOnce({ state: "completed" })
    auth.actionError = "Unable to start a guest session."
    auth.playAsGuest.mockRejectedValueOnce(new Error())
    watch()
    await tick()
    expect(getGamePublicStatus).toHaveBeenCalledWith("ABC234")
    expect(screen.getByText("The replay is ready")).toBeVisible()
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth/login")
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toBeVisible()
    expect(screen.queryByRole("grid")).toBeNull()
    expect(auth.playAsGuest).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Continue as guest" }))
    await tick()
    expect(auth.playAsGuest).toHaveBeenCalledOnce()
    expect(screen.getByRole("alert")).toHaveTextContent(auth.actionError)
    expect(getGameReview).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("does not promise a replay for a waiting game or a missing code and rechecks on retry", async () => {
    next({ status: "ended" })
    next({ status: "ended" })
    next({ status: "ended" })
    getGamePublicStatus.mockResolvedValueOnce({ state: "waiting" })
      .mockRejectedValueOnce({ status: 404 }).mockResolvedValueOnce({ state: "completed" })
    watch()
    await tick()
    expect(screen.getByText(/no longer live/)).toBeVisible()
    expect(screen.queryByText("Game ended")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await tick()
    expect(screen.getByRole("link", { name: "Back to lobby" })).toHaveAttribute("href", "/lobby")
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await tick()
    expect(screen.getByText("The replay is ready")).toBeVisible()
    expect(getGameReview).not.toHaveBeenCalled()
  })

  it("keeps terminal state after a late approval response and ignores a stale archive failure", async () => {
    auth.user = { role: "user", username: "Carol" }
    next({ status: "approval" })
    let approve, reject
    fetchMock.mockImplementationOnce(() => new Promise(r => { approve = r }))
    next({ status: "ended" })
    getGameReview.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail }))
    const view = watch()
    await tick()
    fireEvent.click(screen.getByText("Request approval"))
    await tick(2500)
    approve(send({ status: "pending" }))
    await tick()
    expect(screen.getByText("Checking the final result…")).toBeVisible()
    view.unmount()
    reject(new Error("stale"))
    await tick()
    expect(vi.getTimerCount()).toBe(0)
  })

  it("ignores late results and rejected requests after navigating away", async () => {
    auth.bootstrapping = true
    watch().unmount()
    auth.bootstrapping = false
    next(position)
    watch().unmount()
    fetchMock.mockRejectedValueOnce(new Error("cancelled"))
    watch().unmount()
    await tick()
    expect(vi.getTimerCount()).toBe(0)
  })
})
