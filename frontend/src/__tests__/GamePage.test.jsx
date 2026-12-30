import { Component } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render as renderWithTestingLibrary, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import GamePage from "../pages/GamePage"

const mockNavigate = vi.hoisted(() => vi.fn())
const mockParams = vi.hoisted(() => ({ gameId: "g-123" }))

const render = (ui) => renderWithTestingLibrary(ui, { wrapper: MemoryRouter })

const mockApi = vi.hoisted(() => ({
  getGame: vi.fn(),
  getGamePublicStatus: vi.fn(),
  getGameState: vi.fn(),
  recoverPendingGameActions: vi.fn(),
  createGameEventsSource: vi.fn(),
  deleteWaitingGame: vi.fn(),
  submitMove: vi.fn(),
  askAny: vi.fn(),
  resignGame: vi.fn(),
}))

const mockAuth = vi.hoisted(() => ({
  useAuth: vi.fn(),
}))

const mockSoundPlayer = vi.hoisted(() => ({
  prime: vi.fn(),
  playCategories: vi.fn(),
}))

const mockGameSounds = vi.hoisted(() => ({
  createGameSoundPlayer: vi.fn(() => mockSoundPlayer),
  announcementSoundCategories: vi.fn((messages = []) => messages),
}))
const mockClipboardWriteText = vi.fn()

vi.mock("react-router", async () => {
  const actual = await vi.importActual("react-router")
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    useParams: () => mockParams,
  }
})

vi.mock("../services/api", () => mockApi)
vi.mock("../hooks/useAuth", () => mockAuth)
vi.mock("../gameSounds", () => mockGameSounds)

const activeState = {
  game_id: "g-123",
  state: "active",
  turn: "white",
  move_number: 1,
  your_color: "white",
  your_fen: "8/8/8/8/8/8/4P3/4K3",
  allowed_moves: ["e2e4"],
  reserve_summary: {
    white: { pawns: 0, knights: 0, bishops: 0, rooks: 0, queens: 0 },
    black: { pawns: 0, knights: 0, bishops: 0, rooks: 0, queens: 0 },
  },
  referee_log: [{ turn: 1, color: "white", announcement: "White to move" }],
  possible_actions: ["move", "ask_any"],
  clock: { white_remaining: 601, black_remaining: 598, active_color: "white" },
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

beforeEach(() => {
  window.localStorage.clear()
  window.scrollTo = vi.fn()
  Object.defineProperty(window.navigator, "clipboard", {
    configurable: true,
    value: { writeText: mockClipboardWriteText },
  })
  mockClipboardWriteText.mockReset()
  mockClipboardWriteText.mockResolvedValue(undefined)
  mockNavigate.mockReset()
  mockParams.gameId = "g-123"
  delete mockParams.gameCode
  Object.values(mockApi).forEach((fn) => fn.mockReset())
  mockSoundPlayer.prime.mockReset()
  mockSoundPlayer.playCategories.mockReset()
  mockGameSounds.createGameSoundPlayer.mockClear()
  mockGameSounds.announcementSoundCategories.mockClear()
  mockAuth.useAuth.mockReturnValue({
    user: { username: "notifil", email: "notifil@example.com", settings: { sound_enabled: true } },
    isAuthenticated: true,
    bootstrapping: false,
  })
  mockApi.getGame.mockResolvedValue({
    game_id: "g-123",
    game_code: "ABC123",
    rule_variant: "berkeley_any",
    state: "active",
    opponent_type: "bot",
    white: { username: "fil", role: "user", connected: true },
    black: {
      username: "llm_gptnano",
      role: "bot",
      connected: true,
      elo: 1342,
      ratings: {
        overall: { elo: 1342 },
        vs_humans: { elo: 1301 },
        vs_bots: { elo: 1333 },
      },
    },
    turn: "white",
    move_number: 1,
    created_at: "2026-04-02T12:00:00Z",
  })
  mockApi.getGameState.mockResolvedValue(activeState)
  mockApi.recoverPendingGameActions.mockResolvedValue(undefined)
  mockApi.getGamePublicStatus.mockResolvedValue({ game_code: "ABC123", state: "active" })
  mockApi.createGameEventsSource.mockReturnValue(null)
  mockApi.deleteWaitingGame.mockResolvedValue({})
  mockApi.submitMove.mockResolvedValue({ move_done: true })
  mockApi.askAny.mockResolvedValue({ has_any: false })
  mockApi.resignGame.mockResolvedValue({ result: { winner: "black", reason: "resignation" } })
})

afterEach(() => {
  cleanup()
})

describe("GamePage", () => {
  it("ends the game page with spectator controls after the game actions", async () => {
    const { container } = render(<GamePage />)
    const actions = await screen.findByRole("heading", { name: "Actions" })
    const controls = container.querySelector("details.spectator-controls")
    expect(actions.compareDocumentPosition(controls)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(controls.nextElementSibling).toBeNull()
  })

  it("renders the committed board while a pending action is being recovered", async () => {
    let finishRecovery
    const pending = new Promise((resolve) => { finishRecovery = resolve })
    mockApi.recoverPendingGameActions.mockImplementationOnce((_, __, onRecovered) => pending.then(onRecovered))
    mockApi.getGameState.mockResolvedValueOnce(activeState)
      .mockResolvedValue({ ...activeState, move_number: 2, turn: "black", possible_actions: [] })

    render(<GamePage />)

    expect(await screen.findByText("your move")).toBeInTheDocument()
    expect(mockApi.getGameState).toHaveBeenCalledTimes(1)
    expect(mockApi.getGameState).toHaveBeenCalledBefore(mockApi.recoverPendingGameActions)
    expect(mockApi.recoverPendingGameActions).toHaveBeenCalledWith("g-123", "notifil", expect.any(Function))
    await act(async () => finishRecovery({ move_done: true }))
    expect(mockApi.getGameState).toHaveBeenCalledTimes(2)
    expect(mockApi.recoverPendingGameActions).toHaveBeenCalledTimes(1)
  })

  it("keeps a failed recovery and a recovery from the previous game out of the current poll", async () => {
    let finishFirstRecovery
    mockApi.recoverPendingGameActions
      .mockImplementationOnce((_, __, onRecovered) => new Promise((resolve) => {
        finishFirstRecovery = () => resolve(onRecovered({ move_done: true }))
      }))
      .mockRejectedValueOnce(new Error("Pending action could not be read"))
    const page = render(<GamePage />)
    expect(await screen.findByText("your move")).toBeInTheDocument()

    mockParams.gameId = "g-456"
    page.rerender(<GamePage />)
    await waitFor(() => expect(mockApi.getGameState).toHaveBeenLastCalledWith("g-456"))
    const count = mockApi.getGameState.mock.calls.length
    await act(async () => finishFirstRecovery())
    expect(mockApi.getGameState).toHaveBeenCalledTimes(count)
  })

  it("lets the first read settle before refreshing for a fast recovery", async () => {
    let failFirstRead
    mockApi.getGameState.mockImplementationOnce(() => new Promise((_, reject) => { failFirstRead = reject }))
    mockApi.recoverPendingGameActions.mockImplementationOnce((_, __, onRecovered) =>
      Promise.resolve().then(() => onRecovered({ move_done: true })))

    render(<GamePage />)

    await act(async () => {})
    expect(mockApi.getGameState).toHaveBeenCalledTimes(1)
    await act(async () => failFirstRead({ message: "Connection interrupted" }))
    expect(await screen.findByText("your move")).toBeInTheDocument()
    expect(mockApi.getGameState).toHaveBeenCalledTimes(2)
  })

  it("shows_signed_in_user_in_header", async () => {
    render(<GamePage />)

    expect(await screen.findByText(/signed in as notifil\./i)).toBeInTheDocument()
  })

  it("redirects_access_denied_completed_games_to_review", async () => {
    mockParams.gameId = "XSM35R"
    mockApi.getGameState.mockRejectedValueOnce({
      status: 403,
      message: "Only participants can access this game.",
    })
    mockApi.getGamePublicStatus.mockResolvedValueOnce({ game_code: "XSM35R", state: "completed" })

    render(<GamePage />)

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith("/game/XSM35R/review", { replace: true })
    })
    expect(mockApi.getGamePublicStatus).toHaveBeenCalledWith("XSM35R")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("keeps_access_error_when_private_game_is_not_completed", async () => {
    mockApi.getGameState.mockRejectedValueOnce({
      status: 403,
      message: "Only participants can access this game.",
    })
    mockApi.getGamePublicStatus.mockResolvedValueOnce({ game_code: "ABC123", state: "active" })

    render(<GamePage />)

    expect(await screen.findByRole("alert")).toHaveTextContent("Only participants can access this game.")
    expect(mockApi.getGamePublicStatus).toHaveBeenCalledWith("g-123")
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it("suggests_refreshing_in_both_game_error_surfaces_after_server_failures", async () => {
    const serverError = {
      status: 520,
      message: "The origin web server returned an invalid or incomplete response to Cloudflare.",
    }
    const refreshGuidance = "The game server didn’t respond as expected. Refresh the page to see the latest game state."
    mockApi.submitMove.mockRejectedValueOnce(serverError)

    const { container } = render(<GamePage />)
    fireEvent.click(await screen.findByRole("button", { name: "Square e2" }))
    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))

    const currentMessage = within(screen.getByLabelText("Current message"))
    expect(await currentMessage.findByRole("alert")).toHaveTextContent(refreshGuidance)

    mockApi.getGameState.mockRejectedValue(serverError)
    fireEvent.focus(window)

    await waitFor(() => expect(container.querySelector(".game-page > .auth-error")).toHaveTextContent(refreshGuidance))
    expect(currentMessage.getByRole("alert")).toHaveTextContent(refreshGuidance)
    expect(screen.queryByText(/Cloudflare/)).not.toBeInTheDocument()
  })

  it("shows_the_game_load_fallback_if_the_request_has_no_error_details", async () => {
    mockApi.getGameState.mockRejectedValueOnce(undefined)

    render(<GamePage />)

    expect(await screen.findByRole("alert")).toHaveTextContent("Unable to load this game right now.")
  })

  it("shows_current_message_above_the_referee_log", async () => {
    render(<GamePage />)

    const currentMessage = await screen.findByLabelText("Current message")
    expect(within(currentMessage).getByLabelText(/^White move \d+$/)).toBeInTheDocument()
    expect(within(currentMessage).getByText("your move")).toBeInTheDocument()
    expect(within(currentMessage).queryByText("White to move")).not.toBeInTheDocument()
    expect(within(currentMessage).queryByText("White")).not.toBeInTheDocument()
    expect(within(currentMessage).getByLabelText("White move 1")).toHaveTextContent("1")
    expect(currentMessage.querySelector(".game-referee-latest__separator")).toBeEmptyDOMElement()
  })

  it("shows_the_last_three_messages_in_numbered_rows_with_arrows_after_the_opening_move", async () => {
    mockApi.getGameState.mockResolvedValue({
      ...activeState,
      move_number: 29,
      referee_turns: [
        { turn: 13, white: [{ messages: ["Move complete"] }], black: [{ messages: ["Move complete"] }] },
        { turn: 14, white: [{ messages: ["Capture at G5"] }], black: [{ messages: ["Capture at G4"] }] },
      ],
    })

    render(<GamePage />)

    const currentMessage = await screen.findByLabelText("Current message")
    const rows = currentMessage.querySelectorAll(".game-referee-latest__timeline-piece")
    expect(rows).toHaveLength(3)
    for (const [index, label] of ["White move 14", "Black move 14", "White move 15"].entries()) {
      const circle = within(rows[index]).getByLabelText(label)
      expect(circle).toHaveTextContent(index === 2 ? "15" : "14")
      expect(circle).toHaveClass(`game-referee-latest__actor--${index === 1 ? "black" : "white"}`)
      expect(rows[index].querySelector(".game-referee-latest__separator")).toHaveTextContent("→")
    }
    expect(within(rows[0]).getByText("capture g5")).toBeInTheDocument()
    expect(within(rows[1]).getByText("capture g4")).toBeInTheDocument()
    expect(within(rows[2]).getByText("your move")).toBeInTheDocument()
    expect(within(currentMessage).queryByText("move complete")).not.toBeInTheDocument()
    expect(within(currentMessage).queryByText(/^(White|Black)$/)).not.toBeInTheDocument()
    expect(currentMessage.querySelector(".game-referee-latest__value--timeline")).toHaveAttribute(
      "aria-label",
      "White move 14: capture g5 → Black move 14: capture g4 → White move 15: your move",
    )
  })

  it("copies_the_game_code_from_the_status_card", async () => {
    render(<GamePage />)

    fireEvent.click(await screen.findByRole("button", { name: "Copy game code ABC123" }))

    await waitFor(() => {
      expect(mockClipboardWriteText).toHaveBeenCalledWith("ABC123")
    })
    expect(await screen.findByRole("status")).toHaveTextContent("Copied")
  })

  it("shows_waiting_message_in_the_current_message_box", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      turn: "black",
      possible_actions: [],
    })

    render(<GamePage />)

    const currentMessage = await screen.findByLabelText("Current message")
    expect(within(currentMessage).getByLabelText(/^Black move \d+$/)).toBeInTheDocument()
    expect(within(currentMessage).getByText("opponent's move")).toBeInTheDocument()
    expect(within(currentMessage).getByLabelText("Black move 1")).toHaveTextContent("1")
    expect(currentMessage.querySelector(".game-referee-latest__separator")).toHaveTextContent("→")
  })

  it("highlights_the_board_shell_when_it_is_your_turn", async () => {
    render(<GamePage />)

    const boardSection = await screen.findByLabelText("Board")
    expect(boardSection.querySelector(".game-board-shell")).toHaveClass("game-board-shell--your-turn")
  })

  it("removes_the_board_shell_highlight_while_waiting_for_the_opponent", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      possible_actions: [],
    })

    render(<GamePage />)

    const boardSection = await screen.findByLabelText("Board")
    expect(boardSection.querySelector(".game-board-shell")).not.toHaveClass("game-board-shell--your-turn")
  })

  it("adds_your_turn_when_the_latest_opponent_announcement_passes_control_to_you", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      move_number: 3,
      referee_log: [
        { turn: 1, color: "white", announcement: "Move complete" },
        { turn: 1, color: "black", announcement: "Capture at F5" },
      ],
    })

    render(<GamePage />)

    const currentMessage = await screen.findByLabelText("Current message")
    expect(within(currentMessage).getByText("move complete")).toBeInTheDocument()
    expect(within(currentMessage).getByText("capture f5")).toBeInTheDocument()
    expect(within(currentMessage).getByText("your move")).toBeInTheDocument()
    expect(within(currentMessage).getAllByLabelText(/^White move \d+$/)).toHaveLength(2)
    expect(within(currentMessage).getByLabelText(/^Black move \d+$/)).toBeInTheDocument()
  })

  it("keeps_wild16_pawn_capture_status_with_the_player_to_move", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      move_number: 4,
      turn: "black",
      your_color: "black",
      possible_actions: ["move"],
      scoresheet: {
        viewer_color: "black",
        last_move_number: 2,
        turns: [
          {
            turn: 2,
            white: [
              {
                kind: "capture",
                actor: "opponent",
                message: "Opponent move — Piece captured at F2",
                messages: ["Piece captured at F2"],
              },
            ],
            black: [
              {
                kind: "status",
                actor: "self",
                message: "No pawn captures",
                messages: ["No pawn captures"],
              },
            ],
          },
        ],
      },
    })

    render(<GamePage />)

    const currentMessage = await screen.findByLabelText("Current message")
    expect(within(currentMessage).getByLabelText(/^White move \d+$/)).toBeInTheDocument()
    expect(within(currentMessage).getByText("piece captured on f2")).toBeInTheDocument()
    expect(within(currentMessage).getByLabelText(/^Black move \d+$/)).toBeInTheDocument()
    expect(within(currentMessage).getByText("no pawn captures, your move")).toBeInTheDocument()
    expect(currentMessage.querySelector(".game-referee-latest__value--timeline")).toHaveAttribute(
      "aria-label",
      "White move 2: piece captured on f2 \u2192 Black move 2: no pawn captures, your move",
    )
  })

  it("polls_every_500ms_while_active", async () => {
    render(<GamePage />)

    await screen.findByText(/Game code:/i)
    expect(mockApi.getGameState).toHaveBeenCalledTimes(1)

    await sleep(650)
    await waitFor(() => expect(mockApi.getGameState).toHaveBeenCalledTimes(2))
  })

  it("uses_game_event_stream_updates_before_falling_back_to_polling", async () => {
    const source = {
      listeners: {},
      addEventListener: vi.fn((eventName, listener) => {
        source.listeners[eventName] = [...(source.listeners[eventName] ?? []), listener]
      }),
      removeEventListener: vi.fn((eventName, listener) => {
        source.listeners[eventName] = (source.listeners[eventName] ?? []).filter((item) => item !== listener)
      }),
      close: vi.fn(),
      emit(eventName) {
        for (const listener of source.listeners[eventName] ?? []) {
          listener({ type: eventName })
        }
      },
      onerror: null,
      onopen: null,
    }
    mockApi.createGameEventsSource.mockReturnValue(source)

    render(<GamePage />)

    await screen.findByText(/Game code:/i)
    await waitFor(() => expect(mockApi.createGameEventsSource).toHaveBeenCalledWith("g-123"))
    const pollCountAfterConnect = mockApi.getGameState.mock.calls.length

    await sleep(650)
    expect(mockApi.getGameState).toHaveBeenCalledTimes(pollCountAfterConnect)

    source.emit("game_changed")
    await waitFor(() => expect(mockApi.getGameState).toHaveBeenCalledTimes(pollCountAfterConnect + 1))

    source.onerror()
    await waitFor(() => expect(mockApi.getGameState.mock.calls.length).toBeGreaterThan(pollCountAfterConnect + 1))
  })

  it.each(["white", "black"])("replaces the expired board when %s misses their first move", async (color) => {
    const source = { addEventListener: vi.fn(), removeEventListener: vi.fn(), close: vi.fn() }
    mockApi.createGameEventsSource.mockReturnValue(source)
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      turn: color,
      move_number: color === "white" ? 1 : 2,
      clock: { ...activeState.clock, active_color: color, opening_remaining: 0 },
    }).mockRejectedValue({ status: 404, message: "Game not found" })

    const { rerender } = render(<GamePage />)
    expect(await screen.findByRole("heading", { name: "Game canceled" })).toBeVisible()
    expect(screen.getByRole("status")).toHaveTextContent(
      (color === "white" ? "White" : "Black") + " didn’t make their first move within 60 seconds."
    )
    expect(screen.getByRole("link", { name: "Back to lobby" })).toHaveAttribute("href", "/lobby")
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.queryByLabelText("Game clocks")).toBeNull()
    expect(screen.queryByText(/must move within/)).toBeNull()
    expect(screen.queryByRole("button", { name: "Square e2" })).toBeNull()
    expect(source.close).toHaveBeenCalledOnce()
    fireEvent.focus(window)
    expect(mockApi.getGameState).toHaveBeenCalledTimes(2)

    mockParams.gameId = "different"
    mockApi.getGameState.mockResolvedValue(activeState)
    rerender(<GamePage />)
    expect(await screen.findByLabelText("Game clocks")).toBeVisible()
    expect(screen.queryByText("Game canceled")).toBeNull()
  })

  it("does not call an unknown link or a later disappearance an opening timeout", async () => {
    const missing = { status: 404, message: "Game not found" }
    mockApi.getGameState.mockRejectedValueOnce(missing)
    const { rerender } = render(<GamePage />)
    expect(await screen.findByRole("alert")).toHaveTextContent("Game not found")
    mockParams.gameId = "another"
    mockApi.getGameState.mockResolvedValueOnce({ ...activeState, move_number: 10 }).mockRejectedValue(missing)
    rerender(<GamePage />)
    await screen.findByLabelText("Game clocks")
    fireEvent.focus(window)
    expect(await screen.findByRole("alert")).toHaveTextContent("Game not found")
    expect(screen.queryByText("Game canceled")).toBeNull()
  })

  it("waits for the server at zero and accepts a timely first move", async () => {
    let finish
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState, clock: { ...activeState.clock, opening_remaining: 0 },
    }).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    render(<GamePage />)
    await waitFor(() => expect(finish).toBeTypeOf("function"))
    expect(screen.queryByText("Game canceled")).toBeNull()
    expect(screen.queryByText(/must move within 0s/)).toBeNull()
    await act(async () => finish({
      ...activeState, turn: "black", move_number: 2,
      clock: { ...activeState.clock, active_color: "black", opening_remaining: 60 },
    }))
    expect(await screen.findByText(/Black must move within/)).toBeVisible()
  })

  it("rechecks the opening when a late move finds the game already removed", async () => {
    const missing = { status: 404, message: "Game not found" }
    mockApi.createGameEventsSource.mockReturnValue({ addEventListener: vi.fn(), removeEventListener: vi.fn(), close: vi.fn() })
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState, clock: { ...activeState.clock, opening_remaining: 1 },
    }).mockRejectedValue(missing)
    mockApi.submitMove.mockRejectedValueOnce(missing)
    render(<GamePage />)
    fireEvent.click(await screen.findByRole("button", { name: "Square e2" }))
    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))
    expect(await screen.findByText(/White didn’t make their first move/)).toBeVisible()
    expect(screen.queryByText("Game not found")).toBeNull()
  })

  it("returns to the Arena when its pairing disappears", async () => {
    const arena = { code: "ABCDEF", game: "game-id", id: "event-id" }
    mockApi.getGameState.mockRejectedValueOnce({ status: 404, message: "Game not found" })
    renderWithTestingLibrary(<MemoryRouter initialEntries={[{ pathname: "/game/ABC123", state: { arena } }]}><GamePage /></MemoryRouter>)
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/tournaments/ABCDEF", {
      replace: true, state: { returned: arena.game, tournamentId: arena.id },
    }))
    expect(screen.queryByText("Game canceled")).toBeNull()
  })

  it("refreshes_authoritative_state_when_the_displayed_clock_expires", async () => {
    const expiredState = {
      ...activeState,
      turn: "black",
      move_number: 7,
      your_color: "black",
      possible_actions: ["move"],
      clock: { white_remaining: 180, black_remaining: 0, active_color: "black" },
    }
    mockApi.getGameState
      .mockResolvedValueOnce(expiredState)
      .mockResolvedValue({
        ...expiredState,
        state: "completed",
        possible_actions: [],
        result: { winner: "white", reason: "timeout" },
        clock: { white_remaining: 180, black_remaining: 0, active_color: null },
      })

    render(<GamePage />)

    const summary = await screen.findByLabelText("Completed game summary")
    expect(within(summary).getByText("You lost by timeout")).toBeInTheDocument()
    expect(within(summary).getByText("White wins by timeout")).toBeInTheDocument()
    expect(mockApi.getGameState.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it("refreshes_active_game_state_when_the_tab_regains_focus", async () => {
    render(<GamePage />)

    await screen.findByText(/Game code:/i)
    const callsBeforeFocus = mockApi.getGameState.mock.calls.length

    window.dispatchEvent(new Event("focus"))

    await waitFor(() => expect(mockApi.getGameState.mock.calls.length).toBeGreaterThan(callsBeforeFocus))
  })

  it("keeps_current_message_from_staying_in_loading_state_after_silent_poll_races_initial_load", async () => {
    let resolveInitialState
    mockApi.getGameState.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveInitialState = resolve
        }),
    )

    render(<GamePage />)

    expect(mockApi.getGameState).toHaveBeenCalledTimes(1)
    await sleep(650)
    expect(mockApi.getGameState).toHaveBeenCalledTimes(1)

    resolveInitialState(activeState)

    const currentMessage = await screen.findByLabelText("Current message")
    await waitFor(() => {
      expect(within(currentMessage).queryByText("Loading game state…")).not.toBeInTheDocument()
      expect(within(currentMessage).getByText("your move")).toBeInTheDocument()
    })
  })

  it("does_not_let_fast_fallback_polling_starve_completed_state_after_submit", async () => {
    let resolveBackgroundPoll
    let resolveCompletedPoll
    const completedState = {
      ...activeState,
      state: "completed",
      turn: "black",
      move_number: 2,
      allowed_moves: [],
      possible_actions: [],
      result: { winner: "white", reason: "checkmate" },
      clock: { white_remaining: 601, black_remaining: 598, active_color: null },
      referee_turns: [
        {
          turn: 1,
          white: [{ messages: ["Move complete", "Checkmate — White wins"] }],
          black: [],
        },
      ],
    }
    mockApi.getGameState
      .mockResolvedValueOnce(activeState)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveBackgroundPoll = resolve
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveCompletedPoll = resolve
          }),
      )
      .mockResolvedValue(completedState)

    render(<GamePage />)

    await screen.findByRole("button", { name: "Square e2" })
    await sleep(650)
    await waitFor(() => expect(mockApi.getGameState).toHaveBeenCalledTimes(2))

    fireEvent.click(screen.getByRole("button", { name: "Square e2" }))
    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))

    await waitFor(() => expect(mockApi.submitMove).toHaveBeenCalledWith("g-123", "e2e4", "notifil"))
    await waitFor(() => expect(mockApi.getGameState).toHaveBeenCalledTimes(3))

    await sleep(650)
    expect(mockApi.getGameState).toHaveBeenCalledTimes(3)

    resolveCompletedPoll(completedState)

    const summary = await screen.findByLabelText("Completed game summary")
    expect(within(summary).getByText("You won by checkmate")).toBeInTheDocument()

    resolveBackgroundPoll(activeState)
  })

  it("shows_completed_summary_from_game_over_submit_response_before_followup_poll_returns", async () => {
    let resolveFollowupPoll
    const completedFinalState = {
      ...activeState,
      state: "completed",
      turn: "black",
      move_number: 2,
      your_fen: "4k3/8/8/8/4P3/8/8/4K3",
      allowed_moves: [],
      possible_actions: [],
      result: { winner: "white", reason: "checkmate" },
      clock: { white_remaining: 612, black_remaining: 588, active_color: null },
    }
    window.localStorage.setItem("phantoms_g-123", JSON.stringify({ placements: { d5: "q" } }))
    mockApi.getGameState
      .mockResolvedValueOnce(activeState)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFollowupPoll = resolve
          }),
      )
      .mockResolvedValue(completedFinalState)
    mockApi.submitMove.mockResolvedValueOnce({
      move_done: true,
      game_over: true,
      special_announcement: "CHECKMATE_WHITE_WINS",
      turn: "black",
      clock: { white_remaining: 612, black_remaining: 588, active_color: null },
    })

    render(<GamePage />)

    await screen.findByRole("button", { name: "Square e2" })
    await waitFor(() => expect(screen.getByRole("button", { name: "Square d5" })).toHaveClass("square--phantom"))
    fireEvent.click(screen.getByRole("button", { name: "Square e2" }))
    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))

    const summary = await screen.findByLabelText("Completed game summary")
    expect(within(summary).getByText("You won by checkmate")).toBeInTheDocument()
    expect(within(summary).getByText("White wins by checkmate")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Square d5" })).not.toHaveClass("square--phantom")

    resolveFollowupPoll({
      ...activeState,
      turn: "black",
      possible_actions: [],
      allowed_moves: [],
    })

    await sleep(50)
    expect(screen.getByLabelText("Completed game summary")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Square d5" })).not.toHaveClass("square--phantom")

    await waitFor(() => expect(mockApi.getGameState.mock.calls.length).toBeGreaterThanOrEqual(3), { timeout: 1200 })
    expect(within(screen.getByRole("button", { name: "Square e4" })).getByAltText("White pawn")).toBeInTheDocument()
    expect(within(screen.getByRole("button", { name: "Square e8" })).getByAltText("Black king")).toBeInTheDocument()
    await waitFor(() => {
      expect(JSON.parse(window.localStorage.getItem("phantoms_g-123")).placements).toEqual({})
    })
  })

  it("shows_rand_stalemate_win_from_game_over_submit_response", async () => {
    let resolveFollowupPoll
    const completedFinalState = {
      ...activeState,
      state: "completed",
      turn: null,
      your_fen: "4k3/8/8/8/4P3/8/8/4K3",
      allowed_moves: [],
      possible_actions: [],
      result: { winner: "white", reason: "stalemate" },
      clock: { white_remaining: 612, black_remaining: 588, active_color: null },
    }
    mockApi.getGameState
      .mockResolvedValueOnce(activeState)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFollowupPoll = resolve
          }),
      )
      .mockResolvedValue(completedFinalState)
    mockApi.submitMove.mockResolvedValueOnce({
      move_done: true,
      game_over: true,
      special_announcement: "STALEMATE_WHITE_WINS",
      turn: null,
      clock: { white_remaining: 612, black_remaining: 588, active_color: null },
    })

    render(<GamePage />)

    await screen.findByRole("button", { name: "Square e2" })
    fireEvent.click(screen.getByRole("button", { name: "Square e2" }))
    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))

    const summary = await screen.findByLabelText("Completed game summary")
    expect(within(summary).getByText("You won by stalemate")).toBeInTheDocument()
    expect(within(summary).getByText("White wins by stalemate")).toBeInTheDocument()

    resolveFollowupPoll(completedFinalState)
  })

  it("hides_and_clears_phantoms_when_a_completed_game_loads", async () => {
    window.localStorage.setItem("phantoms_g-123", JSON.stringify({ placements: { d5: "q" } }))
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      state: "completed",
      your_fen: "4k3/8/8/8/4P3/8/8/4K3",
      allowed_moves: [],
      possible_actions: [],
      result: { winner: "white", reason: "checkmate" },
      clock: { white_remaining: 612, black_remaining: 588, active_color: null },
    })

    render(<GamePage />)

    await screen.findByLabelText("Completed game summary")
    expect(screen.getByRole("button", { name: "Square d5" })).not.toHaveClass("square--phantom")
    expect(within(screen.getByRole("button", { name: "Square e4" })).getByAltText("White pawn")).toBeInTheDocument()
    expect(within(screen.getByRole("button", { name: "Square e8" })).getByAltText("Black king")).toBeInTheDocument()
    await waitFor(() => {
      expect(JSON.parse(window.localStorage.getItem("phantoms_g-123")).placements).toEqual({})
    })
  })

  it("submits_two_click_move_and_repolls", async () => {
    render(<GamePage />)

    await screen.findByRole("button", { name: "Square e2" })

    fireEvent.click(screen.getByRole("button", { name: "Square e2" }))
    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))

    await waitFor(() => {
      expect(mockApi.submitMove).toHaveBeenCalledWith("g-123", "e2e4", "notifil")
      expect(mockApi.getGameState.mock.calls.length).toBeGreaterThanOrEqual(2)
    })

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Square e2" })).toHaveClass("square--last-move")
      expect(screen.getByRole("button", { name: "Square e4" })).toHaveClass("square--last-move")
    })
  })

  it("submits_legal_moves_from_touch_drag", async () => {
    render(<GamePage />)

    const source = await screen.findByRole("button", { name: "Square e2" })
    const target = screen.getByRole("button", { name: "Square e4" })

    fireEvent.pointerDown(source, { button: 0, buttons: 1, pointerId: 21, pointerType: "touch", clientX: 10, clientY: 10 })
    fireEvent.pointerMove(target, { button: 0, buttons: 1, pointerId: 21, pointerType: "touch", clientX: 20, clientY: 20 })

    expect(source).toHaveClass("square--highlighted")
    expect(target).toHaveClass("square--highlighted")
    expect(document.querySelector(".game-drag-preview")).toBeInTheDocument()

    fireEvent.pointerUp(target, { button: 0, buttons: 0, pointerId: 21, pointerType: "touch", clientX: 20, clientY: 20 })

    await waitFor(() => {
      expect(mockApi.submitMove).toHaveBeenCalledWith("g-123", "e2e4", "notifil")
    })
    expect(document.querySelector(".game-drag-preview")).not.toBeInTheDocument()
  })

  it("shows_only_backend_legal_move_dots_for_the_selected_piece", async () => {
    render(<GamePage />)

    await screen.findByRole("button", { name: "Square e2" })
    fireEvent.click(screen.getByRole("button", { name: "Square e2" }))

    const e3 = screen.getAllByRole("button", { name: "Square e3" }).at(-1)
    const e4 = screen.getAllByRole("button", { name: "Square e4" }).at(-1)

    expect(e4.querySelector(".square__move-dot")).toBeTruthy()
    expect(e3.querySelector(".square__move-dot")).toBeFalsy()
  })

  it("shows_all_backend_legal_targets_for_a_selected_kriegspiel_pawn", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      your_fen: "8/8/8/8/4P3/8/8/4K3",
      allowed_moves: ["e4d5", "e4e5", "e4f5"],
    })

    render(<GamePage />)

    await screen.findByRole("button", { name: "Square e4" })
    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))

    const d5 = screen.getAllByRole("button", { name: "Square d5" }).at(-1)
    const e5 = screen.getAllByRole("button", { name: "Square e5" }).at(-1)
    const f5 = screen.getAllByRole("button", { name: "Square f5" }).at(-1)

    expect(d5).toHaveClass("square--suggested")
    expect(e5).toHaveClass("square--suggested")
    expect(f5).toHaveClass("square--suggested")
    expect(e5.querySelector(".square__move-dot")).toBeTruthy()
  })

  it("allows_selecting_a_backend_legal_source_square_even_when_the_piece_is_not_visible", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      your_fen: "8/8/8/8/8/8/8/4K3",
      allowed_moves: ["e4d5", "e4f5"],
    })

    render(<GamePage />)

    await screen.findByRole("button", { name: "Square e4" })
    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))

    expect(screen.getByRole("button", { name: "Square e4" })).toHaveClass("square--highlighted")
    expect(screen.getByRole("button", { name: "Square d5" })).toHaveClass("square--suggested")
    expect(screen.getByRole("button", { name: "Square f5" })).toHaveClass("square--suggested")
  })

  it("highlights_illegal_move_squares_in_red", async () => {
    mockApi.submitMove.mockResolvedValueOnce({ move_done: false })

    render(<GamePage />)

    await screen.findByRole("button", { name: "Square e2" })
    fireEvent.click(screen.getByRole("button", { name: "Square e2" }))
    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))

    await waitFor(() => {
      expect(mockApi.submitMove).toHaveBeenCalledWith("g-123", "e2e4", "notifil")
    })

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Square e2" })).toHaveClass("square--illegal")
      expect(screen.getByRole("button", { name: "Square e4" })).toHaveClass("square--illegal")
    })
    const currentMessage = screen.getByLabelText("Current message")
    expect(within(currentMessage).getByLabelText(/^White move \d+$/)).toBeInTheDocument()
    expect(within(currentMessage).getByText("illegal move")).toBeInTheDocument()
    expect(within(currentMessage).queryByText("Illegal move. Try a different move.")).not.toBeInTheDocument()
  })

  it("does_not_submit_a_stale_selected_move_after_allowed_targets_change", async () => {
    let authoritativeState = {
      ...activeState,
      turn: "black",
      move_number: 3,
      your_color: "black",
      your_fen: "8/8/8/4p3/8/8/8/4k3 b - - 0 1",
      allowed_moves: ["e5e4"],
      possible_actions: ["move"],
      referee_turns: [
        {
          turn: 2,
          white: [{ messages: ["Move complete"] }],
          black: [{ messages: ["Move complete"] }],
        },
      ],
    }
    mockApi.getGameState.mockImplementation(() => Promise.resolve(authoritativeState))

    render(<GamePage />)

    await screen.findByRole("button", { name: "Square e5" })
    fireEvent.click(screen.getByRole("button", { name: "Square e5" }))
    expect(screen.getByRole("button", { name: "Square e4" })).toHaveClass("square--suggested")

    authoritativeState = {
      ...authoritativeState,
      allowed_moves: ["e5e6"],
    }

    await sleep(650)
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Square e6" })).toHaveClass("square--suggested")
    })

    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))

    expect(mockApi.submitMove).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Square e5" })).not.toHaveClass("square--highlighted")
  })

  it("clears_a_local_illegal_move_message_when_the_authoritative_turn_advances", async () => {
    let authoritativeState = activeState
    mockApi.getGameState.mockImplementation(() => Promise.resolve(authoritativeState))
    mockApi.submitMove.mockResolvedValueOnce({ move_done: false })

    render(<GamePage />)

    await screen.findByRole("button", { name: "Square e2" })
    fireEvent.click(screen.getByRole("button", { name: "Square e2" }))
    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))

    const currentMessage = await screen.findByLabelText("Current message")
    await waitFor(() => expect(within(currentMessage).getByText("illegal move")).toBeInTheDocument())

    authoritativeState = {
      ...activeState,
      turn: "black",
      move_number: 2,
      possible_actions: [],
      referee_turns: [
        {
          turn: 1,
          white: [{ messages: ["Move complete"] }],
          black: [],
        },
      ],
    }

    await sleep(650)
    await waitFor(() => {
      expect(mockApi.getGameState.mock.calls.length).toBeGreaterThanOrEqual(2)
      expect(within(currentMessage).queryByText("illegal move")).not.toBeInTheDocument()
    })
    expect(within(currentMessage).getByText("opponent's move")).toBeInTheDocument()
  })

  it("clears_previous_game_referee_state_while_loading_a_new_game_route", async () => {
    mockParams.gameId = "OLD111"
    mockApi.getGame.mockImplementation((gameRef) => Promise.resolve({
      game_id: gameRef,
      game_code: gameRef,
      rule_variant: "wild16",
      state: "active",
      opponent_type: "bot",
      white: { username: "fil", role: "user", connected: true },
      black: { username: "randobot", role: "bot", connected: true },
      turn: "white",
      move_number: 3,
      created_at: "2026-04-02T12:00:00Z",
    }))
    mockApi.getGameState.mockImplementation((gameRef) => {
      if (gameRef === "OLD111") {
        return Promise.resolve({
          ...activeState,
          game_id: "old-game",
          rule_variant: "wild16",
          referee_turns: [
            {
              turn: 3,
              white: [{ messages: ["Illegal move"] }],
              black: [],
            },
          ],
        })
      }
      return Promise.resolve({
        ...activeState,
        game_id: "new-game",
        rule_variant: "wild16",
        move_number: 5,
        referee_turns: [
          {
            turn: 3,
            white: [{ messages: ["1 pawn try"] }],
            black: [],
          },
        ],
      })
    })

    const { rerender } = render(<GamePage />)

    expect(await screen.findByText("Illegal move")).toBeInTheDocument()

    mockParams.gameId = "2CX43N"
    rerender(<GamePage />)

    await waitFor(() => {
      expect(screen.queryByText("Illegal move")).not.toBeInTheDocument()
    })
    await waitFor(() => {
      expect(mockApi.getGameState).toHaveBeenCalledWith("2CX43N")
    })

    expect(await screen.findAllByText(/1 pawn try/)).not.toHaveLength(0)
    expect(screen.queryByText(/illegal move/i)).not.toBeInTheDocument()
    expect(mockApi.recoverPendingGameActions).toHaveBeenCalledWith("new-game", "notifil", expect.any(Function))
  })

  it("keeps_wild16_pawn_try_counts_as_announcements_not_numeric_codes", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      rule_variant: "wild16",
      possible_actions: ["move"],
      referee_turns: [
        {
          turn: 3,
          white: [{ messages: ["2 pawn tries"] }],
          black: [],
        },
      ],
    })

    render(<GamePage />)

    const currentMessage = await screen.findByLabelText("Current message")
    expect(within(currentMessage).getByText("2 pawn tries, your move")).toBeInTheDocument()
    expect(within(currentMessage).queryByText("move complete")).not.toBeInTheDocument()
    expect(within(currentMessage).queryByText("illegal move")).not.toBeInTheDocument()
  })

  it("adds_your_turn_to_the_current_side_turn_start_announcement", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      referee_turns: [
        {
          turn: 1,
          white: [{ messages: ["Move complete"] }],
          black: [{ messages: ["Has pawn captures", "Capture at D4"] }],
        },
        {
          turn: 2,
          white: [{ messages: ["No pawn captures"] }],
          black: [],
        },
      ],
    })

    render(<GamePage />)

    const currentMessage = await screen.findByLabelText("Current message")
    expect(within(currentMessage).getByText("no pawn captures, your move")).toBeInTheDocument()
    expect(within(currentMessage).queryByText("opponent's move")).not.toBeInTheDocument()
  })

  it("keeps_only_the_last_meaningful_statement_per_side_in_the_timeline", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      move_number: 4,
      turn: "black",
      your_color: "white",
      possible_actions: [],
      referee_turns: [
        {
          turn: 1,
          white: [{ messages: ["Move complete", "Capture at D4"] }],
          black: [{ messages: ["Move complete", "Check on long diagonal"] }],
        },
        {
          turn: 2,
          white: [
            { messages: ["Opponent asked any pawn captures"] },
            { messages: ["No pawn captures"] },
            { messages: ["Illegal move"] },
            { messages: ["Move attempt"] },
            { messages: ["Move complete"] },
          ],
          black: [],
        },
      ],
    })

    render(<GamePage />)

    const currentMessage = await screen.findByLabelText("Current message")
    const timeline = currentMessage.querySelector(".game-referee-latest__value--timeline")
    expect(timeline).toHaveAttribute(
      "aria-label",
      "Black move 1: move complete, check on long diagonal → White move 2: move complete → Black move 2: opponent's move"
    )
    expect(within(currentMessage).queryByText("illegal move")).not.toBeInTheDocument()
    expect(within(currentMessage).queryByText("move attempt")).not.toBeInTheDocument()
    expect(within(currentMessage).queryByText("opponent asked any pawn captures")).not.toBeInTheDocument()
  })

  it("strips_compound_referee_strings_down_to_the_clean_last_announcements", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      move_number: 4,
      turn: "black",
      your_color: "white",
      possible_actions: [],
      referee_turns: [
        {
          turn: 1,
          black: [{ messages: ["Move complete, Rank check, Move attempt — Move complete · Check on rank"] }],
          white: [],
        },
        {
          turn: 2,
          white: [{ messages: ["Move complete, Opponent move — Move complete"] }],
          black: [],
        },
      ],
    })

    render(<GamePage />)

    const currentMessage = await screen.findByLabelText("Current message")
    const timeline = currentMessage.querySelector(".game-referee-latest__value--timeline")
    expect(timeline).toHaveAttribute(
      "aria-label",
      "Black move 1: move complete, check on rank → White move 2: move complete → Black move 2: opponent's move"
    )
    expect(within(currentMessage).queryByText("move attempt")).not.toBeInTheDocument()
    expect(within(currentMessage).queryByText("opponent move")).not.toBeInTheDocument()
    expect(within(currentMessage).queryByText("rank check")).not.toBeInTheDocument()
  })

  it("deduplicates_repeated_announcements_inside_compound_current_message_strings", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      turn: "black",
      your_color: "white",
      possible_actions: [],
      referee_turns: [
        {
          turn: 1,
          black: [{ messages: ["Has pawn captures, Has pawn captures, Move complete, Move complete, Check on file, File check"] }],
          white: [],
        },
      ],
    })

    render(<GamePage />)

    const currentMessage = await screen.findByLabelText("Current message")
    const timeline = currentMessage.querySelector(".game-referee-latest__value--timeline")
    expect(timeline).toHaveAttribute(
      "aria-label",
      "Black move 1: move complete, check on file"
    )
    expect(within(currentMessage).queryByText(/^file check$/i)).not.toBeInTheDocument()
  })

  it("drops_turn_start_pawn_capture_status_after_illegal_attempts", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      referee_turns: [
        {
          turn: 1,
          white: [{ messages: ["1 pawn try, Move attempt — Illegal move"] }],
          black: [],
        },
      ],
    })

    render(<GamePage />)

    const currentMessage = await screen.findByLabelText("Current message")
    const timeline = currentMessage.querySelector(".game-referee-latest__value--timeline")
    expect(timeline).toHaveAttribute("aria-label", "White move 1: illegal move")
    expect(within(currentMessage).queryByText("1 pawn try")).not.toBeInTheDocument()
    expect(within(currentMessage).queryByText("your move")).not.toBeInTheDocument()
  })

  it("normalizes_capture_done_and_check_variants_inside_current_message_strings", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      turn: "white",
      referee_turns: [
        {
          turn: 1,
          white: [{ messages: ["Capture done at D4, Move complete, Long-diagonal check"] }],
          black: [],
        },
      ],
    })

    render(<GamePage />)

    const currentMessage = await screen.findByLabelText("Current message")
    const timeline = currentMessage.querySelector(".game-referee-latest__value--timeline")
    expect(timeline).toHaveAttribute(
      "aria-label",
      "White move 1: move complete, capture d4, check on long diagonal"
    )
    expect(within(currentMessage).queryByText(/capture done at/i)).not.toBeInTheDocument()
    expect(within(currentMessage).queryByText(/long-diagonal check/i)).not.toBeInTheDocument()
  })

  it("normalizes_cincinnati_capture_announcements_inside_current_message_strings", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      turn: "black",
      your_color: "white",
      possible_actions: [],
      referee_turns: [
        {
          turn: 1,
          black: [{ messages: ["Has pawn capture, Piece captured at D4"] }],
          white: [],
        },
      ],
    })

    render(<GamePage />)

    const currentMessage = await screen.findByLabelText("Current message")
    const timeline = currentMessage.querySelector(".game-referee-latest__value--timeline")
    expect(timeline).toHaveAttribute(
      "aria-label",
      "Black move 1: piece captured on d4"
    )
  })

  it.each(["pawn", "piece"])("preserves_the_rand_%s_capture_in_current_message", async (category) => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      rule_variant: "rand",
      turn: "black",
      move_number: 6,
      possible_actions: [],
      referee_turns: [
        {
          turn: 2,
          white: [],
          black: [{ messages: ["Move complete"] }],
        },
        {
          turn: 3,
          white: [{ answer: {
            main: "CAPTURE_DONE",
            capture_square: "c5",
            captured_piece_announcement: category,
          } }],
          black: [{ messages: ["Pawn tries from B7, D7"] }],
        },
      ],
    })

    render(<GamePage />)

    const currentMessage = await screen.findByLabelText("Current message")
    expect(within(currentMessage).getByText(`${category} captured on c5`)).toBeInTheDocument()
    expect(within(currentMessage).getByText("pawn tries from b7, d7, opponent's move")).toBeInTheDocument()
    expect(currentMessage.querySelector(".game-referee-latest__value--timeline")).toHaveAttribute(
      "aria-label",
      `Black move 2: move complete → White move 3: ${category} captured on c5 → Black move 3: pawn tries from b7, d7, opponent's move`
    )
  })

  it("does_not_append_an_old_pawn_try_square_to_a_later_capture", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      rule_variant: "rand",
      your_color: "white",
      turn: "black",
      move_number: 8,
      possible_actions: [],
      referee_turns: [
        {
          turn: 3,
          white: [{ messages: ["Pawn captured at C5"] }],
          black: [
            { messages: ["Pawn tries from B7, D7"] },
            { messages: ["Pawn captured at C6"] },
          ],
        },
        {
          turn: 4,
          white: [{ messages: ["No pawn captures"] }, { messages: ["Move complete"] }],
          black: [{ messages: ["No pawn captures"] }],
        },
      ],
    })

    render(<GamePage />)

    const currentMessage = await screen.findByLabelText("Current message")
    expect(within(currentMessage).getByText("pawn captured on c6")).toBeInTheDocument()
    expect(currentMessage).not.toHaveTextContent(/d7/i)
    expect(currentMessage.querySelector(".game-referee-latest__value--timeline")).toHaveAttribute(
      "aria-label",
      "Black move 3: pawn captured on c6 → White move 4: move complete → Black move 4: no pawn captures, opponent's move"
    )
  })

  it("shows_submitting_move_inside_the_last_current_message_statement", async () => {
    let resolveSubmit
    const stateWithNoPawnCaptures = {
      ...activeState,
      referee_turns: [
        {
          turn: 1,
          white: [{ messages: ["No pawn captures"] }],
          black: [],
        },
      ],
    }
    mockApi.getGameState.mockResolvedValue(stateWithNoPawnCaptures)
    mockApi.submitMove.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSubmit = resolve
        })
    )

    render(<GamePage />)

    await screen.findByRole("button", { name: "Square e2" })
    await waitFor(() => {
      const currentMessage = screen.getByLabelText("Current message")
      const timeline = currentMessage.querySelector(".game-referee-latest__value--timeline")
      expect(timeline).toHaveAttribute("aria-label", "White move 1: no pawn captures, your move")
    })
    fireEvent.click(screen.getByRole("button", { name: "Square e2" }))
    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))

    await waitFor(() => {
      expect(mockApi.submitMove).toHaveBeenCalledWith("g-123", "e2e4", "notifil")
    })

    const currentMessage = screen.getByLabelText("Current message")
    const timeline = currentMessage.querySelector(".game-referee-latest__value--timeline")
    expect(timeline).toHaveAttribute("aria-label", "White move 1: no pawn captures, submitting move")
    expect(within(currentMessage).queryByText("Submitting action…")).not.toBeInTheDocument()

    resolveSubmit({ move_done: true })
    await waitFor(() => expect(mockApi.getGameState.mock.calls.length).toBeGreaterThanOrEqual(2))
  })

  it("clears_submitting_move_when_polling_confirms_the_move_completed", async () => {
    let authoritativeState = {
      ...activeState,
      referee_turns: [
        {
          turn: 1,
          white: [{ messages: ["No pawn captures"] }],
          black: [],
        },
      ],
    }
    mockApi.getGameState.mockImplementation(() => Promise.resolve(authoritativeState))
    mockApi.submitMove.mockImplementationOnce(() => new Promise(() => {}))

    render(<GamePage />)

    await screen.findByRole("button", { name: "Square e2" })
    fireEvent.click(screen.getByRole("button", { name: "Square e2" }))
    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))

    await waitFor(() => {
      expect(mockApi.submitMove).toHaveBeenCalledWith("g-123", "e2e4", "notifil")
    })

    const currentMessage = screen.getByLabelText("Current message")
    await waitFor(() => {
      const timeline = currentMessage.querySelector(".game-referee-latest__value--timeline")
      expect(timeline).toHaveAttribute("aria-label", "White move 1: no pawn captures, submitting move")
    })

    authoritativeState = {
      ...activeState,
      turn: "black",
      move_number: 2,
      possible_actions: [],
      your_fen: "8/8/8/8/4P3/8/8/4K3",
      referee_turns: [
        {
          turn: 1,
          white: [{ messages: ["Move complete"] }],
          black: [],
        },
      ],
    }

    await sleep(650)

    await waitFor(() => {
      const timeline = currentMessage.querySelector(".game-referee-latest__value--timeline")
      expect(timeline).not.toHaveAttribute("aria-label", expect.stringContaining("submitting move"))
      expect(timeline).toHaveAttribute("aria-label", expect.stringContaining("opponent's move"))
    })
    expect(screen.getByRole("button", { name: "Square e2" })).toHaveClass("square--last-move")
    expect(screen.getByRole("button", { name: "Square e4" })).toHaveClass("square--last-move")
  })

  it("gates_promotion_with_modal_and_appends_suffix", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      your_fen: "8/P7/8/8/8/8/8/8",
      allowed_moves: ["a7a8q", "a7a8r", "a7a8b", "a7a8n"],
    })

    render(<GamePage />)
    await screen.findByRole("button", { name: "Square a7" })

    fireEvent.click(screen.getByRole("button", { name: "Square a7" }))
    fireEvent.click(screen.getByRole("button", { name: "Square a8" }))

    expect(screen.getByRole("dialog", { name: "Choose promotion piece" })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Knight" }))

    await waitFor(() => {
      expect(mockApi.submitMove).toHaveBeenCalledWith("g-123", "a7a8n", "notifil")
    })
  })

  it("gates_black_pawn_promotion_when_crazyhouse_fen_contains_promoted_markers", async () => {
    mockApi.getGame.mockResolvedValueOnce({
      game_id: "g-123",
      game_code: "ABC123",
      rule_variant: "crazykrieg",
      state: "active",
      opponent_type: "user",
      white: { username: "fil", role: "user", connected: true },
      black: { username: "opponent", role: "user", connected: true },
      turn: "black",
      move_number: 33,
      created_at: "2026-04-02T12:00:00Z",
    })
    mockApi.getGameState.mockResolvedValue({
      ...activeState,
      turn: "black",
      move_number: 33,
      your_color: "black",
      your_fen: "r1b1kbnr/p6p/1p4p1/2p5/3q4/2q5/q~1p5/8 b - - 0 1",
      allowed_moves: ["c2c1q", "c2c1r", "c2c1b", "c2c1n"],
      possible_actions: ["move"],
      clock: { white_remaining: 601, black_remaining: 598, active_color: "black" },
    })

    render(<GamePage />)
    await screen.findByRole("button", { name: "Square c2" })

    fireEvent.click(screen.getByRole("button", { name: "Square c2" }))
    fireEvent.click(screen.getByRole("button", { name: "Square c1" }))

    expect(screen.getByRole("dialog", { name: "Choose promotion piece" })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Queen" }))

    await waitFor(() => {
      expect(mockApi.submitMove).toHaveBeenCalledWith("g-123", "c2c1q", "notifil")
    })
  })

  it("shows_clocks_below_the_board", async () => {
    render(<GamePage />)

    const boardSection = await screen.findByLabelText("Board")
    const clocks = await screen.findByLabelText(/Game clocks/i)
    const boardShell = boardSection.querySelector(".game-board-shell")

    expect(boardShell).toBeInTheDocument()
    expect(boardShell.compareDocumentPosition(clocks) & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(clocks).getByText(/10:0[01]/)).toBeInTheDocument()
    expect(screen.getByText("9:58")).toBeInTheDocument()
    expect(clocks.querySelector(".game-clock--active")).toHaveTextContent("White")
  })

  it("keeps_referee_log_stuck_to_new_entries_until_user_scrolls_away", async () => {
    const firstState = {
      ...activeState,
      referee_log: [{ turn: 1, color: "white", announcement: "White to move" }],
    }
    const secondState = {
      ...activeState,
      referee_log: [
        { turn: 1, color: "white", announcement: "White to move" },
        { turn: 1, color: "white", announcement: "Illegal move" },
      ],
    }
    const thirdState = {
      ...activeState,
      referee_log: [
        { turn: 1, color: "white", announcement: "White to move" },
        { turn: 1, color: "white", announcement: "Illegal move" },
        { turn: 1, color: "white", announcement: "Illegal move" },
      ],
    }

    let resolveThirdState
    const thirdStateResponse = new Promise((resolve) => {
      resolveThirdState = () => resolve(thirdState)
    })

    mockApi.getGameState
      .mockResolvedValueOnce(firstState)
      .mockResolvedValueOnce(secondState)
      .mockReturnValueOnce(thirdStateResponse)
      .mockResolvedValue(thirdState)

    render(<GamePage />)

    const log = await screen.findByRole("log", { name: "Referee log by turn" })
    Object.defineProperty(log, "scrollHeight", { value: 500, configurable: true })
    Object.defineProperty(log, "clientHeight", { value: 120, configurable: true })
    Object.defineProperty(log, "scrollTop", { value: 350, writable: true, configurable: true })
    fireEvent.scroll(log)

    await waitFor(() => {
      expect(mockApi.getGameState).toHaveBeenCalledTimes(2)
    }, { timeout: 3000 })

    await waitFor(() => {
      expect(log.scrollTop).toBe(500)
    })

    log.scrollTop = 100
    fireEvent.scroll(log)

    await waitFor(() => {
      expect(mockApi.getGameState).toHaveBeenCalledTimes(3)
    }, { timeout: 3000 })

    resolveThirdState()

    await waitFor(() => {
      expect(log.scrollTop).toBe(100)
    })
  })

  it.each(["pointerdown", "pointerup", "touchend", "click", "keydown"])("unlocks_audio_on_%s_and_removes_the_listener_on_unmount", async (eventType) => {
    const { unmount } = render(<GamePage />)
    await screen.findByRole("button", { name: "Mute sounds" })

    fireEvent(window, new Event(eventType))
    expect(mockSoundPlayer.prime).toHaveBeenCalledTimes(1)

    unmount()
    fireEvent(window, new Event(eventType))
    expect(mockSoundPlayer.prime).toHaveBeenCalledTimes(1)
  })

  it("plays_sounds_only_for_new_referee_announcements", async () => {
    const firstState = {
      ...activeState,
      referee_log: [{ turn: 1, color: "white", announcement: "Move complete" }],
    }
    const secondState = {
      ...activeState,
      referee_log: [
        { turn: 1, color: "white", announcement: "Move complete" },
        { turn: 1, color: "black", announcement: "Has pawn captures" },
      ],
    }

    mockApi.getGameState.mockResolvedValueOnce(firstState).mockResolvedValueOnce(secondState)

    render(<GamePage />)

    await waitFor(() => {
      expect(mockApi.getGameState).toHaveBeenCalledTimes(1)
    })
    expect(mockSoundPlayer.playCategories).not.toHaveBeenCalled()

    await sleep(650)

    await waitFor(() => {
      expect(mockSoundPlayer.playCategories).toHaveBeenCalledWith(["Has pawn captures"])
    })
  }, 10000)

  it("mutes_game_sounds_from_the_board_footer_toggle", async () => {
    const firstState = {
      ...activeState,
      referee_log: [{ turn: 1, color: "white", announcement: "Move complete" }],
    }
    const secondState = {
      ...activeState,
      referee_log: [
        { turn: 1, color: "white", announcement: "Move complete" },
        { turn: 1, color: "black", announcement: "Illegal move" },
      ],
    }

    mockApi.getGameState.mockResolvedValueOnce(firstState).mockResolvedValueOnce(secondState)

    render(<GamePage />)

    fireEvent.click(await screen.findByRole("button", { name: "Mute sounds" }))
    expect(screen.getByRole("button", { name: "Sounds off" })).toBeInTheDocument()
    const pollCountBeforeSleep = mockApi.getGameState.mock.calls.length

    await sleep(650)

    await waitFor(() => {
      expect(mockApi.getGameState.mock.calls.length).toBeGreaterThan(pollCountBeforeSleep)
    })
    expect(mockSoundPlayer.playCategories).not.toHaveBeenCalled()
  })

  it("shows_rules_and_opponent_in_status_from_metadata", async () => {
    mockApi.getGame.mockResolvedValueOnce({
      game_id: "g-123",
      game_code: "ABC123",
      rule_variant: "berkeley_any",
      state: "active",
      opponent_type: "bot",
      white: { username: "fil", role: "user", elo: 1400 },
      black: {
        username: "llm_gptnano",
        role: "bot",
        elo: 1342,
        ratings: {
          overall: { elo: 1342 },
          vs_humans: { elo: 1301 },
          vs_bots: { elo: 1333 },
        },
      },
      turn: "white",
      move_number: 1,
      created_at: "2026-04-02T12:00:00Z",
    })

    render(<GamePage />)

    expect(await screen.findByText("Berkeley + Any")).toBeInTheDocument()
    const opponentLink = screen.getByRole("link", { name: "llm_gptnano (bot)" })
    expect(opponentLink).toHaveAttribute("href", "/user/llm_gptnano")
    expect(screen.getByText("1342")).toBeInTheDocument()
    expect(screen.getByText("1301")).toBeInTheDocument()
    expect(screen.getByText("1333")).toBeInTheDocument()
  })

  it("shows_a_completed_game_summary_with_rating_changes_and_review_cta", async () => {
    mockApi.getGame
      .mockResolvedValueOnce({
        game_id: "g-123",
        game_code: "ABC123",
        rule_variant: "berkeley_any",
        state: "active",
        opponent_type: "bot",
        white: { username: "notifil", role: "user", connected: true },
        black: { username: "llm_haiku", role: "bot", connected: true },
        turn: "black",
        move_number: 32,
        created_at: "2026-04-05T12:00:00Z",
      })
      .mockResolvedValue({
        game_id: "g-123",
        game_code: "ABC123",
        rule_variant: "berkeley_any",
        state: "completed",
        opponent_type: "bot",
        white: {
          username: "notifil",
          role: "user",
          connected: true,
          elo: 1600,
          ratings: {
            overall: { elo: 1600 },
            vs_humans: { elo: 1490 },
            vs_bots: { elo: 1608 },
          },
        },
        black: {
          username: "llm_haiku",
          role: "bot",
          connected: true,
          elo: 1296,
          ratings: {
            overall: { elo: 1296 },
            vs_humans: { elo: 1301 },
            vs_bots: { elo: 1333 },
          },
        },
        turn: "black",
        move_number: 32,
        created_at: "2026-04-05T12:00:00Z",
        updated_at: "2026-04-05T12:03:12Z",
        result: { winner: "white", reason: "checkmate" },
        rating_snapshot: {
          overall: { white_before: 1500, white_after: 1516, black_before: 1342, black_after: 1326 },
          specific: { white_before: 1508, white_after: 1524, black_before: 1317, black_after: 1301 },
          white_track: "vs_bots",
          black_track: "vs_humans",
        },
      })
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      state: "completed",
      possible_actions: [],
      result: { winner: "white", reason: "checkmate" },
    })

    render(<GamePage />)

    await waitFor(() => expect(mockApi.getGame).toHaveBeenCalledTimes(2))

    const summary = await screen.findByLabelText("Completed game summary")
    expect(within(summary).getByText("You won by checkmate")).toBeInTheDocument()
    expect(within(summary).getByText("White wins by checkmate")).toBeInTheDocument()
    expect(within(summary).getByText(/^2026-04-05 12:03:12 UTC$/, { selector: "time" })).toBeInTheDocument()
    expect(within(summary).getByText("3m 12s")).toBeInTheDocument()
    const code = within(summary).getByRole("button", { name: "Copy game code ABC123" })
    expect(code).toHaveClass("copy-code")
    fireEvent.click(code)
    expect(await within(code).findByRole("status")).toHaveTextContent("Copied")
    expect(mockClipboardWriteText).toHaveBeenCalledWith("ABC123")
    expect(within(summary).getByRole("link", { name: "notifil" })).toHaveAttribute("href", "/user/notifil")
    expect(within(summary).getByRole("link", { name: "llm_haiku (bot)" })).toHaveAttribute("href", "/user/llm_haiku")
    expect(within(summary).getByText("1500 → 1516 (+16)")).toBeInTheDocument()
    expect(within(summary).getByText("1490 → 1490 (no change)")).toBeInTheDocument()
    expect(within(summary).getByText("1508 → 1524 (+16)")).toBeInTheDocument()
    expect(within(summary).getByText("1342 → 1326 (-16)")).toBeInTheDocument()
    expect(within(summary).getByText("1317 → 1301 (-16)")).toBeInTheDocument()
    expect(within(summary).getByText("1333 → 1333 (no change)")).toBeInTheDocument()
    expect(mockNavigate).not.toHaveBeenCalled()

    for (const link of screen.getAllByRole("link", { name: "Watch review" })) {
      expect(link).toHaveAttribute("href", "/game/ABC123/review")
    }
  })

  it("shows_close_for_waiting_games_and_returns_to_lobby", async () => {
    mockApi.getGame.mockResolvedValueOnce({
      game_id: "g-123",
      game_code: "ABC123",
      rule_variant: "berkeley_any",
      state: "waiting",
      opponent_type: "human",
      white: { username: "fil", role: "user", connected: true },
      black: null,
      turn: "white",
      move_number: 0,
      created_at: "2026-04-02T12:00:00Z",
    })
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      state: "waiting",
      possible_actions: [],
      move_number: 0,
    })

    render(<GamePage />)

    const closeButton = await screen.findByRole("button", { name: "Close" })
    await waitFor(() => expect(closeButton).not.toBeDisabled())
    fireEvent.click(closeButton)

    await waitFor(() => {
      expect(mockApi.deleteWaitingGame).toHaveBeenCalledWith("g-123")
      expect(mockNavigate).toHaveBeenCalledWith("/lobby")
    })
  })

  it("anchors_phantom_menu_to_the_target_square", async () => {
    render(<GamePage />)

    const square = await screen.findByRole("button", { name: "Square d5" })
    square.getBoundingClientRect = () => ({
      x: 200, y: 240, left: 200, top: 240, right: 264, bottom: 304, width: 64, height: 64,
      toJSON: () => {},
    })

    const boardShell = square.closest(".game-board-shell")
    boardShell.getBoundingClientRect = () => ({
      x: 100, y: 120, left: 100, top: 120, right: 620, bottom: 640, width: 520, height: 520,
      toJSON: () => {},
    })

    fireEvent.contextMenu(square)

    const menu = screen.getByRole("dialog", { name: /Phantom options for d5/i })
    expect(menu).toHaveStyle({ left: "170px", top: "116px" })
    expect(within(menu).getByText("Add a phantom piece.")).toBeInTheDocument()
    expect(within(menu).getAllByText("d5")).toHaveLength(1)
  })

  it("opens_the_phantom_menu_on_double_tap_for_mobile_style_taps", async () => {
    let now = new Date("2026-04-03T10:00:00Z").valueOf()
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => now)

    render(<GamePage />)

    const square = await screen.findByRole("button", { name: "Square d5" })
    square.getBoundingClientRect = () => ({
      x: 200, y: 240, left: 200, top: 240, right: 264, bottom: 304, width: 64, height: 64,
      toJSON: () => {},
    })

    const boardShell = square.closest(".game-board-shell")
    boardShell.getBoundingClientRect = () => ({
      x: 100, y: 120, left: 100, top: 120, right: 620, bottom: 640, width: 520, height: 520,
      toJSON: () => {},
    })

    fireEvent.click(square)

    now += 150
    fireEvent.click(square)

    expect(await screen.findByRole("dialog", { name: /Phantom options for d5/i })).toBeInTheDocument()

    nowSpy.mockRestore()
  })

  it("supports_phantom_add_and_remove", async () => {
    render(<GamePage />)

    const source = await screen.findByRole("button", { name: "Square d5" })

    fireEvent.contextMenu(source, { clientX: 120, clientY: 180 })
    expect(screen.getByRole("dialog", { name: /Phantom options for d5/i })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /Queen \(1 left\)/i }))
    expect(source).toHaveClass("square--phantom")

    fireEvent.contextMenu(source, { clientX: 120, clientY: 180 })
    expect(source).not.toHaveClass("square--phantom")
  })

  it("switches_selected_move_source_when_you_click_another_legal_origin", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      your_fen: "8/8/8/8/8/8/4PP2/4K3",
      allowed_moves: ["e2e4", "f2f4"],
    })

    render(<GamePage />)

    const source = await screen.findByRole("button", { name: "Square e2" })
    const alternateSource = screen.getByRole("button", { name: "Square f2" })

    fireEvent.click(source)
    expect(source).toHaveClass("square--highlighted")

    fireEvent.click(alternateSource)
    expect(alternateSource).toHaveClass("square--highlighted")
    expect(source).not.toHaveClass("square--highlighted")
  })

  it("moves_phantoms_via_tap_destination_and_handles_invalid_targets", async () => {
    let now = new Date("2026-04-03T10:10:00Z").valueOf()
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => now)

    render(<GamePage />)

    const source = await screen.findByRole("button", { name: "Square d5" })
    fireEvent.contextMenu(source, { clientX: 120, clientY: 180 })
    fireEvent.click(screen.getByRole("button", { name: /Queen \(1 left\)/i }))
    expect(source).toHaveClass("square--phantom")

    fireEvent.click(source)
    now += 150
    fireEvent.click(source)
    fireEvent.click(screen.getByRole("button", { name: /Tap destination/i }))
    const invalidTarget = screen.getByRole("button", { name: "Square e2" })
    fireEvent.pointerDown(invalidTarget, { button: 0, pointerId: 7, pointerType: "mouse" })
    fireEvent.pointerUp(invalidTarget, { button: 0, pointerId: 7, pointerType: "mouse" })
    fireEvent.click(invalidTarget)

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("That square cannot take the phantom piece.")
    })
    expect(source).toHaveClass("square--phantom")

    fireEvent.click(source)
    now += 150
    fireEvent.click(source)
    fireEvent.click(screen.getByRole("button", { name: /Tap destination/i }))
    const validTarget = screen.getByRole("button", { name: "Square f5" })
    fireEvent.pointerDown(validTarget, { button: 0, pointerId: 8, pointerType: "mouse" })
    fireEvent.pointerUp(validTarget, { button: 0, pointerId: 8, pointerType: "mouse" })
    fireEvent.click(validTarget)

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Square f5" })).toHaveClass("square--phantom")
    })
    expect(screen.getByRole("button", { name: "Square d5" })).not.toHaveClass("square--phantom")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(screen.queryByRole("dialog", { name: "Choose promotion piece" })).not.toBeInTheDocument()

    nowSpy.mockRestore()
  })

  it("keeps_a_phantom_in_place_when_tap_destination_returns_to_the_same_square", async () => {
    let now = new Date("2026-04-03T10:20:00Z").valueOf()
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => now)

    render(<GamePage />)

    const source = await screen.findByRole("button", { name: "Square d5" })
    fireEvent.contextMenu(source, { clientX: 120, clientY: 180 })
    fireEvent.click(screen.getByRole("button", { name: /Queen \(1 left\)/i }))

    fireEvent.click(source)
    now += 150
    fireEvent.click(source)
    fireEvent.click(screen.getByRole("button", { name: /Tap destination/i }))
    fireEvent.click(source)

    expect(source).toHaveClass("square--phantom")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()

    nowSpy.mockRestore()
  })

  it("removes_phantoms_from_the_menu_footer", async () => {
    let now = new Date("2026-04-03T10:30:00Z").valueOf()
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => now)

    render(<GamePage />)

    const source = await screen.findByRole("button", { name: "Square d5" })
    fireEvent.contextMenu(source, { clientX: 120, clientY: 180 })
    fireEvent.click(screen.getByRole("button", { name: /Queen \(1 left\)/i }))

    fireEvent.click(source)
    now += 150
    fireEvent.click(source)
    fireEvent.click(screen.getByRole("button", { name: /Remove/i }))

    expect(source).not.toHaveClass("square--phantom")

    nowSpy.mockRestore()
  })

  it("toggles_default_opponent_phantoms_only_at_the_opening", async () => {
    render(<GamePage />)

    const boardSection = await screen.findByLabelText("Board")
    const pieceStatus = await screen.findByLabelText("Remaining piece status")
    const openingSetupButton = screen.getByRole("button", { name: /Opening setup\. Show opponent starting phantoms\./i })
    const boardShell = boardSection.querySelector(".game-board-shell")
    expect(openingSetupButton).toBeInTheDocument()
    expect(openingSetupButton).toHaveAttribute("aria-pressed", "false")
    expect(boardShell).toBeInTheDocument()
    expect(openingSetupButton.closest(".game-board-meta")).toBeNull()
    expect(openingSetupButton.compareDocumentPosition(boardShell) & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByText(/Show opponent starting phantoms\./i)).toBeInTheDocument()
    expect(within(pieceStatus).getByText("White pieces remain:")).toBeInTheDocument()
    expect(within(pieceStatus).getByText("Black pieces remain:")).toBeInTheDocument()
    expect(within(pieceStatus).getAllByText("16")).toHaveLength(2)

    fireEvent.click(openingSetupButton)

    expect(screen.getByRole("button", { name: "Square a8" })).toHaveClass("square--phantom")
    expect(screen.getByRole("button", { name: "Square e8" })).toHaveClass("square--phantom")
    expect(screen.getByRole("button", { name: "Square h7" })).toHaveClass("square--phantom")
    expect(within(screen.getByLabelText("Remaining piece status")).getAllByText("16")).toHaveLength(2)

    expect(screen.getByRole("button", { name: /Opening setup\. Hide opponent starting phantoms\./i })).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(openingSetupButton)

    expect(screen.getByRole("button", { name: "Square a8" })).not.toHaveClass("square--phantom")
    expect(screen.getByRole("button", { name: "Square e8" })).not.toHaveClass("square--phantom")
    expect(screen.getByRole("button", { name: "Square h7" })).not.toHaveClass("square--phantom")
    expect(screen.getByRole("button", { name: /Opening setup\. Show opponent starting phantoms\./i })).toHaveAttribute("aria-pressed", "false")
  })

  it("hides_default_opponent_phantom_setup_after_the_opening", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      move_number: 2,
      referee_log: [{ turn: 1, color: "white", announcement: "Move complete" }],
    })

    render(<GamePage />)

    await screen.findByLabelText("Remaining piece status")
    expect(screen.queryByRole("button", { name: /Opening setup\. Show opponent starting phantoms\./i })).not.toBeInTheDocument()
  })

  it("keeps_default_opponent_phantom_setup_visible_for_black_until_black_moves", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      your_color: "black",
      turn: "black",
      move_number: 2,
      referee_turns: [
        {
          turn: 1,
          white: [{ text: "Move complete", messages: ["Move complete"] }],
          black: [{ text: "Black to move", messages: ["Black to move"] }],
        },
      ],
    })

    render(<GamePage />)

    await screen.findByLabelText("Remaining piece status")
    expect(screen.getByRole("button", { name: /Opening setup\. Show opponent starting phantoms\./i })).toBeInTheDocument()
  })

  it("keeps_default_opponent_phantom_setup_visible_for_black_after_turn_start_status", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      your_color: "black",
      turn: "black",
      move_number: 2,
      possible_actions: ["move"],
      scoresheet: {
        viewer_color: "black",
        last_move_number: 1,
        turns: [
          {
            turn: 1,
            white: [
              {
                kind: "move",
                actor: "opponent",
                message: "Opponent move — Move complete",
                messages: ["Move complete"],
              },
            ],
            black: [
              {
                kind: "status",
                actor: "self",
                message: "No pawn captures",
                messages: ["No pawn captures"],
              },
            ],
          },
        ],
      },
    })

    render(<GamePage />)

    await screen.findByLabelText("Remaining piece status")
    expect(screen.getByRole("button", { name: /Opening setup\. Show opponent starting phantoms\./i })).toBeInTheDocument()
  })

  it("falls_back_to_capture_announcements_when_material_summary_is_missing", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      referee_log: [
        { turn: 1, color: "white", announcement: "Capture at D5" },
        { turn: 1, color: "black", announcement: "Move complete" },
        { turn: 2, color: "white", announcement: "Move complete" },
        { turn: 2, color: "black", announcement: "Capture at E4" },
        { turn: 3, color: "white", announcement: "Capture at F6" },
      ],
    })

    render(<GamePage />)

    const pieceStatus = await screen.findByLabelText("Remaining piece status")
    expect(within(pieceStatus).getByText("15")).toBeInTheDocument()
    expect(within(pieceStatus).getByText("14")).toBeInTheDocument()
  })

  it("uses_engine_material_summary_when_available", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      material_summary: {
        white: { pieces_remaining: 14, pawns_captured: 2 },
        black: { pieces_remaining: 13, pawns_captured: 1 },
      },
      referee_log: [
        { turn: 1, color: "white", announcement: "Capture at D5" },
      ],
    })

    render(<GamePage />)

    const pieceStatus = await screen.findByLabelText("Remaining piece status")
    const whiteMaterialView = within(pieceStatus).getByLabelText("White material view")
    const blackMaterialView = within(pieceStatus).getByLabelText("Black material view")
    expect(within(whiteMaterialView).queryByText("For White")).not.toBeInTheDocument()
    expect(within(whiteMaterialView).getByText("Black pieces remain:")).toBeInTheDocument()
    expect(within(whiteMaterialView).getByText("13")).toBeInTheDocument()
    expect(within(whiteMaterialView).getByText("Black pawns captured:")).toBeInTheDocument()
    expect(within(whiteMaterialView).getByText("1")).toBeInTheDocument()
    expect(within(blackMaterialView).queryByText("For Black")).not.toBeInTheDocument()
    expect(within(blackMaterialView).getByText("White pieces remain:")).toBeInTheDocument()
    expect(within(blackMaterialView).getByText("14")).toBeInTheDocument()
    expect(within(blackMaterialView).getByText("White pawns captured:")).toBeInTheDocument()
    expect(within(blackMaterialView).getByText("2")).toBeInTheDocument()
  })

  it("hides_pawn_capture_counts_when_the_engine_marks_them_private", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      material_summary: {
        white: { pieces_remaining: 15, pawns_captured: null },
        black: { pieces_remaining: 14, pawns_captured: null },
      },
    })

    render(<GamePage />)

    const pieceStatus = await screen.findByLabelText("Remaining piece status")
    expect(within(pieceStatus).getByText("15")).toBeInTheDocument()
    expect(within(pieceStatus).getByText("14")).toBeInTheDocument()
    expect(within(pieceStatus).queryByText("White pawns captured:")).not.toBeInTheDocument()
    expect(within(pieceStatus).queryByText("Black pawns captured:")).not.toBeInTheDocument()
  })

  it("renders_crazykrieg_reserves_and_submits_drop_moves", async () => {
    mockApi.getGame.mockResolvedValueOnce({
      game_id: "g-123",
      game_code: "ABC123",
      rule_variant: "crazykrieg",
      state: "active",
      opponent_type: "user",
      white: { username: "fil", role: "user", connected: true },
      black: { username: "opponent", role: "user", connected: true },
      turn: "white",
      move_number: 5,
      created_at: "2026-04-02T12:00:00Z",
    })
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      move_number: 5,
      allowed_moves: ["P@e4", "N@f5"],
      material_summary: {
        white: { pieces_remaining: 17, pawns_captured: 3 },
        black: { pieces_remaining: 15, pawns_captured: 9 },
      },
      reserve_summary: {
        white: { pawns: 1, knights: 1, bishops: 0, rooks: 0, queens: 0 },
        black: { pawns: 0, knights: 0, bishops: 1, rooks: 0, queens: 0 },
      },
    })

    render(<GamePage />)

    const pieceStatus = await screen.findByLabelText("Remaining piece status")
    expect(pieceStatus).toHaveClass("game-piece-status--crazykrieg")
    const whiteReserve = within(pieceStatus).getByLabelText("White reserve")
    expect(within(whiteReserve).getByRole("button", { name: /Pawn reserve piece \(1\).*1 legal drop square/i })).toBeInTheDocument()
    expect(within(whiteReserve).getByRole("button", { name: /Knight reserve piece \(1\).*1 legal drop square/i })).toBeInTheDocument()
    expect(within(pieceStatus).getByText("17")).toBeInTheDocument()
    expect(within(pieceStatus).getByText("15")).toBeInTheDocument()
    expect(within(pieceStatus).queryByText("White pawns captured:")).not.toBeInTheDocument()
    expect(within(pieceStatus).queryByText("Black pawns captured:")).not.toBeInTheDocument()

    fireEvent.click(within(whiteReserve).getByRole("button", { name: /Pawn reserve piece \(1\)/i }))
    expect(screen.getByRole("button", { name: "Square e4" })).toHaveClass("square--suggested")

    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))
    await waitFor(() => expect(mockApi.submitMove).toHaveBeenCalledWith("g-123", "P@e4", "notifil"))
  })

  it.each(["english", "crazykrieg"])("shows_any_button_for_%s_when_the_ruleset_supports_it", async (ruleVariant) => {
    mockApi.getGame.mockResolvedValueOnce({
      game_id: "g-123",
      game_code: "ABC123",
      rule_variant: ruleVariant,
      state: "active",
      opponent_type: "user",
      white: { username: "fil", role: "user", connected: true },
      black: { username: "opponent", role: "user", connected: true },
      turn: "white",
      move_number: 1,
      created_at: "2026-04-02T12:00:00Z",
    })

    render(<GamePage />)

    expect(await screen.findByRole("button", { name: "Any pawn captures?" })).toBeInTheDocument()
  })

  it("renders_referee_log_grouped_by_turn", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      referee_log: [
        { turn: 1, color: "white", announcement: "White sees file blocked" },
        { turn: 1, color: "black", announcement: "Black hears no capture" },
        { turn: 2, color: "white", announcement: "White in check" },
      ],
    })

    render(<GamePage />)

    const refereeLog = await screen.findByRole("log", { name: "Referee log by turn" })
    expect(within(refereeLog).getByText("Turn 1")).toBeInTheDocument()
    expect(within(refereeLog).getByText("Turn 2")).toBeInTheDocument()
    const whiteEntry = within(refereeLog).getByText("White sees file blocked").closest(".game-referee-entry")
    expect(whiteEntry).not.toBeNull()
    expect(within(whiteEntry).getByText("1")).toBeInTheDocument()
    expect(within(refereeLog).getByText("Black hears no capture")).toBeInTheDocument()
    expect(within(refereeLog).getByText("White in check")).toBeInTheDocument()
  })

  it("opens_the_full_referee_log_in_a_mobile_drawer", async () => {
    const originalInnerWidth = window.innerWidth
    Object.defineProperty(window, "innerWidth", { value: 390, writable: true, configurable: true })

    try {
      mockApi.getGameState.mockResolvedValueOnce({
        ...activeState,
        referee_log: [
          { turn: 1, color: "white", announcement: "White sees file blocked" },
          { turn: 1, color: "black", announcement: "Black hears no capture" },
          { turn: 2, color: "white", announcement: "White in check" },
        ],
      })

      render(<GamePage />)

      await screen.findByLabelText("Current message")
      expect(screen.queryByRole("log", { name: "Referee log by turn" })).not.toBeInTheDocument()
      expect(screen.getByText("2 turns · 3 responses · latest: Turn 2")).toBeInTheDocument()

      fireEvent.click(screen.getByRole("button", { name: "Open referee log" }))

      const dialog = screen.getByRole("dialog", { name: "Referee log" })
      const refereeLog = within(dialog).getByRole("log", { name: "Referee log by turn" })
      expect(refereeLog).toHaveClass("game-referee-log-drawer__body")
      const firstTurn = within(refereeLog).getByRole("button", { name: /Turn 1/ })
      const secondTurn = within(refereeLog).getByRole("button", { name: /Turn 2/ })

      expect(within(refereeLog).getByText("White in check")).toBeInTheDocument()
      expect(within(refereeLog).queryByText("White sees file blocked")).not.toBeInTheDocument()
      expect(firstTurn).toHaveAttribute("aria-expanded", "false")
      expect(secondTurn).toHaveAttribute("aria-expanded", "true")
      expect(secondTurn.closest(".game-referee-turn")).toContainElement(
        secondTurn.closest(".game-referee-turn").querySelector(".game-referee-turn__body"),
      )

      fireEvent.click(firstTurn)

      expect(firstTurn).toHaveAttribute("aria-expanded", "true")
      expect(secondTurn).toHaveAttribute("aria-expanded", "false")
      expect(firstTurn.closest(".game-referee-turn")).toContainElement(
        firstTurn.closest(".game-referee-turn").querySelector(".game-referee-turn__body"),
      )
      expect(within(refereeLog).getByText("White sees file blocked")).toBeInTheDocument()
      expect(within(refereeLog).getByText("Black hears no capture")).toBeInTheDocument()
      expect(within(refereeLog).queryByText("White in check")).not.toBeInTheDocument()

      fireEvent.click(within(dialog).getByRole("button", { name: "Latest" }))

      expect(firstTurn).toHaveAttribute("aria-expanded", "false")
      expect(secondTurn).toHaveAttribute("aria-expanded", "true")
      expect(within(refereeLog).getByText("White in check")).toBeInTheDocument()

      fireEvent.click(within(dialog).getByRole("button", { name: "Close referee log" }))
      await waitFor(() => {
        expect(screen.queryByRole("dialog", { name: "Referee log" })).not.toBeInTheDocument()
      })
    } finally {
      Object.defineProperty(window, "innerWidth", { value: originalInnerWidth, writable: true, configurable: true })
    }
  })

  it("prefers_explicit_referee_turns_from_the_api_when_available", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      referee_turns: [
        { turn: 1, white: ["Move attempt — Move complete"], black: ["Move attempt — Move complete"] },
        { turn: 2, white: ["Move attempt — Move complete"], black: [] },
      ],
      referee_log: [{ turn: 99, color: "white", announcement: "Old fallback log" }],
      engine_state: {
        game_state: {
          white_scoresheet: {
            moves_own: [[[{ question_type: "COMMON", move: "a2a3" }, { main: "REGULAR_MOVE" }]]],
            moves_opponent: [],
          },
        },
      },
    })

    render(<GamePage />)

    const refereeLog = await screen.findByRole("log", { name: "Referee log by turn" })
    expect(within(refereeLog).getByText("Turn 1")).toBeInTheDocument()
    expect(within(refereeLog).getByText("Turn 2")).toBeInTheDocument()
    expect(within(refereeLog).getAllByText("Move complete").length).toBeGreaterThanOrEqual(3)

    expect(screen.queryByText("Old fallback log")).not.toBeInTheDocument()
    expect(screen.queryByText("a2a3 — Move complete")).not.toBeInTheDocument()
  })

  it("renders_viewer_scoresheet_turns_from_the_api_before_other_log_fallbacks", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      scoresheet: {
        viewer_color: "white",
        last_move_number: 1,
        turns: [
          {
            turn: 1,
            white: [{ message: "Move attempt — Move complete" }],
            black: [{ message: "Opponent move — Capture at D4 · Check on file" }],
          },
        ],
      },
      referee_turns: [{ turn: 99, white: ["Old turn fallback"], black: [] }],
      referee_log: [{ turn: 99, color: "white", announcement: "Old log fallback" }],
    })

    render(<GamePage />)

    const refereeLog = await screen.findByRole("log", { name: "Referee log by turn" })
    expect(within(refereeLog).getByText("Move complete")).toBeInTheDocument()
    expect(within(refereeLog).getByText("Capture at D4 · Check on file")).toBeInTheDocument()
    expect(screen.queryByText("Old turn fallback")).not.toBeInTheDocument()
    expect(screen.queryByText("Old log fallback")).not.toBeInTheDocument()
  })

  it("prefers_the_current_players_scoresheet_when_available", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      referee_log: [{ turn: 99, color: "white", announcement: "Old fallback log" }],
      engine_state: {
        game_state: {
          white_scoresheet: {
            moves_own: [
              [
                [{ question_type: "COMMON", move: "e2e4" }, { main: "REGULAR_MOVE" }],
              ],
              [
                [{ question_type: "COMMON", move: "g1f3" }, { main: "ILLEGAL_MOVE" }],
                [{ question_type: "COMMON", move: "f1b5" }, { main: "REGULAR_MOVE", special: "CHECK_FILE" }],
              ],
            ],
            moves_opponent: [
              [
                ["ASK_ANY", { main: "NO_ANY" }],
                ["COMMON", { main: "REGULAR_MOVE" }],
              ],
            ],
          },
        },
      },
    })

    render(<GamePage />)

    const refereeLog = await screen.findByRole("log", { name: "Referee log by turn" })
    expect(within(refereeLog).getByText("Turn 1")).toBeInTheDocument()
    expect(within(refereeLog).getByText("Turn 2")).toBeInTheDocument()
    expect(within(refereeLog).getByText("[e2e4] Move complete")).toBeInTheDocument()
    expect(within(refereeLog).getByText("No pawn captures")).toBeInTheDocument()
    expect(within(refereeLog).getByText("Move complete")).toBeInTheDocument()
    expect(within(refereeLog).getByText("[g1f3] Illegal move")).toBeInTheDocument()
    expect(within(refereeLog).getByText("[f1b5] Move complete · Check on file")).toBeInTheDocument()
    expect(screen.queryByText("Old fallback log")).not.toBeInTheDocument()
  })

  it("renders_all_referee_announcements_from_nested_log_payloads", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      referee_log: [
        {
          turn: 1,
          color: "white",
          response: {
            main: "White move accepted",
            extra: ["White gives check", "White hears no capture"],
          },
        },
        {
          turn: 1,
          color: "black",
          announcements: ["Black in check", "Black must respond"],
        },
      ],
    })

    render(<GamePage />)

    const refereeLog = await screen.findByRole("log", { name: "Referee log by turn" })
    expect(within(refereeLog).getByText("White move accepted")).toBeInTheDocument()
    expect(within(refereeLog).getByText("White gives check")).toBeInTheDocument()
    expect(within(refereeLog).getByText("White hears no capture")).toBeInTheDocument()
    expect(within(refereeLog).getByText("Black in check")).toBeInTheDocument()
    expect(within(refereeLog).getByText("Black must respond")).toBeInTheDocument()
  })

  it("deduplicates_repeated_referee_messages_within_a_single_entry", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      scoresheet: {
        viewer_color: "white",
        turns: [
          {
            turn: 1,
            white: [{ move_uci: "e4d5", message: "Capture at D5", answer: { main: "CAPTURE_DONE", capture_square: "d5" } }],
            black: [
              { message: "Illegal move", answer: { main: "ILLEGAL_MOVE" } },
              { message: "Illegal move", answer: { main: "ILLEGAL_MOVE" } },
              { message: "Illegal move", answer: { main: "ILLEGAL_MOVE" } },
              { message: "Move complete", answer: { main: "REGULAR_MOVE" } },
            ],
          },
        ],
      },
    })

    render(<GamePage />)

    const refereeLog = await screen.findByRole("log", { name: "Referee log by turn" })
    expect(within(refereeLog).getByText("[e4d5] Capture at D5")).toBeInTheDocument()
    expect(screen.queryByText("[e4d5] Capture at D5 · Capture at D5")).not.toBeInTheDocument()
    expect(within(refereeLog).getAllByText("Illegal move")).toHaveLength(3)
    expect(within(refereeLog).getAllByText("Move complete")).toHaveLength(1)
  })

  it("strips_ask_any_prefixes_and_deduplicates_the_response", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      scoresheet: {
        viewer_color: "white",
        turns: [
          {
            turn: 1,
            white: [{ message: "Ask any pawn captures — Has pawn captures", answer: { main: "HAS_ANY" } }],
            black: [],
          },
        ],
      },
    })

    render(<GamePage />)

    const refereeLog = await screen.findByRole("log", { name: "Referee log by turn" })
    expect(within(refereeLog).getByText("Has pawn captures")).toBeInTheDocument()
    expect(screen.queryByText("Ask any pawn captures — Has pawn captures")).not.toBeInTheDocument()
    expect(screen.queryByText("Has pawn captures · Has pawn captures")).not.toBeInTheDocument()
  })

  it("formats_structured_referee_status_codes_into_friendly_text", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      referee_log: [
        {
          turn: 1,
          color: "white",
          answer: {
            main: "ILLEGAL_MOVE",
          },
        },
        {
          turn: 1,
          color: "black",
          answer: {
            main: 2,
          },
        },
        {
          turn: 2,
          color: "white",
          answer: {
            main: "CAPTURE_DONE",
            capture_square: "c6",
          },
        },
        {
          turn: 2,
          color: "black",
          answer: {
            main: "CAPTURE_DONE",
            capture_square: "f3",
            en_passant_announced: true,
          },
        },
        {
          turn: 2,
          color: "black",
          answer: {
            main: 4,
          },
        },
        {
          turn: 3,
          color: "white",
          answer: {
            main: "5",
          },
        },
      ],
    })

    render(<GamePage />)

    const refereeLog = await screen.findByRole("log", { name: "Referee log by turn" })
    expect(within(refereeLog).getByText("Illegal move")).toBeInTheDocument()
    expect(within(refereeLog).getByText("Move complete")).toBeInTheDocument()
    expect(within(refereeLog).getByText("Capture at C6")).toBeInTheDocument()
    expect(within(refereeLog).getByText("En passant capture at F3")).toBeInTheDocument()
    expect(within(refereeLog).getByText("Has pawn captures")).toBeInTheDocument()
    expect(within(refereeLog).getByText("No pawn captures")).toBeInTheDocument()
    expect(screen.queryByText("ILLEGAL_MOVE")).not.toBeInTheDocument()
    expect(screen.queryByText("CAPTURE_DONE")).not.toBeInTheDocument()
  })

  it("formats_typed_capture_announcements_numeric_pawn_tries_and_hides_nonsense_in_scoresheets", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      scoresheet: {
        viewer_color: "white",
        turns: [
          {
            turn: 1,
            white: [
              {
                move_uci: "e5d4",
                answer: {
                  main: "CAPTURE_DONE",
                  capture_square: "d4",
                  captured_piece_announcement: "PAWN",
                  next_turn_pawn_tries: 2,
                  special: "CHECK_FILE",
                },
              },
            ],
            black: [
              {
                move_uci: "a7a6",
                answer: { main: "NONSENSE" },
              },
            ],
          },
        ],
      },
    })

    render(<GamePage />)

    const refereeLog = await screen.findByRole("log", { name: "Referee log by turn" })
    expect(within(refereeLog).getByText("[e5d4] Pawn captured at D4 · Check on file · 2 pawn tries")).toBeInTheDocument()
    expect(within(refereeLog).queryByText("[a7a6] Nonsense")).not.toBeInTheDocument()
  })

  it("highlights_the_recent_capture_square_on_the_board", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      referee_log: [
        {
          turn: 1,
          color: "white",
          answer: {
            main: "CAPTURE_DONE",
            capture_square: "c6",
          },
        },
      ],
    })

    render(<GamePage />)

    await screen.findByRole("log", { name: "Referee log by turn" })
    expect(screen.getAllByRole("button", { name: "Square c6" }).at(-1)).toHaveClass("square--capture")
    expect(screen.getAllByRole("button", { name: "Square c5" }).at(-1)).not.toHaveClass("square--capture")
  })

  it("keeps_the_capture_square_highlight_when_follow_up_announcements_arrive_after_the_capture", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      referee_log: [
        {
          turn: 1,
          color: "white",
          answer: {
            main: "CAPTURE_DONE",
            capture_square: "d5",
          },
        },
        {
          turn: 1,
          color: "white",
          announcement: "CHECK_FILE",
        },
      ],
    })

    render(<GamePage />)

    await screen.findByRole("log", { name: "Referee log by turn" })
    expect(screen.getAllByRole("button", { name: "Square d5" }).at(-1)).toHaveClass("square--capture")
  })

  it("highlights_capture_squares_from_message_only_scoresheet_entries", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      scoresheet: {
        viewer_color: "white",
        turns: [
          {
            turn: 1,
            white: [{ message: "Capture at F4" }],
            black: [],
          },
        ],
      },
    })

    render(<GamePage />)

    await screen.findByRole("log", { name: "Referee log by turn" })
    expect(screen.getAllByRole("button", { name: "Square f4" }).at(-1)).toHaveClass("square--capture")
  })

  it("highlights_capture_squares_from_raw_scoresheet_tuple_entries", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      your_color: "black",
      engine_state: {
        game_state: {
          black_scoresheet: {
            moves_own: [],
            moves_opponent: [
              [
                [{ move_uci: "c4b5" }, { main: "CAPTURE_DONE", capture_square: "b5" }],
              ],
            ],
          },
        },
      },
    })

    render(<GamePage />)

    await screen.findByRole("log", { name: "Referee log by turn" })
    expect(screen.getAllByRole("button", { name: "Square b5" }).at(-1)).toHaveClass("square--capture")
  })

  it("formats_special_referee_announcements_into_friendly_text", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      referee_log: [
        { turn: 1, color: "white", announcement: "CHECK_RANK" },
        { turn: 1, color: "black", announcement: "CHECK_FILE" },
        { turn: 2, color: "white", announcement: "CHECK_LONG_DIAGONAL" },
        { turn: 2, color: "black", announcement: "CHECK_SHORT_DIAGONAL" },
        { turn: 3, color: "white", announcement: "CHECK_KNIGHT" },
        { turn: 3, color: "black", announcement: "CHECK_DOUBLE" },
        { turn: 4, color: "white", announcement: "DRAW_TOOMANYREVERSIBLEMOVES" },
        { turn: 4, color: "black", announcement: "DRAW_STALEMATE" },
        { turn: 5, color: "white", announcement: "DRAW_INSUFFICIENT" },
        { turn: 5, color: "black", announcement: "CHECKMATE_WHITE_WINS" },
        { turn: 6, color: "white", announcement: "CHECKMATE_BLACK_WINS" },
        { turn: 6, color: "black", announcement: "STALEMATE_WHITE_WINS" },
        { turn: 7, color: "white", announcement: "STALEMATE_BLACK_WINS" },
      ],
    })

    render(<GamePage />)

    const refereeLog = await screen.findByRole("log", { name: "Referee log by turn" })
    expect(within(refereeLog).getByText("Check on rank")).toBeInTheDocument()
    expect(within(refereeLog).getByText("Check on file")).toBeInTheDocument()
    expect(within(refereeLog).getByText("Check on long diagonal")).toBeInTheDocument()
    expect(within(refereeLog).getByText("Check on short diagonal")).toBeInTheDocument()
    expect(within(refereeLog).getByText("Check by knight")).toBeInTheDocument()
    expect(within(refereeLog).getByText("Double check")).toBeInTheDocument()
    expect(within(refereeLog).getByText("Draw by too many reversible moves")).toBeInTheDocument()
    expect(within(refereeLog).getByText("Draw by stalemate")).toBeInTheDocument()
    expect(within(refereeLog).getByText("Draw by insufficient material")).toBeInTheDocument()
    expect(within(refereeLog).getByText("Checkmate — White wins")).toBeInTheDocument()
    expect(within(refereeLog).getByText("Checkmate — Black wins")).toBeInTheDocument()
    expect(within(refereeLog).getByText("Stalemate — White wins")).toBeInTheDocument()
    expect(within(refereeLog).getByText("Stalemate — Black wins")).toBeInTheDocument()
  })

  it("renders_double_check_component_announcements_from_referee_log_checks", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      referee_log: [
        {
          turn: 1,
          color: "white",
          announcement: "CHECK_DOUBLE",
          checks: ["CHECK_LONG_DIAGONAL", "CHECK_KNIGHT"],
        },
      ],
    })

    render(<GamePage />)

    const refereeLog = await screen.findByRole("log", { name: "Referee log by turn" })
    expect(refereeLog).toHaveTextContent(/Double check.*Check on long diagonal.*Check by knight/)
  })

  it("formats_cincinnati_false_pawn_capture_metadata_as_no_pawn_captures", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      referee_log: [
        {
          turn: 1,
          color: "black",
          announcement: "REGULAR_MOVE",
          next_turn_has_pawn_capture: false,
        },
      ],
    })

    render(<GamePage />)

    const refereeLog = await screen.findByRole("log", { name: "Referee log by turn" })
    expect(within(refereeLog).getByText("No pawn captures")).toBeInTheDocument()
  })

  it("does_not_mark_the_whole_game_page_as_a_live_region", async () => {
    const { container } = render(<GamePage />)

    await screen.findByText(/Game code:/i)
    expect(container.querySelector("main.game-page")).not.toHaveAttribute("aria-live")
  })

  describe("Dutch Can-I?", () => {
    beforeEach(() => {
      mockApi.getGame.mockResolvedValue({ game_id: "g-123", game_code: "ABC123", rule_variant: "dutch", state: "active" })
    })

    it.each([
      ["on the opening move", { possible_actions: ["move"] }],
      ["on the opponent's turn", { turn: "black", possible_actions: [] }],
      ["on the automatic notice", {
        move_number: 2, possible_actions: ["move"], referee_log: [{ turn: 1, color: "black", can_i_notice: "white" }],
      }],
    ])("shows a disabled button %s", async (_, position) => {
      mockApi.getGameState.mockResolvedValue({ ...activeState, ...position })
      render(<GamePage />)

      const button = await screen.findByRole("button", { name: "Can-I?" })
      expect(button).toBeVisible()
      expect(button).toBeDisabled()
      fireEvent.click(button)
      expect(mockApi.askAny).not.toHaveBeenCalled()
    })

    it.each([
      ["No", "black"], ["No", "white"], ["Yes", "black"], ["Yes", "white"],
    ])("shows Can-I? %s to %s after an illegal attempt and alongside subsequent move results", async (answer, viewer) => {
      const prompt = viewer === "black" ? "Can-I?" : "Opponent asked Can-I?"
      const black = [
        { messages: ["Illegal move"] },
        { prompt, message: `${prompt} — ${answer}`, messages: [answer] },
      ]
      const position = {
        ...activeState, turn: "black", move_number: 6, your_color: viewer,
        possible_actions: viewer === "black" ? ["move"] : [],
        referee_turns: [{ turn: 3, white: [{ messages: ["Move complete"] }], black }],
      }
      mockApi.getGameState.mockResolvedValue(position)
      render(<GamePage />)

      const current = await screen.findByLabelText("Current message")
      const reply = `Can-I? ${answer}`
      expect(screen.getByRole("log", { name: "Referee log by turn" })).toHaveTextContent(reply)
      expect(within(current).getByText(reply, { exact: false })).toBeVisible()
      expect(within(current).getByLabelText(new RegExp(`Black move 3: Can-I\\? ${answer}`))).toBeInTheDocument()

      const refreshWith = async (outcome, nextState) => {
        mockApi.getGameState.mockResolvedValue({
          ...position, ...nextState,
          referee_turns: [{ ...position.referee_turns[0], black: [...black, { messages: [outcome] }] }],
        })
        await act(async () => { fireEvent.focus(window) })
      }
      await refreshWith("Illegal move")
      expect(within(current).getByText(`${reply}, illegal move`)).toBeVisible()
      await refreshWith("Move complete", { turn: "white", move_number: 7 })
      expect(within(current).getByText(`${reply}, move complete`)).toBeVisible()
    })

    it.each(["Yes", "No"])("keeps the same button disabled while asking and after %s, until the next eligible turn", async (answer) => {
      const offered = { ...activeState, move_number: 5 }
      mockApi.getGameState.mockResolvedValue(offered)
      let finishAsk
      mockApi.askAny.mockImplementationOnce(() => new Promise((resolve) => { finishAsk = resolve }))
      render(<GamePage />)

      const button = await screen.findByRole("button", { name: "Can-I?" })
      expect(button).toBeEnabled()
      fireEvent.click(button)
      expect(button).toBeDisabled()
      fireEvent.click(button)
      expect(mockApi.askAny).toHaveBeenCalledTimes(1)
      expect(mockApi.askAny).toHaveBeenCalledWith("g-123", "notifil")

      let finishRead
      mockApi.getGameState.mockImplementationOnce(() => new Promise((resolve) => { finishRead = resolve }))
      await act(async () => finishAsk({ has_any: answer === "Yes" }))
      expect(screen.getByLabelText("Current message")).toHaveTextContent(`Can-I? ${answer}`)
      await act(async () => finishRead({
        ...offered, possible_actions: ["move"], referee_log: [{ turn: 3, color: "white", prompt: "Can-I?", messages: [answer] }],
      }))
      const reply = `Can-I? ${answer}`
      expect(within(screen.getByRole("log", { name: "Referee log by turn" })).getAllByText(reply)).toHaveLength(1)
      expect(within(screen.getByLabelText("Current message")).getByText(reply)).toBeVisible()
      expect(screen.getByRole("button", { name: "Can-I?" })).toBe(button)
      expect(button).toBeVisible()
      expect(button).toBeDisabled()
      fireEvent.click(button)
      expect(mockApi.askAny).toHaveBeenCalledTimes(1)

      mockApi.getGameState.mockResolvedValue({ ...offered, move_number: 7 })
      fireEvent.focus(window)
      await waitFor(() => expect(button).toBeEnabled())
    })

    it("prevents pawn capture attempts after No even if the follow-up game read fails", async () => {
      mockApi.getGameState.mockResolvedValueOnce({
        ...activeState, allowed_moves: ["e4d5", "e4e5", "g1f3"], your_fen: "8/8/8/8/4P3/8/8/4K1N1",
      }).mockRejectedValue(new Error("Game refresh failed"))
      render(<GamePage />)

      const button = await screen.findByRole("button", { name: "Can-I?" })
      fireEvent.click(button)
      await screen.findByText("Game refresh failed")
      expect(screen.getByLabelText("Current message")).toHaveTextContent("Can-I? No")
      expect(button).toBeVisible()
      expect(button).toBeDisabled()
      fireEvent.click(button)
      expect(mockApi.askAny).toHaveBeenCalledTimes(1)
      fireEvent.click(screen.getByRole("button", { name: "Square e4" }))
      expect(screen.getByRole("button", { name: "Square e5" })).toHaveClass("square--suggested")
      const diagonal = screen.getByRole("button", { name: "Square d5" })
      expect(diagonal).not.toHaveClass("square--suggested")
      fireEvent.click(diagonal)
      expect(mockApi.submitMove).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole("button", { name: "Square g1" }))
      expect(screen.getByRole("button", { name: "Square f3" })).toHaveClass("square--suggested")
    })

    it("preserves a later turn's question when an earlier answer arrives late", async () => {
      let finishAsk
      mockApi.askAny.mockImplementationOnce(() => new Promise((resolve) => { finishAsk = resolve }))
      mockApi.getGameState.mockResolvedValue({ ...activeState, move_number: 3 })
      render(<GamePage />)
      const button = await screen.findByRole("button", { name: "Can-I?" })
      fireEvent.click(button)

      // Another tab has already played through to our next turn.
      mockApi.getGameState.mockResolvedValue({ ...activeState, move_number: 4 })
      await act(async () => { fireEvent.focus(window) })
      mockApi.getGameState.mockRejectedValue(new Error("Game refresh failed"))
      await act(async () => finishAsk({ has_any: false }))

      expect(screen.getByText("Game refresh failed")).toBeVisible()
      expect(screen.getByLabelText("Current message")).not.toHaveTextContent("Can-I? No")
      expect(button).toBeEnabled()
    })

    it("shows the answer once when a live update arrives before the ask request returns", async () => {
      const offered = { ...activeState, move_number: 5 }
      mockApi.getGameState.mockResolvedValue(offered)
      let finishAsk
      mockApi.askAny.mockImplementationOnce(() => new Promise((resolve) => { finishAsk = resolve }))
      render(<GamePage />)
      fireEvent.click(await screen.findByRole("button", { name: "Can-I?" }))

      mockApi.getGameState.mockResolvedValue({
        ...offered, possible_actions: ["move"],
        referee_turns: [{ turn: 3, white: [{ prompt: "Can-I?", messages: ["No"] }] }],
      })
      await act(async () => { fireEvent.focus(window) })
      mockApi.getGameState.mockRejectedValue(new Error("Game refresh failed"))
      await act(async () => finishAsk({ has_any: false }))

      const log = screen.getByRole("log", { name: "Referee log by turn" })
      expect(within(log).getAllByText("Can-I? No")).toHaveLength(1)
      expect(within(screen.getByLabelText("Current message")).getByText("Can-I? No")).toBeVisible()
    })
  })

  it("asks_the_referee_and_repolls", async () => {
    render(<GamePage />)

    const askButton = await screen.findByRole("button", { name: "Any pawn captures?" })
    fireEvent.click(askButton)

    await waitFor(() => {
      expect(mockApi.askAny).toHaveBeenCalledWith("g-123", "notifil")
      expect(mockApi.getGameState).toHaveBeenCalledTimes(2)
    })
  })

  it("clears_stale_move_highlights_after_ask_any_repolls_the_legal_moves", async () => {
    const updatedState = {
      ...activeState,
      your_fen: "8/8/8/8/8/8/8/4K3",
      allowed_moves: ["a2a3"],
    }

    mockApi.getGameState
      .mockResolvedValueOnce({
        ...activeState,
        your_fen: "8/8/8/8/8/8/8/4K3",
        allowed_moves: ["e4d5"],
      })
      .mockResolvedValue(updatedState)

    render(<GamePage />)

    await screen.findByRole("button", { name: "Square e4" })
    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))
    expect(screen.getByRole("button", { name: "Square d5" })).toHaveClass("square--suggested")

    const pollCountBeforeAskAny = mockApi.getGameState.mock.calls.length
    fireEvent.click(screen.getByRole("button", { name: "Any pawn captures?" }))

    await waitFor(() => {
      expect(mockApi.askAny).toHaveBeenCalledWith("g-123", "notifil")
      expect(mockApi.getGameState.mock.calls.length).toBeGreaterThan(pollCountBeforeAskAny)
    })

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Square e4" })).not.toHaveClass("square--highlighted")
      expect(screen.getByRole("button", { name: "Square d5" })).not.toHaveClass("square--suggested")
    })
  })

  it("reduces_a_hidden_midfield_pawn_to_only_non_capture_moves_after_no_any", async () => {
    const updatedState = {
      ...activeState,
      your_fen: "8/8/8/8/8/8/8/4K3",
      allowed_moves: ["e4e5"],
      referee_log: [{ turn: 1, color: "white", announcement: "No pawn captures" }],
    }

    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      your_fen: "8/8/8/8/8/8/8/4K3",
      allowed_moves: ["e4d5", "e4e5", "e4f5"],
    })
    mockApi.getGameState.mockResolvedValue(updatedState)

    render(<GamePage />)

    await screen.findByRole("button", { name: "Square e4" })
    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))

    expect(screen.getByRole("button", { name: "Square d5" })).toHaveClass("square--suggested")
    expect(screen.getByRole("button", { name: "Square e5" })).toHaveClass("square--suggested")
    expect(screen.getByRole("button", { name: "Square f5" })).toHaveClass("square--suggested")

    const pollCountBeforeAskAny = mockApi.getGameState.mock.calls.length
    fireEvent.click(screen.getByRole("button", { name: "Any pawn captures?" }))

    await waitFor(() => expect(mockApi.getGameState.mock.calls.length).toBeGreaterThan(pollCountBeforeAskAny))

    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))
    expect(screen.getByRole("button", { name: "Square e5" })).toHaveClass("square--suggested")
    expect(screen.getByRole("button", { name: "Square d5" })).not.toHaveClass("square--suggested")
    expect(screen.getByRole("button", { name: "Square f5" })).not.toHaveClass("square--suggested")
  })

  it("reduces_a_hidden_midfield_pawn_to_only_capture_moves_after_has_any", async () => {
    const updatedState = {
      ...activeState,
      your_fen: "8/8/8/8/8/8/8/4K3",
      allowed_moves: ["e4d5", "e4f5"],
      referee_log: [{ turn: 1, color: "white", announcement: "Has pawn captures" }],
    }

    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      your_fen: "8/8/8/8/8/8/8/4K3",
      allowed_moves: ["e4d5", "e4e5", "e4f5"],
    })
    mockApi.getGameState.mockResolvedValue(updatedState)

    render(<GamePage />)

    await screen.findByRole("button", { name: "Square e4" })
    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))

    expect(screen.getByRole("button", { name: "Square d5" })).toHaveClass("square--suggested")
    expect(screen.getByRole("button", { name: "Square e5" })).toHaveClass("square--suggested")
    expect(screen.getByRole("button", { name: "Square f5" })).toHaveClass("square--suggested")

    const pollCountBeforeAskAny = mockApi.getGameState.mock.calls.length
    fireEvent.click(screen.getByRole("button", { name: "Any pawn captures?" }))

    await waitFor(() => expect(mockApi.getGameState.mock.calls.length).toBeGreaterThan(pollCountBeforeAskAny))

    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))
    expect(screen.getByRole("button", { name: "Square d5" })).toHaveClass("square--suggested")
    expect(screen.getByRole("button", { name: "Square f5" })).toHaveClass("square--suggested")
    expect(screen.getByRole("button", { name: "Square e5" })).not.toHaveClass("square--suggested")
  })

  it.each(["cincinnati", "wild16", "rand"])("shows only the supplied pawn destinations in %s", async (ruleVariant) => {
    mockApi.getGame.mockResolvedValue({
      game_id: "g-123",
      game_code: "ABC123",
      rule_variant: ruleVariant,
      state: "active",
      opponent_type: "user",
      white: { username: "fil", role: "user", connected: true },
      black: { username: "opponent", role: "user", connected: true },
      turn: "white",
      move_number: 5,
    })
    mockApi.getGameState.mockResolvedValue({
      ...activeState,
      move_number: 5,
      your_fen: "8/8/8/4P3/8/P4N2/1PPP1PPP/RNBQKB1R w - - 0 1",
      allowed_moves: ["e5e6", "f3g1"],
      possible_actions: ["move"],
    })

    render(<GamePage />)
    fireEvent.click(await screen.findByRole("button", { name: "Square e5" }))
    expect(screen.getByRole("button", { name: "Square e6" })).toHaveClass("square--suggested")
    for (const square of ["d6", "f6"]) {
      expect(screen.getByRole("button", { name: `Square ${square}` })).not.toHaveClass("square--suggested")
    }
  })

  it("renders_all_backend_allowed_moves_even_when_referee_log_says_no_any", async () => {
    mockApi.getGameState.mockResolvedValue({
      ...activeState,
      your_fen: "8/8/8/8/8/8/8/4K3",
      allowed_moves: ["e4d5", "e4e5", "e4f5"],
      scoresheet: {
        turns: [
          {
            turn: 1,
            white: [{ prompt: "Ask any pawn captures", messages: ["No pawn captures"] }],
            black: [],
          },
        ],
      },
    })

    render(<GamePage />)

    await screen.findByRole("button", { name: "Square e4" })
    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Square e5" })).toHaveClass("square--suggested")
    })
    expect(screen.getByRole("button", { name: "Square d5" })).toHaveClass("square--suggested")
    expect(screen.getByRole("button", { name: "Square f5" })).toHaveClass("square--suggested")
  })

  it("renders_backend_allowed_moves_even_for_message_only_no_any_entries", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      move_number: 1,
      your_fen: "8/8/8/8/8/8/PPPPPPPP/4K3",
      allowed_moves: ["e2d3", "e2e3", "e2e4", "e2f3"],
      scoresheet: {
        turns: [
          {
            turn: 1,
            white: [{ messages: ["No pawn captures"] }],
            black: [],
          },
        ],
      },
    })

    render(<GamePage />)

    await screen.findByRole("button", { name: "Square e2" })
    fireEvent.click(screen.getByRole("button", { name: "Square e2" }))

    expect(screen.getByRole("button", { name: "Square e3" })).toHaveClass("square--suggested")
    expect(screen.getByRole("button", { name: "Square e4" })).toHaveClass("square--suggested")
    expect(screen.getByRole("button", { name: "Square d3" })).toHaveClass("square--suggested")
    expect(screen.getByRole("button", { name: "Square f3" })).toHaveClass("square--suggested")
  })

  it.each([
    ["cincinnati", "No pawn captures"],
    ["wild16", "No pawn captures"],
  ])("hides_any_and_keeps_backend_allowed_moves_after_%s_no_pawn_capture_announcement", async (ruleVariant, message) => {
    mockApi.getGame.mockResolvedValueOnce({
      game_id: "g-123",
      game_code: "ABC123",
      rule_variant: ruleVariant,
      state: "active",
      opponent_type: "user",
      white: { username: "fil", role: "user", connected: true },
      black: { username: "opponent", role: "user", connected: true },
      turn: "white",
      move_number: 1,
      created_at: "2026-04-02T12:00:00Z",
    })
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      move_number: 1,
      possible_actions: ["move"],
      your_fen: "8/8/8/8/8/8/8/4K3",
      allowed_moves: ["e4d5", "e4e5", "e4f5"],
      scoresheet: {
        turns: [
          {
            turn: 1,
            white: [{ messages: [message] }],
            black: [],
          },
        ],
      },
    })

    render(<GamePage />)

    await screen.findByRole("button", { name: "Square e4" })
    expect(screen.queryByRole("button", { name: "Any pawn captures?" })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))
    expect(screen.getByRole("button", { name: "Square e5" })).toHaveClass("square--suggested")
    expect(screen.getByRole("button", { name: "Square d5" })).toHaveClass("square--suggested")
    expect(screen.getByRole("button", { name: "Square f5" })).toHaveClass("square--suggested")
  })

  it.each(["cincinnati", "wild16"])("hides_any_for_%s_even_if_backend_sends_stale_action", async (ruleVariant) => {
    mockApi.getGame.mockResolvedValueOnce({
      game_id: "g-123",
      game_code: "ABC123",
      rule_variant: ruleVariant,
      state: "active",
      opponent_type: "user",
      white: { username: "fil", role: "user", connected: true },
      black: { username: "opponent", role: "user", connected: true },
      turn: "white",
      move_number: 1,
      created_at: "2026-04-02T12:00:00Z",
    })
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      possible_actions: ["move", "ask_any"],
    })

    render(<GamePage />)

    await screen.findByRole("button", { name: "Square e2" })
    expect(screen.queryByRole("button", { name: "Any pawn captures?" })).not.toBeInTheDocument()
  })

  it.each([
    ["cincinnati", "Has pawn capture"],
    ["wild16", "1 pawn try"],
  ])("does_not_apply_berkeley_has_any_constraint_to_%s_announcements", async (ruleVariant, message) => {
    mockApi.getGame.mockResolvedValueOnce({
      game_id: "g-123",
      game_code: "ABC123",
      rule_variant: ruleVariant,
      state: "active",
      opponent_type: "user",
      white: { username: "fil", role: "user", connected: true },
      black: { username: "opponent", role: "user", connected: true },
      turn: "white",
      move_number: 1,
      created_at: "2026-04-02T12:00:00Z",
    })
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      move_number: 1,
      possible_actions: ["move"],
      your_fen: "8/8/8/8/8/8/8/4K3",
      allowed_moves: ["e4d5", "e4e5", "e4f5"],
      scoresheet: {
        turns: [
          {
            turn: 1,
            white: [{ messages: [message] }],
            black: [],
          },
        ],
      },
    })

    render(<GamePage />)

    await screen.findByRole("button", { name: "Square e4" })
    expect(screen.queryByRole("button", { name: "Any pawn captures?" })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))
    expect(screen.getByRole("button", { name: "Square d5" })).toHaveClass("square--suggested")
    expect(screen.getByRole("button", { name: "Square e5" })).toHaveClass("square--suggested")
    expect(screen.getByRole("button", { name: "Square f5" })).toHaveClass("square--suggested")
  })

  it("renders_all_backend_allowed_moves_even_when_referee_log_says_has_any", async () => {
    mockApi.getGameState.mockResolvedValue({
      ...activeState,
      your_fen: "8/8/8/8/8/8/8/4K3",
      allowed_moves: ["e4d5", "e4e5", "e4f5"],
      scoresheet: {
        turns: [
          {
            turn: 1,
            white: [{ prompt: "Ask any pawn captures", messages: ["Has pawn captures"] }],
            black: [],
          },
        ],
      },
    })

    render(<GamePage />)

    await screen.findByRole("button", { name: "Square e4" })
    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Square d5" })).toHaveClass("square--suggested")
      expect(screen.getByRole("button", { name: "Square f5" })).toHaveClass("square--suggested")
    })
    expect(screen.getByRole("button", { name: "Square e5" })).toHaveClass("square--suggested")
  })

  it.each(["english", "crazykrieg"])("keeps_backend_allowed_moves_after_one_failed_pawn_try_for_%s", async (ruleVariant) => {
    mockApi.getGame.mockResolvedValueOnce({
      game_id: "g-123",
      game_code: "ABC123",
      rule_variant: ruleVariant,
      state: "active",
      opponent_type: "user",
      white: { username: "fil", role: "user", connected: true },
      black: { username: "opponent", role: "user", connected: true },
      turn: "white",
      move_number: 1,
      created_at: "2026-04-02T12:00:00Z",
    })
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      move_number: 1,
      possible_actions: ["move", "ask_any"],
      your_fen: "8/8/8/8/8/8/8/4K3",
      allowed_moves: ["e4d5", "e4e5", "e4f5"],
      scoresheet: {
        turns: [
          {
            turn: 1,
            white: [
              { prompt: "Ask any pawn captures", messages: ["Has pawn captures"] },
              { prompt: "Move attempt", move_uci: "e4f5", messages: ["Illegal move"] },
            ],
            black: [],
          },
        ],
      },
    })

    render(<GamePage />)

    await screen.findByRole("button", { name: "Square e4" })
    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))

    expect(screen.getByRole("button", { name: "Square d5" })).toHaveClass("square--suggested")
    expect(screen.getByRole("button", { name: "Square e5" })).toHaveClass("square--suggested")
    expect(screen.getByRole("button", { name: "Square f5" })).toHaveClass("square--suggested")
  })

  it("does_not_apply_an_old_no_any_constraint_to_a_later_turn", async () => {
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      move_number: 3,
      your_fen: "8/8/8/8/8/8/8/4K3",
      allowed_moves: ["e4d5", "e4e5", "e4f5"],
      scoresheet: {
        turns: [
          {
            turn: 1,
            white: [{ prompt: "Ask any pawn captures", messages: ["No pawn captures"] }],
            black: [],
          },
        ],
      },
    })

    render(<GamePage />)

    await screen.findByRole("button", { name: "Square e4" })
    fireEvent.click(screen.getByRole("button", { name: "Square e4" }))

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Square d5" })).toHaveClass("square--suggested")
      expect(screen.getByRole("button", { name: "Square e5" })).toHaveClass("square--suggested")
      expect(screen.getByRole("button", { name: "Square f5" })).toHaveClass("square--suggested")
    })
  })

  it("renders_black_backend_allowed_moves_even_when_referee_log_says_no_any", async () => {
    mockApi.getGame.mockResolvedValueOnce({
      game_id: "g-123",
      game_code: "ABC123",
      rule_variant: "berkeley_any",
      state: "active",
      opponent_type: "user",
      white: { username: "fil", role: "user", connected: true },
      black: { username: "llm_gptnano", role: "bot", connected: true },
      turn: "black",
      move_number: 2,
      created_at: "2026-04-02T12:00:00Z",
    })
    mockApi.getGameState.mockResolvedValueOnce({
      ...activeState,
      turn: "black",
      move_number: 2,
      your_color: "black",
      your_fen: "8/8/8/3p4/8/8/8/4k3",
      allowed_moves: ["d5c4", "d5d4", "d5e4"],
      possible_actions: ["move", "ask_any"],
      scoresheet: {
        turns: [
          {
            turn: 1,
            white: [],
            black: [{ messages: ["No pawn captures"] }],
          },
        ],
      },
    })

    render(<GamePage />)

    await screen.findByRole("button", { name: "Square d5" })
    fireEvent.click(screen.getByRole("button", { name: "Square d5" }))

    expect(screen.getByRole("button", { name: "Square d4" })).toHaveClass("square--suggested")
    expect(screen.getByRole("button", { name: "Square c4" })).toHaveClass("square--suggested")
    expect(screen.getByRole("button", { name: "Square e4" })).toHaveClass("square--suggested")
  })

  it("keeps_ask_any_visible_but_disabled_when_already_used_this_ply", async () => {
    mockApi.getGameState.mockResolvedValueOnce({ ...activeState, possible_actions: ["move"] })

    render(<GamePage />)

    await screen.findByText(/Game code:/i)
    const askButton = screen.getByRole("button", { name: "Any pawn captures?" })
    expect(askButton).toBeDisabled()

    fireEvent.click(askButton)
    expect(mockApi.askAny).not.toHaveBeenCalled()
  })

  it("stops_polling_when_game_completed", async () => {
    mockApi.getGameState.mockResolvedValueOnce({ ...activeState, state: "completed", possible_actions: [] })

    render(<GamePage />)

    await screen.findByText(/State:/i)
    await sleep(650)

    expect(mockApi.getGameState).toHaveBeenCalledTimes(1)
  })
})

describe("GamePage browser translation", () => {
  it("keeps_the_opponent_row_usable_when_translated_before_metadata_arrives", async () => {
    const capturedErrors = []
    class TranslationErrorBoundary extends Component {
      state = { failed: false }

      static getDerivedStateFromError() {
        return { failed: true }
      }

      componentDidCatch(error) {
        capturedErrors.push(error)
      }

      render() {
        return this.state.failed ? <p>Game rendering failed</p> : this.props.children
      }
    }

    let resolveMetadata
    mockApi.getGame.mockImplementationOnce(() => new Promise((resolve) => {
      resolveMetadata = resolve
    }))
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})

    try {
      render(<TranslationErrorBoundary><GamePage /></TranslationErrorBoundary>)
      const row = (await screen.findByText("Against:")).closest("li")
      expect(row).toHaveTextContent("Waiting…")

      // Translators replace text nodes while state and metadata load independently.
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
      let placeholder = walker.nextNode()
      while (placeholder && !placeholder.textContent.includes("Waiting")) {
        placeholder = walker.nextNode()
      }
      expect(placeholder).toBeTruthy()
      const translated = document.createElement("font")
      translated.textContent = "Ожидание…"
      placeholder.parentNode.replaceChild(translated, placeholder)

      await act(async () => resolveMetadata({
        game_id: "g-123",
        game_code: "ABC123",
        state: "active",
        rule_variant: "berkeley_any",
        opponent_type: "bot",
        white: { username: "notifil", role: "user" },
        black: { username: "llm_gptnano", role: "bot", elo: 1342 },
      }))

      expect(capturedErrors).toEqual([])
      expect(screen.queryByText("Ожидание…")).not.toBeInTheDocument()
      expect(screen.getByRole("link", { name: "llm_gptnano (bot)" }))
        .toHaveAttribute("href", "/user/llm_gptnano")
      expect(screen.getByRole("button", { name: "Square e2" })).toBeInTheDocument()
    } finally {
      consoleError.mockRestore()
    }
  })
})
