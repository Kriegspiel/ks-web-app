import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter, Route, Routes, useLocation } from "react-router"
import TournamentPage from "../pages/TournamentPage"
import { ShortCode, TournamentIndex, TournamentCreation, TournamentSchedule, TournamentStats } from "../pages/TournamentLists"
import TournamentForm from "../pages/TournamentForm"
import { tournamentRequest } from "../services/tournaments"
import * as times from "../utils/dateTime"

const auth = vi.hoisted(() => ({ user: { username: "alice", role: "user" } }))
const getBots = vi.hoisted(() => vi.fn())
vi.mock("../hooks/useAuth", () => ({ useAuth: () => auth }))
vi.mock("../services/api", () => ({ getBots }))

const row = {
  code: "ABCDEF", id: "event", phase: "live", name: "Friday night", minutes: 5, duration: 60,
  organizer: "alice", private: false, rule_variant: "berkeley", participants: "humans", official: false,
  start: "2027-01-10T00:30:00.000Z", end: "2027-01-10T01:30:00.000Z", now: "2027-01-10T00:30:12.000Z",
  me: null, entrants: 0, pairs: [], standings: [], pending: [], roster: [], owner: false,
}
const bot = { bot_id: "b", username: "randobot", supported_rule_variants: ["berkeley", "berkeley_any"], available_for_viewer: true }
const one = { id: "a", status: "queued", username: "alice", rank: 1, bot: false, points: 2, medal: "gold", misses: 0 }
const two = { ...one, id: "b", username: "robot", bot: true, rank: 2, medal: null }
const pair = { white: "a", black: "b", id: "pair", game_id: "board", game_code: "BRD123", mine: true, outcome: null }
const ok = data => Promise.resolve({ ok: true, json: async () => data })
const fail = (detail, status = 409) => Promise.resolve({ ok: false, status, json: async () => ({ detail }) })
const clipboard = vi.fn()
let request
let current

beforeEach(() => {
  current = { ...row }
  auth.user = { username: "alice", role: "user" }
  request = vi.fn(() => ok(current))
  vi.stubGlobal("fetch", request)
  getBots.mockResolvedValue({ bots: [bot] })
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: clipboard } })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function Location() {
  const { pathname, state } = useLocation()
  return <p>{pathname} {state?.arena?.game}</p>
}

function page(state = {}) {
  return render(<MemoryRouter initialEntries={[{ pathname: "/tournaments/ABCDEF", hash: "#invite=secret", state }]}>
    <Routes><Route path="/tournaments/:code" element={<TournamentPage />} />
      <Route path="*" element={<Location />} /></Routes>
  </MemoryRouter>)
}

function click(label) {
  fireEvent.click(screen.getByRole("button", { name: label }))
}

function change(label, value) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

it("creates now and routes to the permanent page", async () => {
  auth.user.role = "admin"
  render(<MemoryRouter><Routes><Route path="/" element={<TournamentForm bots={[bot]} />} />
    <Route path="*" element={<Location />} /></Routes></MemoryRouter>)
  change("Tournament ruleset", "berkeley")
  change("Time control", "15")
  change("Duration", "120")
  change("Participants", "mixed")
  change("Visibility", "private")
  fireEvent.click(screen.getByLabelText("randobot"))
  click("Create Arena")
  expect(await screen.findByText("/tournaments/ABCDEF")).toBeInTheDocument()
  expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({
    minutes: 15, duration: 120, bot_ids: ["b"], start: null, private: true, official: false,
  })
})

it("requires an explicit DST occurrence, rejects gaps, and previews the elapsed end", async () => {
  vi.spyOn(times, "viewerZone").mockReturnValue("America/New_York")
  request.mockImplementationOnce(() => fail("Select a compatible bot"))
  render(<MemoryRouter><TournamentForm bots={[]} /></MemoryRouter>)
  change("Participants", "mixed")
  expect(screen.getByText(/No compatible/)).toBeInTheDocument()
  change("Start", "scheduled")
  change(/Local start/, "2024-03-10T02:30")
  expect(screen.getByText(/does not exist/)).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Create Arena" })).toBeDisabled()
  change(/Local start/, "2024-11-03T01:30")
  expect(screen.getAllByRole("radio")).toHaveLength(2)
  fireEvent.click(screen.getAllByRole("radio")[0])
  expect(screen.getByText("Ends")).toHaveTextContent("Ends 2024-11-03 06:30:00 UTC")
  change(/Local start/, "2024-11-04T01:30")
  click("Create Arena")
  expect(await screen.findByRole("alert")).toHaveTextContent("Select a compatible bot")
  expect(JSON.parse(request.mock.calls[0][1].body).start).toBe("2024-11-04T06:30:00.000Z")
})

it("edits an upcoming private Arena without exposing or regenerating the capability", async () => {
  vi.spyOn(times,"viewerZone").mockReturnValue("")
  current = { ...row, private: true, owner: true, invitation: "secret", phase: "upcoming",
    participants: "mixed", roster: [{ id: "b", username: "randobot" }, { id: "c", username: "offline" }] }
  page()
  expect(screen.getByText("Loading tournament…")).toBeInTheDocument()
  await screen.findByText("Friday night")
  expect(request.mock.calls[0][0]).toBe("/api/tournaments/ABCDEF")
  expect(request.mock.calls[0][1].headers["X-Tournament-Invitation"]).toBe("secret")
  click("Copy invitation")
  await screen.findByText("Copied")
  expect(clipboard).toHaveBeenCalledWith(expect.stringContaining("/tournaments/ABCDEF#invite=secret"))
  click("Edit Arena")
  expect(await screen.findByLabelText("Local start (UTC)")).toHaveValue("2027-01-10T00:30")
  expect(screen.getByLabelText(/offline/)).toBeChecked()
  expect(screen.getByLabelText("randobot")).toBeChecked()
  current = { ...current, name: "Updated" }
  click("Save changes")
  await screen.findByText("Updated")
  expect(request.mock.calls.at(-1)[1].method).toBe("PATCH")
  request.mockImplementationOnce(() => ok({ canceled: true }))
  click("Cancel Arena")
  await screen.findByText("/lobby")
})

it("keeps guests read only, including a private spectator", async () => {
  auth.user = null
  current = { ...row, private:true }
  page()
  await screen.findByText(/Sign in with/)
  expect(screen.queryByText("Copy invitation")).toBeNull()
  cleanup()
  auth.user = { role: "guest" }
  page()
  await screen.findByText(/Sign in with/)
  cleanup()
  current = { ...row, participants: "bots" }
  page()
  await screen.findByText("Friday night")
  expect(screen.queryByText("Join Arena")).toBeNull()
})

it("joins, counts down, plays immediately, pauses, resumes and leaves", async () => {
  page()
  await screen.findByText("Join Arena")
  request.mockImplementationOnce(() => fail("Try again"))
  click("Join Arena")
  expect(await screen.findByRole("alert")).toHaveTextContent("Try again")
  current = { ...row, me: { ...one, status: "countdown", ready_at: "2027-01-10T00:30:21Z" },
    pairs: [{ ...pair, outcome: "white" }], standings: [one, two] }
  click("Join Arena")
  await screen.findByText("Rejoining in 9s")
  expect(screen.getByText(/Last pairing/)).toHaveTextContent("1–0")
  current = { ...current, me: one }
  click("Play next")
  await screen.findByText(/Waiting for an opponent/)
  current = { ...current, me: { ...one, status: "paused" } }
  click("Pause")
  await screen.findByText("Resume")
  current = { ...current, me: one }
  click("Resume")
  await screen.findByText(/Waiting for an opponent/)
  current = { ...current, me: { ...one, status: "left" } }
  click("Leave Arena")
  await screen.findByText("Join Arena")
  cleanup()
  current = { ...current, me: { ...one, status: "removed" } }
  page()
  await screen.findByText(/Three opening deadlines/)
})

it("opens the assigned board using immutable identity and waits for settlement on return", async () => {
  current = { ...row, me: { ...one, status: "playing" }, pairs: [pair] }
  page()
  await screen.findByText("/game/BRD123 board")
  cleanup()
  vi.useFakeTimers()
  page({ returned: "board" })
  await act(() => vi.advanceTimersByTimeAsync(1))
  current = { ...row, me: one, pending: [one] }
  await act(() => vi.advanceTimersByTimeAsync(510))
  expect(screen.getByText(/Awaiting a completed game/)).toBeInTheDocument()
  await act(() => vi.advanceTimersByTimeAsync(5200))
  expect(request.mock.calls.some(([url]) => url.endsWith("/entry"))).toBe(true)
  current = { ...row, phase: "finishing", pairs: [{ ...pair, mine:false, watch:"public" },
    { ...pair, id: "other", mine: false, watch: "approval" }, { ...pair, id: "hidden", game_code:null, outcome:"canceled" }],
    standings: [one, two] }
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(screen.getByText(/Standings are provisional/)).toBeInTheDocument()
  expect(screen.getByText("Request access")).toBeInTheDocument()
  expect(screen.getByText("Watch")).toHaveAttribute("href","/game/BRD123/watch")
  current = { ...current, phase: "completed" }
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(screen.getByText("Final standings")).toBeInTheDocument()
  expect(screen.getByText("1 gold")).toBeInTheDocument()
})

it("handles missing or recycled codes and transient failures without reusing stale access", async () => {
  request.mockImplementationOnce(() => fail("Unknown",404))
  page()
  expect(await screen.findByRole("alert")).toHaveTextContent("Unknown")
  cleanup()
  vi.useFakeTimers()
  request.mockImplementationOnce(() => fail("Offline",503))
  page()
  await act(() => vi.advanceTimersByTimeAsync(1))
  expect(screen.getByRole("alert")).toHaveTextContent("Offline")
  await act(() => vi.advanceTimersByTimeAsync(1100))
  current = { ...row, id:"replacement" }
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(screen.getByText(/code was reused/)).toBeInTheDocument()
})

it("cancels callbacks after leaving and ignores old polls after an action", async () => {
  vi.useFakeTimers()
  let success, failure
  request.mockImplementationOnce(() => new Promise((_resolve,reject) => { failure=reject }))
  const view=page()
  view.unmount()
  await act(async () => failure(new Error()))
  request.mockImplementationOnce(() => new Promise(resolve => { success=resolve }))
  const pending=page()
  pending.unmount()
  await act(async () => success(await ok(row)))
  page()
  await act(() => vi.advanceTimersByTimeAsync(10))
  request.mockImplementationOnce(() => new Promise(resolve => { success=resolve }))
  await act(() => vi.advanceTimersByTimeAsync(1000))
  current = { ...row, me: one }
  await act(async () => click("Join Arena"))
  await act(async () => success(await ok(row)))
  expect(screen.getByText(/Waiting for an opponent/)).toBeInTheDocument()
})

it("lists live, upcoming and personal events and shows profile totals",async () => {
  const events = [row, { ...row, id:"event2", phase:"upcoming", name:"Second" }]
  render(<MemoryRouter><TournamentSchedule feed={{ data:{ events }, failed:true }} /></MemoryRouter>)
  expect(screen.getByText("Second")).toBeInTheDocument()
  expect(screen.getByText("Ends")).toHaveTextContent("Ends 2027-01-10 01:30:00 UTC")
  expect(screen.getByText(/Unable to refresh/)).toBeInTheDocument()
  cleanup()
  render(<MemoryRouter><TournamentCreation user={{role:"guest"}} bots={[]} /><TournamentSchedule feed={{}} /></MemoryRouter>)
  expect(screen.getByText(/registered account/)).toBeInTheDocument()
  cleanup()
  request.mockImplementationOnce(() => ok({events,more:true})).mockImplementationOnce(() => ok({events:[],more:false}))
    .mockImplementationOnce(() => fail("Unavailable"))
  render(<MemoryRouter><TournamentIndex scope="mine" /></MemoryRouter>)
  await screen.findByText("Friday night")
  click("Next")
  await screen.findByText("No tournaments yet.")
  click("Previous")
  await screen.findByText("Unable to load tournaments.")
  cleanup()
  request.mockImplementationOnce(() => ok({events,more:false}))
  render(<MemoryRouter><TournamentIndex scope="history" /></MemoryRouter>)
  await screen.findByText("Tournament history")
  cleanup()
  request.mockImplementationOnce(() => ok({participations:4,victories:2,podiums:3}))
  render(<TournamentStats username="alice" />)
  await screen.findByText("Arenas played 4 · Victories 2 · Podium finishes 3")
})

it.each(["game","tournament","unknown"])("resolves a %s short link", async kind => {
  request.mockImplementationOnce(() => kind === "unknown" ? fail([]) : ok({ kind,code:"ABCDEF", path:kind==="game"?"/join/ABCDEF":"/tournaments/ABCDEF" }))
  render(<MemoryRouter initialEntries={["/ABCDEF"]}><Routes>
    <Route path="/:code" element={<ShortCode />} /><Route path="*" element={<Location />} />
  </Routes></MemoryRouter>)
  if (kind==="unknown") expect(await screen.findByText(/Unknown or expired/)).toBeInTheDocument()
  else await screen.findByText(kind==="game" ? "/join/ABCDEF" : "/tournaments/ABCDEF")
})

it("reports validation errors", async () => {
  request.mockImplementationOnce(() => fail([]))
  await expect(tournamentRequest("tournaments")).rejects.toThrow("Check the tournament settings")
})

it("opens a public code without an invitation",async () => {
  render(<MemoryRouter initialEntries={["/tournaments/ABCDEF"]}>
    <Routes><Route path="/tournaments/:code" element={<TournamentPage />} /></Routes>
  </MemoryRouter>)
  await screen.findByText("Friday night")
  expect(request.mock.calls[0][1].headers["X-Tournament-Invitation"]).toBe("")
})

it("keeps polling after an edit races an older schedule response", async () => {
  vi.useFakeTimers()
  current = { ...row, phase: "upcoming", owner: true }
  page()
  await act(() => vi.advanceTimersByTimeAsync(20))
  let resolve
  request.mockImplementationOnce(() => new Promise(done => { resolve = done }))
  await act(() => vi.advanceTimersByTimeAsync(1000))
  await act(async () => click("Edit Arena"))
  current = { ...current, name: "New schedule" }
  await act(async () => click("Save changes"))
  await act(async () => resolve(await ok(row)))
  expect(screen.getByText("New schedule")).toBeInTheDocument()
  current = { ...current, phase: "live" }
  await act(() => vi.advanceTimersByTimeAsync(1100))
  expect(screen.getByText("Join Arena")).toBeInTheDocument()
})

it.each([
  ["2027-01-06T14:46:35Z", "3 days 09:43:25"],
  ["2027-01-09T00:30:00Z", "1 day 00:00:00"],
  ["2027-01-09T00:30:01Z", "23:59:59"],
  ["2027-01-10T00:29:59.900Z", "00:00:01"],
  ["2027-01-10T00:30:01Z", "00:00:00"],
  ["invalid", "--:--:--"],
])("formats the upcoming Arena countdown at server time %s", async (now, expected) => {
  current = { ...row, phase: "upcoming", now }
  page()
  expect(await screen.findByText(expected)).toBeInTheDocument()
})

it("counts down to matchmaking close and explains the Arena in plain language", async () => {
  page()
  expect(await screen.findByText("00:59:48")).toBeInTheDocument()
  expect(screen.getByText("Berkeley · 5+10 · 60 min")).toBeVisible()
  const rules = screen.getByRole("heading", { name: "Arena rules" }).closest("section")
  expect(rules.querySelector("ul")).toHaveTextContent(/Join or leave.*at least one game.*final standings/)
  expect(rules).toHaveTextContent("1 point for a win and ½ point for a draw")
  expect(rules).toHaveTextContent(/60 seconds.*first move/)
  expect(rules).toHaveTextContent(/switch colors.*one-minute wait/)
  expect(rules).not.toHaveTextContent(/gold|silver|bronze|W–D–L|F shows/i)
})

it("links only the host name to the player profile without carrying over the invitation", async () => {
  current = { ...row, phase: "upcoming", private: true, organizer: "fil" }
  page()
  const host = await screen.findByRole("link", { name: "fil" })
  expect(host).toHaveAttribute("href", "/user/fil")
  expect(host.parentElement).toHaveTextContent("Hosted by fil · Private · Humans only")
  fireEvent.click(host)
  expect(await screen.findByText("/user/fil")).toBeInTheDocument()
})

it("copies only the code on a private Arena page and keeps invitation sharing separate", async () => {
  current = { ...row, owner: true, private: true, invitation: "secret" }
  page()
  const button = await screen.findByRole("button", { name: "Copy tournament code ABCDEF" })
  fireEvent.click(button.querySelector("code"))
  expect(await screen.findByRole("status")).toHaveTextContent("Copied")
  expect(clipboard).toHaveBeenLastCalledWith("ABCDEF")
  expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true)
  click("Copy invitation")
  expect(clipboard).toHaveBeenLastCalledWith(expect.stringContaining("#invite=secret"))
})

it("leaves the event name as a link and the code as a separate copy button in listings", async () => {
  render(<MemoryRouter><TournamentSchedule feed={{ data: { events: [row] } }} /></MemoryRouter>)
  const link = screen.getByRole("link", { name: "Friday night" })
  const copy = screen.getByRole("button", { name: "Copy tournament code ABCDEF" })
  expect(link.nextElementSibling).toBe(copy)
  expect(link).toHaveAttribute("href", "/tournaments/ABCDEF")
  fireEvent.click(copy.querySelector("svg"))
  expect(await screen.findByRole("status")).toHaveTextContent("Copied")
  expect(clipboard).toHaveBeenLastCalledWith("ABCDEF")
})
