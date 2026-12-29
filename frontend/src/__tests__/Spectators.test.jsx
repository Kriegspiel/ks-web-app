import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router"
import { PublicGames, SpectatorControls } from "../components/Spectators"
import WatchPage from "../pages/WatchPage"
import { buildCampaignVisitPayload } from "../attribution"

const auth = vi.hoisted(() => ({ user: null, bootstrapping: false }))
vi.mock("../hooks/useAuth", () => ({ useAuth: () => auth }))

const fetchMock = vi.fn()
const send = value => ({ ok: true, json: async () => value })
const next = value => fetchMock.mockResolvedValueOnce(send(value))
const tick = async (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const item = { game_code: "ABC234", rule_variant: "wild16", white: "Anna", black: "Bo" }
const settings = { white: "off", black: "public", effective: "off", link: null, guests: 0, registered: [], requests: [] }
const position = {
  ...item, status: "live", turn: "white", move_number: 1, cursor: "0", calls: [],
  boards: { white: "8/8/8/8/8/8/8/4K3", black: "4k3/8/8/8/8/8/8/8", full: "4k3/8/8/8/8/8/8/4K3" },
  clock: { white_remaining: 1500, black_remaining: 1500, active_color: null },
}
function watch() {
  return render(<MemoryRouter initialEntries={["/game/ABC234/watch#token"]}>
    <Routes><Route path="/game/:gameCode/watch" element={<WatchPage />} /></Routes>
  </MemoryRouter>)
}
beforeEach(() => {
  vi.useFakeTimers()
  auth.user = null
  auth.bootstrapping = false
  vi.stubGlobal("fetch", fetchMock.mockReset().mockImplementation(() => new Promise(() => {})))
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
    expect(screen.getByRole("link", { name: "Watch Anna vs Bo" })).toHaveAttribute("href", "/game/ABC234/watch")
    expect(fetchMock).toHaveBeenCalledWith("/api/game/public/live", expect.objectContaining({ method: "GET" }))
    await tick(3000)
    expect(screen.getByText(/Unable to refresh/)).toBeInTheDocument()
    await tick(3000)
    expect(screen.getByText(/No public games/)).toBeInTheDocument()
    await tick(6000)
    expect(fetchMock).toHaveBeenCalledTimes(4)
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

  it("projects the opening clock while waiting for a public call", async () => {
    next(position)
    watch()
    await tick()
    expect(screen.getByText(/White to move/)).toBeInTheDocument()
    expect(screen.getByText("Waiting for the first call.")).toBeInTheDocument()
    await tick(500)
    expect(screen.getAllByText("25:00")).toHaveLength(2)
  })

  it("reuses the review views independently of orientation, handles live updates and removes the board on revocation", async () => {
    next(position)
    next({ status: "unchanged" })
    next({ status: "refresh" })
    next({ ...position, turn: "black", cursor: "1", move_number: 2,
      clock: { ...position.clock, active_color: "black" },
      calls: [{ color: "white", messages: ["Move complete"] }, { color: "black", messages: ["No pawn captures"] }] })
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
    expect(document.querySelectorAll(".square img")).toHaveLength(2)
    expect(screen.getByLabelText("Square e1")).toBeDisabled()
    fireEvent.click(screen.getByRole("tab", { name: "White" }))
    expect(document.querySelectorAll(".square img")).toHaveLength(1)
    fireEvent.click(screen.getByRole("tab", { name: "Black bottom" }))
    expect(document.querySelector(".chess-board")).toHaveAttribute("data-orientation", "black")
    revoke(send({ status: "off" }))
    await tick()
    expect(screen.queryByRole("grid")).toBeNull()
    expect(screen.getByText(/Spectating is off/)).toBeInTheDocument()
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
