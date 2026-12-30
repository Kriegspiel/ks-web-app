import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { GameAwards, AchievementPage, Honeycomb } from "../components/Achievements"
import { rarity, useAchievements, useObservedGame } from "../hooks/useAchievements"

const auth = vi.hoisted(() => ({ user: null }))
vi.mock("../hooks/useAuth", () => ({ useAuth: () => auth }))

const at = "2026-05-04T01:22:33"
const badge = { name: "Old Friends", id: "old-friends", category: "Community", description: "Play ten games.", holders: 1, level: 50 }
const knight = { ...badge, id: "knightfall", name: "Knightfall", category: "Checkmates", holders: 3, level: 1 }
const profile = { items: [badge, knight], population: 200 }
const players = [{ username: "Alice", at }]
const ready = {
  status: "ready", population: 2, live: true, groups: [
    { mine: true, username: "Alice", color: "white", items: [{ ...badge, previous: 49 }] },
    { mine: false, username: "Sam", color: "black", items: [{ ...knight, previous: 0 }] },
  ],
}
const ok = data => ({ ok: true, json: async () => data })
const mount = (path, content = <AchievementPage />) => render(<MemoryRouter initialEntries={[path]}>
  <Routes><Route path="/achievements/:badgeId?" element={content} /></Routes>
</MemoryRouter>)

beforeEach(() => {
  auth.user = null
  vi.stubGlobal("fetch", vi.fn())
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it("leaves room for long level numbers and the native stepper on narrow screens", () => {
  const styles = readFileSync(resolve(import.meta.dirname, "../components/Achievements.css"), "utf8")
  const phone = styles.split("@media (max-width: 570px)")[1]
  const field = phone.match(/\.ach-controls input\s*\{([^}]+)\}/)[1]
  expect(field).toContain("width: calc(6ch + 1.5rem)")
  expect(field).toContain("padding-inline: .25rem")
})

it("uses exact rarity thresholds and handles an empty population", () => {
  expect(rarity(0, 100)).toBe("0%")
  expect(rarity(1, 0)).toBe("0%")
  expect(rarity(1, 10001)).toBe("<0.01%")
  expect(rarity(1, 10000)).toBe("0.01%")
  expect(rarity(1, 3)).toBe("33.33%")
})

it("keeps the rarest first and shows categories only when selected, including keyboard dismissal", () => {
  mount("/achievements", <Honeycomb className="profile-card" result={profile} username="fil" />)
  const [a, b] = screen.getAllByRole("button")
  expect(a).toHaveAccessibleName("Old Friends, level 50, 0.50%")
  expect(screen.queryByText("Community")).toBeNull()
  expect(screen.getByRole("link", { name: "View level ladder" })).toHaveAttribute("href", "/achievements/old-friends?username=fil")
  fireEvent.click(b)
  expect(screen.getByText("Checkmates")).toBeVisible()
  fireEvent.keyDown(b, {key: "a"})
  fireEvent.keyDown(b, {key: "Escape"})
  expect(b).toHaveFocus()
  fireEvent.click(a)
  fireEvent.click(a)
  expect(screen.queryByText("Community")).toBeNull()
  fireEvent.click(b)
  fireEvent.click(screen.getByLabelText("Close achievement"))
  expect(b).toHaveFocus()
  expect(screen.queryByText(/of 200 players/)).toBeNull()
})

it("lays out every badge and preserves the chosen profile detail after navigation", () => {
  const items = Array.from({length: 101}, (_, i) => ({ ...badge, id: "future-" + i, name: "New " + i }))
  mount("/achievements?badge=future-88", <Honeycomb result={{ items, population: 100 }} username="guest" />)
  expect(screen.getByRole("heading", {name: "New 88"})).toBeVisible()
  expect(screen.getAllByText("Lv. 50")).toHaveLength(102)
  fireEvent.click(screen.getByLabelText("Close achievement"))
  expect(screen.getByRole("heading", {name: "New 0"})).toBeVisible()
  cleanup()
  mount("/achievements", <Honeycomb result={{items:[]}} username="guest" />)
  expect(screen.getByText("0 earned")).toBeVisible()
})

it("distinguishes an observed game from a loaded archive and a different game", () => {
  const { result, rerender } = renderHook(([game, status]) => useObservedGame(game, status), {initialProps:["A", "completed"]})
  expect(result.current).toBe(false)
  rerender(["B","active"])
  rerender(["B","completed"])
  expect(result.current).toBe(true)
  rerender(["C","completed"])
  expect(result.current).toBe(false)
})

it("polls pending results, celebrates once and keeps the opponent treatment off the labels", async () => {
  fetch.mockResolvedValueOnce(ok({status:"pending"})).mockResolvedValue(ok(ready))
  mount("/achievements", <GameAwards game="SIX" observed />)
  expect(screen.queryByRole("region")).toBeNull()
  expect(await screen.findByText("Your achievements")).toBeVisible()
  expect(screen.getByText("Knightfall").closest(".ach-opponent")).toBeTruthy()
  expect(screen.getByText("↑ Level 50").closest("a")).toHaveAttribute("href","/achievements/old-friends?level=50")
  expect(screen.getByText("✦ New")).toBeVisible()
  await waitFor(() => expect(document.querySelector(".ach-arrive")).toBeTruthy())
  cleanup()
  mount("/achievements", <GameAwards game="SIX" observed />)
  expect(await screen.findByText("Your achievements")).toBeVisible()
  expect(document.querySelector(".ach-arrive")).toBeNull()
})

it("keeps reviews quiet, names both seats for nonparticipants and hides empty games", async () => {
  fetch.mockResolvedValueOnce(ok({...ready, groups:ready.groups.map(g => ({...g,mine:false}))}))
    .mockResolvedValueOnce(ok({...ready,live:false,groups:[ready.groups[1]]}))
    .mockResolvedValueOnce(ok({...ready,groups:[]}))
  mount("/achievements", <GameAwards game="OLD" review />)
  expect(await screen.findByText("Alice’s achievements · white")).toBeVisible()
  expect(document.querySelector(".ach-opponent,.ach-arrive")).toBeNull()
  cleanup()
  mount("/achievements", <GameAwards game="OLD" observed />)
  expect(await screen.findByText("Sam’s achievements")).toBeVisible()
  expect(document.querySelector(".ach-opponent")).toBeTruthy()
  expect(document.querySelector(".ach-arrive")).toBeNull()
  cleanup()
  await act(async () => { mount("/achievements", <GameAwards game="ZERO" />) })
  expect(screen.queryByRole("region")).toBeNull()
})

it("bounds retries, exposes recovery and cancels on navigation", async () => {
  vi.useFakeTimers()
  fetch.mockResolvedValue({ok:false})
  mount("/achievements", <GameAwards game="LATE" />)
  await act(async () => { await vi.runAllTimersAsync() })
  expect(fetch).toHaveBeenCalledTimes(9)
  fetch.mockResolvedValue(ok(ready))
  await act(async () => { fireEvent.click(screen.getByText("Retry achievements")) })
  expect(screen.getByText("Your achievements")).toBeVisible()
  cleanup()
  let done
  fetch.mockImplementation(() => new Promise(resolve => { done=resolve }))
  const hook=renderHook(() => useAchievements("/test"))
  hook.unmount()
  await act(async () => done(ok(ready)))
  const aborted=renderHook(() => useAchievements("/test"))
  aborted.unmount()
  await act(async () => done({ok:false}))
})

it("offers the full catalogue and retries errors", async () => {
  fetch.mockRejectedValueOnce(Error()).mockResolvedValue(ok([badge,knight]))
  mount("/achievements")
  expect(screen.getByRole("status")).toHaveTextContent("Loading")
  fireEvent.click(await screen.findByText("Retry achievements"))
  expect(await screen.findByText("Community")).toBeVisible()
  expect(screen.getByText("Knightfall").closest("a")).toHaveAttribute("href","/achievements/knightfall")
})

function respond(url) {
  const {pathname,searchParams:q} = new URL(url, "https://local.invalid")
  if (pathname.endsWith("/players")) {
    const first=q.get("page")==="1"
    return ok({items:first ? players:[], more:first})
  }
  const current = q.get("username") ? 2 : 0
  const selected = Number(q.get("level")) || current || 1
  const start = selected <= 8 ? 1 : 9
  const items = Array.from({length:start===1?8:2}, (_,i) => ({
    level: start+i, at: start+i<=current?at:null, holders:12-start-i,
  }))
  return ok({ ...badge, current, selected, highest:10, items, population:123, generation:"g" })
}

it("pages and jumps beyond the profile level, expands another level, and loads each stable page of earners", async () => {
  fetch.mockImplementation(respond)
  mount("/achievements/old-friends?username=Alice")
  expect(await screen.findByText("Alice · Level 2")).toBeVisible()
  expect(screen.getByText("← Alice")).toHaveAttribute("href", "/user/Alice?badge=old-friends#achievements")
  expect(screen.getAllByText("4 May 2026")).toHaveLength(2)
  fireEvent.click(screen.getByLabelText("Next levels"))
  expect(await screen.findByText("Levels 9–10 of 10.", {exact:false})).toBeVisible()
  fireEvent.click(screen.getByLabelText("Previous levels"))
  const jump = await screen.findByLabelText("Jump to level")
  fireEvent.change(jump, {target:{value:"4"}})
  fireEvent.click(screen.getByText("Go"))
  await screen.findByText("8 of 123 players")
  fireEvent.click(screen.getByRole("button",{name:/Level 3/}))
  expect(await screen.findByText("Alice")).toBeVisible()
  expect(fetch.mock.calls.at(-1)[0]).toContain("/levels/3/players?generation=g&page=1")
  fireEvent.click(screen.getByText("Next players"))
  expect(await screen.findByText(/No players/)).toBeVisible()
  fireEvent.click(screen.getByText("Previous players"))
  await screen.findByText("Alice")
  fireEvent.click(screen.getByRole("button",{name:/Level 3/}))
  expect(screen.queryByText("Alice")).toBeNull()
})

it("supports public, unearned and signed-in viewers", async () => {
  fetch.mockImplementation(respond)
  mount("/achievements/old-friends")
  expect(await screen.findByText("You · Unearned")).toBeVisible()
  cleanup()
  auth.user = {username:"Bob"}
  mount("/achievements/old-friends?level=8")
  expect(await screen.findByText("You · Level 2")).toBeVisible()
  expect(screen.getByText("4 of 123 players")).toBeVisible()
})
