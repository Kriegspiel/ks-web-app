import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { MemoryRouter, Route, Routes } from "react-router"
import TutorPage from "../pages/Tutor"

const api = vi.hoisted(() => ({
  default: { get: vi.fn() }, getTutorGames: vi.fn(), getTutorAttempt: vi.fn(), getTutorHistory: vi.fn(),
  getTutorWorkspace: vi.fn(), getTutorSession: vi.fn(), createTutorSession: vi.fn(), sendTutorMessage: vi.fn(),
  stopTutorSession: vi.fn(), actTutorExercise: vi.fn(), removeTutorMemory: vi.fn(), renameTutorSession: vi.fn(),
}))
vi.mock("../services/api", () => api)

function session(overrides = {}) { return { session_id: "s1", title: "Learning session", game_code: null, status: "idle", activity: "Your turn.", messages: [], ...overrides } }
function exercise(overrides = {}) { return {
  exercise_id: "e1", session_id: "s1", kind: "play", skill: "Uncertainty", prompt: "Keep two possibilities open.", game_code: "ABC234", ply: 3,
  color: "white", variant: "berkeley_any", board_fen: "8/8/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1", revision: 0,
  hints: [], hints_remaining: 1, hint_count: 0, revealed: false, events: [], due_at: "2026-10-30T00:00:00Z", can_ask_any: true,
  scoresheet: { turns: [{ turn: 1, white: ["Your earlier move", { message: "Pawn capture on e4" }], black: [] }] },
  ...overrides,
} }
function workspace(overrides = {}) { return {
  connection: { connected: true }, sessions: [session()], learning: { notes: {}, goals: {}, practice: [] },
  history: { total: 142, next_offset: null, games: [{ game_code: "ABC234", opponent: "randobot", result: { winner: "white" }, variant: "berkeley_any", completed_moves: 25, color: "white" }] }, ...overrides,
} }
function mount(path = "/tutor") {
  return render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/tutor" element={<TutorPage />} /><Route path="/game/:gameCode/review/tutor" element={<TutorPage />} /></Routes></MemoryRouter>)
}
async function ready() { await screen.findByRole("heading", { name: "Your kriegspiel tutor" }); await screen.findByRole("heading", { name: /Your games/ }) }
async function boardReady(data = exercise()) {
  api.getTutorWorkspace.mockResolvedValue(workspace({ learning: { notes: {}, goals: {}, practice: [data] } }))
  mount("/tutor?session=s1")
  await screen.findByRole("grid", { name: "Chess board" })
  return data
}
beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })
  api.getTutorWorkspace.mockResolvedValue(workspace())
  api.getTutorSession.mockResolvedValue(session())
  api.createTutorSession.mockResolvedValue(session())
  api.sendTutorMessage.mockResolvedValue(session())
  api.stopTutorSession.mockResolvedValue(session())
  api.actTutorExercise.mockResolvedValue(exercise({ revision: 1 }))
  api.removeTutorMemory.mockResolvedValue({ removed: true })
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

it("loads_subscription_status_without_starting_inference_and_shows_empty_learning_states", async () => {
  api.getTutorWorkspace.mockResolvedValue(workspace({ connection: { connected: false }, sessions: [] }))
  mount()
  expect(screen.getByRole("status")).toHaveTextContent("Loading")
  await ready()
  expect(screen.getByRole("heading", { name: "Connect your ChatGPT plan" })).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Find a teaching moment" })).toBeDisabled()
  expect(screen.getByRole("heading", { name: "Your games 142" })).toBeInTheDocument()
  expect(screen.getByRole("link", { name: /vs\. randobot Win Berkeley \+ Any · 25 moves as white/ })).toHaveAttribute("href", "/game/ABC234/review/tutor")
  expect(screen.getByRole("button", { name: "Copy game code ABC234" }).closest("a")).toBeNull()
  expect(screen.queryByText("A learning programme built from your games and your thinking.")).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole("tab", { name: "Progress & memory" }))
  expect(screen.getByText(/Your coach will propose a focused goal/)).toBeInTheDocument()
  expect(api.sendTutorMessage).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("tab", { name: "Coach & board" }))
})

it("creates_a_personal_session_and_sends_a_message_with_idempotency_key", async () => {
  mount()
  await ready()
  fireEvent.change(screen.getByLabelText("Message your tutor"), { target: { value: "Teach me to reason about checks" } })
  fireEvent.click(screen.getByRole("button", { name: "Send" }))
  await waitFor(() => expect(api.sendTutorMessage).toHaveBeenCalledWith("s1", { request_id: expect.any(String), text: "Teach me to reason about checks" }))
  expect(api.createTutorSession).toHaveBeenCalledWith({ game_code: null })
  await waitFor(() => expect(screen.getByLabelText("Message your tutor")).toHaveValue(""))
  fireEvent.click(screen.getByRole("button", { name: "New session" }))
  fireEvent.submit(screen.getByLabelText("Message your tutor").closest("form"))
  expect(api.sendTutorMessage).toHaveBeenCalledTimes(1)
})

it("opens_game_context_and_requests_an_interactive_lesson", async () => {
  mount("/game/ABC234/review/tutor")
  await ready()
  fireEvent.click(screen.getByRole("button", { name: "Find a teaching moment" }))
  await waitFor(() => expect(api.createTutorSession).toHaveBeenCalledWith({ game_code: "ABC234" }))
  expect(api.sendTutorMessage.mock.calls[0][1].text).toContain("Study my game ABC234")
  const heading = screen.getByRole("heading", { name: /^Discuss game/ })
  expect(within(heading).getByRole("button", { name: "Copy game code ABC234" })).toHaveClass("copy-code")
})

it("sends_with_command_enter_only_and_keeps_other_enter_combinations_and_ime_untouched", async () => {
  mount("/game/ABC234/review/tutor")
  await ready()
  const field = screen.getByRole("textbox", { name: "Message your tutor" })
  fireEvent.change(field, { target: { value: "Any earlier chance for mate?" } })
  for (const keys of [{ key: "Enter" }, { key: "Enter", shiftKey: true }, { key: "Enter", ctrlKey: true }, { key: "a", metaKey: true }, { key: "Enter", metaKey: true, repeat: true }, { key: "Enter", metaKey: true, isComposing: true }]) {
    expect(fireEvent.keyDown(field, keys)).toBe(true)
  }
  expect(api.sendTutorMessage).not.toHaveBeenCalled()
  expect(screen.getByRole("button", { name: "Send" })).toHaveAttribute("aria-keyshortcuts", "Meta+Enter")
  expect(fireEvent.keyDown(field, { key: "Enter", metaKey: true })).toBe(false)
  await waitFor(() => expect(api.sendTutorMessage).toHaveBeenCalledTimes(1))
  expect(api.createTutorSession).toHaveBeenCalledWith({ game_code: "ABC234" })
  expect(api.sendTutorMessage).toHaveBeenCalledWith("s1", { request_id: expect.any(String), text: "Any earlier chance for mate?" })
  await waitFor(() => expect(field).toHaveValue(""))
})

it.each(["empty", "disconnected", "running", "pending"])("command_enter_preserves_the_%s_send_guard", async (guard) => {
  if (guard === "disconnected") api.getTutorWorkspace.mockResolvedValue(workspace({ connection: { connected: false } }))
  if (guard === "running") api.getTutorSession.mockResolvedValue(session({ status: "running" }))
  let resolve
  if (guard === "pending") api.sendTutorMessage.mockImplementation(() => new Promise((done) => { resolve = done }))
  mount("/tutor?session=s1")
  await ready()
  await screen.findByRole("heading", { name: "Learning session" })
  const field = screen.getByRole("textbox", { name: "Message your tutor" })
  fireEvent.change(field, { target: { value: guard === "empty" ? "   " : "Explain this move" } })
  if (guard === "pending") fireEvent.keyDown(field, { key: "Enter", metaKey: true })
  fireEvent.keyDown(field, { key: "Enter", metaKey: true })
  expect(api.createTutorSession).not.toHaveBeenCalled()
  expect(api.sendTutorMessage).toHaveBeenCalledTimes(guard === "pending" ? 1 : 0)
  if (resolve) await act(async () => resolve(session()))
})

it("starts_a_short_lesson_from_a_conversation_prompt", async () => {
  mount()
  await ready()
  fireEvent.click(screen.getByRole("button", { name: "I have five minutes. What should I practise?" }))
  await waitFor(() => expect(api.sendTutorMessage).toHaveBeenCalledWith("s1", expect.objectContaining({ text: "I have five minutes. What should I practise?" })))
})

it("opens_saved_conversations_and_renders_clickable_evidence_safely", async () => {
  api.getTutorSession.mockResolvedValue(session({ messages: [
    { role: "user", text: "I thought the bishop was pinned." },
    { role: "assistant", text: "Let’s compare ABC234:3 with your explanation. <script>never execute</script>" },
  ] }))
  mount()
  await ready()
  fireEvent.click(screen.getByRole("button", { name: /Learning session/ }))
  await screen.findByText("I thought the bishop was pinned.")
  expect(await screen.findByRole("link", { name: "ABC234 · attempt 3" })).toHaveAttribute("href", "/game/ABC234/review")
  expect(screen.getByText(/never execute/)).toBeInTheDocument()
  expect(document.querySelector("script")).toBeNull()
  expect(api.sendTutorMessage).not.toHaveBeenCalled()
})

it("records_board_moves_marks_hints_reset_and_reveal_without_model_calls", async () => {
  await boardReady()
  fireEvent.click(screen.getByRole("button", { name: "Square e2" }))
  fireEvent.click(screen.getByRole("button", { name: "Square e4" }))
  expect(screen.getByLabelText("Move attempt")).toHaveValue("e2e4")
  fireEvent.click(screen.getByLabelText("Mark possible squares"))
  fireEvent.click(screen.getByRole("button", { name: "Square d5" }))
  fireEvent.click(screen.getByRole("button", { name: "Square d5" }))
  fireEvent.contextMenu(screen.getByRole("button", { name: "Square e5" }))
  expect(screen.getByText("Possibilities: e5")).toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "Try move" }))
  await waitFor(() => expect(api.actTutorExercise).toHaveBeenCalledWith("e1", expect.objectContaining({ action: "move", value: "e2e4", marks: ["e5"], revision: 0 })))
  await waitFor(() => expect(screen.getByLabelText("Move attempt")).toHaveValue(""))
  for (const [label, action] of [["Any pawn captures?", "ask_any"], ["Give me a hint", "hint"], ["Retry position", "reset"], ["Reveal full board", "reveal"]]) {
    fireEvent.click(screen.getByRole("button", { name: label }))
    await waitFor(() => expect(api.actTutorExercise).toHaveBeenLastCalledWith("e1", expect.objectContaining({ action })))
    await waitFor(() => expect(screen.getByRole("button", { name: "Retry position" })).not.toBeDisabled())
  }
  expect(api.sendTutorMessage).not.toHaveBeenCalled()
})

it("allows_typed_promotion_attempts_and_discusses_saved_practice", async () => {
  await boardReady()
  fireEvent.change(screen.getByLabelText("Move attempt"), { target: { value: "e7e8q" } })
  fireEvent.click(screen.getByRole("button", { name: "Try move" }))
  await waitFor(() => expect(api.actTutorExercise).toHaveBeenCalledWith("e1", expect.objectContaining({ value: "e7e8q" })))
  await waitFor(() => expect(screen.getByRole("button", { name: "Discuss this practice" })).not.toBeDisabled())
  fireEvent.click(screen.getByRole("button", { name: "Discuss this practice" }))
  await waitFor(() => expect(api.sendTutorMessage).toHaveBeenCalledWith("s1", expect.objectContaining({ text: expect.stringContaining("exercise e1") })))
  expect(api.createTutorSession).not.toHaveBeenCalled()
})

it("shows_revealed_assisted_events_hints_and_referee_feedback", async () => {
  await boardReady(exercise({ revealed: true, hints_remaining: 0, hints: ["Look for an alternative."], hint_count: 1,
    events: [{ action: "move", value: "e2e4", answer: { announcement: "REGULAR_MOVE" }, opponent_answer: { announcement: "REGULAR_MOVE" }, assisted: true },
      { action: "predict", expected: "REGULAR_MOVE", correct: true }, { action: "predict", expected: "ILLEGAL_MOVE", correct: false }] }))
  expect(screen.getByRole("button", { name: "Try move" })).toBeDisabled()
  expect(screen.getByRole("button", { name: "Give me a hint" })).toBeDisabled()
  expect(screen.getByRole("button", { name: "Reveal full board" })).toBeDisabled()
  expect(screen.getByText(/Hint 1: Look for an alternative/)).toBeInTheDocument()
  expect(screen.getByText(/Full board revealed/)).toBeInTheDocument()
  expect(screen.getByText(/Compare with your prediction/)).toBeInTheDocument()
})

it("supports_referee_predictions_and_disables_repeat_answers", async () => {
  const data = exercise({ kind: "predict", target: "e2e4", can_ask_any: false })
  api.actTutorExercise.mockResolvedValue({ ...data, events: [{ action: "predict", expected: "REGULAR_MOVE", correct: true }] })
  await boardReady(data)
  fireEvent.click(screen.getByRole("button", { name: "regular move" }))
  await waitFor(() => expect(screen.getByRole("button", { name: "regular move" })).toBeDisabled())
  expect(api.actTutorExercise).toHaveBeenCalledWith("e1", expect.objectContaining({ action: "predict", value: "REGULAR_MOVE" }))
})

it("saves_an_explanation_with_marked_possibilities", async () => {
  await boardReady(exercise({ kind: "explain", can_ask_any: false }))
  fireEvent.change(screen.getByLabelText("Your reasoning"), { target: { value: "Two explanations fit the referee answers." } })
  fireEvent.click(screen.getByRole("button", { name: "Save explanation & marks" }))
  await waitFor(() => expect(api.actTutorExercise).toHaveBeenCalledWith("e1", expect.objectContaining({ action: "explain", value: "Two explanations fit the referee answers." })))
})

it("shows_evidence_based_goals_correctable_memory_and_saved_practice", async () => {
  const evidence = [{ game_code: "ABC234", ply: 3 }]
  api.getTutorWorkspace.mockResolvedValue(workspace({ learning: {
    goals: { g: { key: "g", title: "Maintain alternatives", status: "active", rationale: "A recurring decision.", success_criterion: "Explain alternatives without prompting.", next_activity: "Try another game.", evidence } },
    notes: { n: { key: "n", kind: "hypothesis", skill: "Uncertainty", confidence: "low", text: "Needs more evidence.", evidence } },
    practice: [exercise({ hint_count: 1, revealed: true, events: [{ action: "move" }, { action: "hint" }] })],
  } }))
  mount()
  await ready()
  fireEvent.click(screen.getByRole("tab", { name: "Progress & memory" }))
  expect(screen.getByText("Maintain alternatives")).toBeInTheDocument()
  expect(screen.getByText("hypothesis · low confidence")).toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "Forget this note" }))
  await waitFor(() => expect(api.removeTutorMemory).toHaveBeenCalledWith({ kind: "note", key: "n" }))
  await waitFor(() => expect(screen.getByRole("button", { name: "Remove goal" })).not.toBeDisabled())
  fireEvent.click(screen.getByRole("button", { name: "Remove goal" }))
  await waitFor(() => expect(api.removeTutorMemory).toHaveBeenCalledWith({ kind: "goal", key: "g" }))
  fireEvent.click(screen.getByRole("button", { name: "Open practice" }))
  await screen.findByRole("grid", { name: "Chess board" })
})

it("polls_only_running_turns_refreshes_learning_and_allows_cancellation", async () => {
  vi.useFakeTimers()
  api.getTutorSession.mockResolvedValue(session({ status: "running", activity: "Studying your game…" }))
  mount("/tutor?session=s1")
  await act(async () => {})
  expect(screen.getByRole("button", { name: "Stop thinking" })).toBeInTheDocument()
  api.getTutorSession.mockResolvedValue(session({ messages: [{ role: "assistant", text: "Ready to practise." }] }))
  await act(async () => { await vi.advanceTimersByTimeAsync(1500) })
  expect(screen.getByText("Ready to practise.")).toBeInTheDocument()
  expect(api.getTutorWorkspace).toHaveBeenCalledTimes(2)
  cleanup()
  api.getTutorSession.mockResolvedValue(session({ status: "running" }))
  mount("/tutor?session=s1")
  await act(async () => {})
  fireEvent.click(screen.getByRole("button", { name: "Stop thinking" }))
  await act(async () => {})
  expect(api.stopTutorSession).toHaveBeenCalledWith("s1")
})

it("keeps_visible_errors_for_loading_sending_practice_and_memory_failures", async () => {
  api.getTutorWorkspace.mockRejectedValueOnce(new Error("Connection unavailable"))
  mount()
  await screen.findByRole("alert")
  expect(screen.getByRole("alert")).toHaveTextContent("Connection unavailable")
  cleanup()
  api.getTutorSession.mockRejectedValueOnce(new Error("Session unavailable"))
  mount("/tutor?session=s1")
  await screen.findByText("Session unavailable")
  cleanup()
  api.sendTutorMessage.mockRejectedValueOnce(new Error("Usage limit reached"))
  mount()
  await ready()
  fireEvent.click(screen.getByRole("button", { name: "Find a teaching moment" }))
  await screen.findByText("Usage limit reached")
  cleanup()
  api.actTutorExercise.mockRejectedValueOnce(new Error("Exercise changed"))
  await boardReady()
  fireEvent.click(screen.getByRole("button", { name: "Give me a hint" }))
  await screen.findByText("Exercise changed")
})

it("ignores_workspace_and_session_responses_after_unmount", async () => {
  let resolve
  api.getTutorWorkspace.mockReturnValueOnce(new Promise((done) => { resolve = done }))
  const view = mount()
  view.unmount()
  await act(async () => resolve(workspace()))
  let reject
  api.getTutorWorkspace.mockReturnValueOnce(new Promise((_done, fail) => { reject = fail }))
  const other = mount()
  other.unmount()
  await act(async () => reject(new Error("late")))
  let rejectSession
  api.getTutorSession.mockReturnValueOnce(new Promise((_done, fail) => { rejectSession = fail }))
  const saved = mount("/tutor?session=s1")
  await ready()
  saved.unmount()
  await act(async () => rejectSession(new Error("late session")))
  let resolveSession
  api.getTutorSession.mockReturnValueOnce(new Promise((done) => { resolveSession = done }))
  const lateSession = mount("/tutor?session=s1")
  await ready()
  lateSession.unmount()
  await act(async () => resolveSession(session()))
})

it("handles_poll_errors_and_ignores_late_poll_results", async () => {
  vi.useFakeTimers()
  api.getTutorSession.mockResolvedValue(session({ status: "running" }))
  let view = mount("/tutor?session=s1")
  await act(async () => {})
  await act(async () => { await vi.advanceTimersByTimeAsync(1500) })
  expect(screen.getByRole("button", { name: "Stop thinking" })).toBeInTheDocument()
  api.getTutorSession.mockRejectedValueOnce(new Error("Polling failed"))
  await act(async () => { await vi.advanceTimersByTimeAsync(1500) })
  expect(screen.getByRole("alert")).toHaveTextContent("Polling failed")
  let resolve
  api.getTutorSession.mockReturnValueOnce(new Promise((done) => { resolve = done }))
  await act(async () => { await vi.advanceTimersByTimeAsync(1500) })
  view.unmount()
  await act(async () => resolve(session()))

  api.getTutorSession.mockResolvedValue(session({ status: "running" }))
  view = mount("/tutor?session=s1")
  await act(async () => {})
  let reject
  api.getTutorSession.mockReturnValueOnce(new Promise((_done, fail) => { reject = fail }))
  await act(async () => { await vi.advanceTimersByTimeAsync(1500) })
  view.unmount()
  await act(async () => reject(new Error("Late poll failure")))

  api.getTutorSession.mockResolvedValue(session({ status: "running" }))
  view = mount("/tutor?session=s1")
  await act(async () => {})
  api.getTutorSession.mockResolvedValue(session())
  let resolveWorkspace
  api.getTutorWorkspace.mockReturnValueOnce(new Promise((done) => { resolveWorkspace = done }))
  await act(async () => { await vi.advanceTimersByTimeAsync(1500) })
  view.unmount()
  await act(async () => resolveWorkspace(workspace()))
})

it("respects_variants_without_Any_and_shows_unrevealed_practice_history", async () => {
  await boardReady(exercise({ can_ask_any: false }))
  expect(screen.queryByRole("button", { name: "Any pawn captures?" })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole("tab", { name: "Progress & memory" }))
  expect(screen.getByText(/0 hints · 0 recorded attempts/)).toBeInTheDocument()
})

it("paginates_all_games_with_opponent_outcomes_and_recovers_without_model_calls", async () => {
  const first = workspace().history.games[0]
  api.getTutorWorkspace.mockResolvedValue(workspace({ history: { total: 4, games: [first], next_offset: 1 } }))
  mount("/game/ABC234/review/tutor")
  await ready()
  expect(screen.getByRole("region", { name: "Completed game list" })).toHaveAttribute("tabindex", "0")
  expect(screen.getByRole("link", { name: /randobot Win/ })).toHaveAttribute("aria-current", "page")
  let done
  api.getTutorGames.mockReturnValueOnce(new Promise((resolve) => { done = resolve }))
  fireEvent.click(screen.getByRole("button", { name: "Load more games" }))
  expect(screen.getByRole("button", { name: "Loading games…" })).toBeDisabled()
  await act(async () => done({ total: 4, next_offset: 2, games: [first, { ...first, game_code: "BCD234", opponent: "human", result: { winner: "black" } }] }))
  expect(screen.getByRole("link", { name: /human Loss/ })).toBeInTheDocument()
  expect(screen.getAllByRole("link", { name: /randobot Win/ })).toHaveLength(1)
  api.getTutorGames.mockRejectedValueOnce(new Error("Games unavailable"))
  fireEvent.click(screen.getByRole("button", { name: "Load more games" }))
  await screen.findByText("Games unavailable")
  api.getTutorGames.mockResolvedValueOnce({ total: 4, next_offset: null, games: [
    { ...first, game_code: "CDE234", opponent: null, result: { winner: null } },
    { ...first, game_code: "DEF234", result: undefined },
  ] })
  fireEvent.click(screen.getByRole("button", { name: "Load more games" }))
  await screen.findByText("Draw")
  expect(screen.getByText("vs. Unknown opponent")).toBeInTheDocument()
  expect(screen.getByText("Result unavailable")).toBeInTheDocument()
  expect(api.sendTutorMessage).not.toHaveBeenCalled()
})

it("replays_archived_history_without_changing_practice_and_restores_the_board", async () => {
  api.getTutorHistory.mockResolvedValue({ events: [{ ply: 1, turn: 1, color: "white", attempt: "e2e4", before_fen: "8/8/8/8/8/8/8/R7 w - - 0 1",
    after_fen: "8/8/8/8/8/8/8/1R6 w - - 0 1", answer: { move_done: true }, messages: ["Move complete"] }], next_start: null })
  await boardReady()
  const details = document.querySelector(".coach-referee-history")
  details.open = true
  fireEvent(details, new Event("toggle"))
  fireEvent.click(await screen.findByRole("button", { name: /Attempt 1 · e2e4/ }))
  expect(screen.getByText(/Your view after attempt 1/)).toBeInTheDocument()
  expect(screen.getByLabelText("Move attempt")).toBeDisabled()
  fireEvent.submit(screen.getByLabelText("Move attempt").closest("form"))
  expect(api.actTutorExercise).not.toHaveBeenCalled()
  fireEvent.click(screen.getAllByRole("button", { name: "Return to practice" })[0])
  expect(screen.getByLabelText("Move attempt")).not.toBeDisabled()
  fireEvent.click(screen.getByRole("button", { name: "First" }))
  expect(screen.getByText("Starting position. Practice is unchanged.")).toBeInTheDocument()
  fireEvent.click(screen.getAllByRole("button", { name: "Return to practice" })[1])
  expect(api.sendTutorMessage).not.toHaveBeenCalled()
})

it("renames_the_current_session_title_and_sidebar_without_inference", async () => {
  api.getTutorWorkspace.mockResolvedValue(workspace({ sessions: [session(), session({ session_id: "s2", title: "Other lesson" })] }))
  api.renameTutorSession.mockResolvedValue({ session_id: "s1", title: "My renamed lesson" })
  mount("/tutor?session=s1")
  await screen.findByRole("button", { name: "Rename learning session: Learning session" })
  fireEvent.click(screen.getByRole("button", { name: /Rename learning session:/ }))
  fireEvent.change(screen.getByLabelText("Learning session name"), { target: { value: "My renamed lesson" } })
  fireEvent.click(screen.getByRole("button", { name: "Save session name" }))
  await screen.findByRole("heading", { name: "My renamed lesson" })
  expect(screen.getByRole("button", { name: "My renamed lesson idle" })).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Other lesson idle" })).toBeInTheDocument()
  expect(api.renameTutorSession).toHaveBeenCalledWith("s1", { title: "My renamed lesson" })
  expect(api.sendTutorMessage).not.toHaveBeenCalled()
})

it.each([null, "s2"])("does_not_replace_the_active_session_when_an_earlier_rename_finishes_after_switching_to_%s", async (target) => {
  let resolve
  api.getTutorWorkspace.mockResolvedValue(workspace({ sessions: [session(), session({ session_id: "s2", title: "Other lesson" })] }))
  api.renameTutorSession.mockReturnValueOnce(new Promise((done) => { resolve = done }))
  mount("/tutor?session=s1")
  fireEvent.click(await screen.findByRole("button", { name: /Rename learning session:/ }))
  fireEvent.click(screen.getByRole("button", { name: "Save session name" }))
  if (target) {
    api.getTutorSession.mockResolvedValue(session({ session_id: "s2", title: "Other lesson" }))
    fireEvent.click(screen.getByRole("button", { name: "Other lesson idle" }))
    await screen.findByRole("heading", { name: "Other lesson" })
  } else fireEvent.click(screen.getByRole("button", { name: "New session" }))
  await act(async () => resolve({ session_id: "s1", title: "Renamed earlier lesson" }))
  expect(screen.getByRole("button", { name: "Renamed earlier lesson idle" })).toBeInTheDocument()
  expect(screen.queryByRole("heading", { name: "Renamed earlier lesson" })).not.toBeInTheDocument()
})

it("renders_the_four_practice_actions_as_labeled_icon_only_controls", async () => {
  await boardReady(exercise({ kind: "explain" }))
  const group = screen.getByRole("group", { name: "Practice actions" })
  const buttons = within(group).getAllByRole("button")
  expect(buttons).toHaveLength(4)
  for (const button of buttons) {
    expect(button).toHaveClass("coach-icon-button")
    expect(button).not.toHaveAttribute("title")
    fireEvent.mouseEnter(button.parentElement)
    expect(screen.getByRole("tooltip")).toHaveTextContent(button.getAttribute("aria-label"))
    fireEvent.mouseLeave(button.parentElement)
    expect(button.textContent).toBe("")
    expect(button.querySelector("svg")).toHaveAttribute("aria-hidden", "true")
  }
  expect(within(group).getByRole("button", { name: "Save explanation & marks" })).toBeDisabled()
})

it("opens_saved_or_new_sessions_from_progress_without_inference", async () => {
  mount()
  await ready()
  fireEvent.click(screen.getByRole("tab", { name: "Progress & memory" }))
  fireEvent.click(screen.getByRole("button", { name: "Learning session idle" }))
  await screen.findByRole("heading", { name: "Learning session" })
  expect(screen.getByRole("tab", { name: "Coach & board" })).toHaveAttribute("aria-selected", "true")
  fireEvent.click(screen.getByRole("tab", { name: "Progress & memory" }))
  fireEvent.click(screen.getByRole("button", { name: "New session" }))
  expect(screen.getByRole("tab", { name: "Coach & board" })).toHaveAttribute("aria-selected", "true")
  expect(screen.queryByRole("heading", { name: "Learning session" })).not.toBeInTheDocument()
  expect(api.sendTutorMessage).not.toHaveBeenCalled()
  expect(api.createTutorSession).not.toHaveBeenCalled()
})

it.each(["route", "session", "exercise"])("uses_the_%s_game_context_to_keep_conversation_references_concise", async (context) => {
  api.getTutorSession.mockResolvedValue(session({ game_code: context === "session" ? "ABC234" : null,
    messages: [{ role: "assistant", text: "Compare ABC234:53 and BCD234:4." }] }))
  if (context === "exercise") api.getTutorWorkspace.mockResolvedValue(workspace({ learning: { notes: {}, goals: {}, practice: [exercise()] } }))
  mount(context === "route" ? "/game/ABC234/review/tutor?session=s1" : "/tutor?session=s1")
  const conversation = await screen.findByRole("region", { name: "Conversation with your tutor" })
  expect(await within(conversation).findByRole("link", { name: "attempt 53" })).toHaveTextContent("attempt 53")
  expect(within(conversation).getByRole("link", { name: "BCD234 · attempt 4" })).toHaveTextContent("attempt 4")
  expect(within(conversation).getByRole("button", { name: "Copy game code BCD234" })).toHaveClass("copy-code")
  expect(api.sendTutorMessage).not.toHaveBeenCalled()
})

it("replays_ordered_turn_attempts_with_green_success_and_red_capture_squares_from_only_the_player_view", async () => {
  const before = "8/8/8/3P4/8/8/8/4K3 w - - 0 1"
  const after = "8/8/2P5/8/8/8/8/4K3 w - - 0 1"
  const captured = "8/8/8/8/8/8/8/4K3 w - - 0 1"
  api.getTutorHistory.mockResolvedValue({ next_start: null, events: [
    { ply: 1, turn: 1, color: "white", attempt: "d5d8", before_fen: before, after_fen: before, answer: { move_done: false }, messages: ["Illegal move"] },
    { ply: 2, turn: 1, color: "white", attempt: "d5d7", before_fen: before, after_fen: before, answer: { move_done: false }, messages: ["Illegal move"] },
    { ply: 3, turn: 1, color: "white", attempt: "d5c6", before_fen: before, after_fen: after, answer: { move_done: true, capture_square: "c5", en_passant_announced: true }, messages: ["Capture at C5"] },
    { ply: 4, turn: 1, color: "black", attempt: null, before_fen: after, after_fen: captured, answer: { move_done: true, capture_square: "c6" }, messages: ["Capture at C6"] },
  ] })
  await boardReady(exercise({ ply: 5 }))
  const details = document.querySelector(".coach-referee-history")
  details.open = true
  fireEvent(details, new Event("toggle"))
  fireEvent.click(await screen.findByRole("button", { name: /Attempt 1 · d5d8/ }))
  const board = screen.getByRole("region", { name: "Teaching board" })
  expect(within(board).getByText(/Viewing attempts 1–3/)).toBeInTheDocument()
  expect(board.querySelectorAll('line[marker-end="url(#board-overlay-arrow-illegal)"]')).toHaveLength(2)
  expect(board.querySelectorAll('line[marker-end="url(#board-overlay-arrow-success)"]')).toHaveLength(1)
  expect([...board.querySelectorAll(".board-overlay__badge-label")].map((label) => label.textContent)).toEqual(["1", "2"])
  expect(within(board).getByRole("button", { name: "Square c5" })).toHaveClass("square--capture")
  expect(within(board).getByRole("button", { name: "Square c6" })).not.toHaveClass("square--capture")
  const controls = within(board).getByRole("group", { name: "History replay controls" })
  fireEvent.click(within(controls).getByRole("button", { name: "Next" }))
  expect(board.querySelector(".board-overlay__arrow")).toBeNull()
  expect(within(board).getByRole("button", { name: "Square c6" })).toHaveClass("square--capture")
  fireEvent.click(within(controls).getByRole("button", { name: "First" }))
  expect(board.querySelector(".square--capture, .board-overlay__arrow")).toBeNull()
  fireEvent.click(within(controls).getByRole("button", { name: "Return to practice" }))
  expect(board.querySelector(".square--capture, .board-overlay__arrow")).toBeNull()
  expect(api.sendTutorMessage).not.toHaveBeenCalled()
  expect(api.actTutorExercise).not.toHaveBeenCalled()
})
