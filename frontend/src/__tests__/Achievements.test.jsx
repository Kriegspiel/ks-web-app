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

const scrollIntoView = vi.fn()
const observe = vi.fn()
const unobserve = vi.fn()
const disconnect = vi.fn()
let intersect

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback) {
      intersect = callback
      Object.assign(this, { observe, unobserve, disconnect })
    }
  })
  Element.prototype.scrollIntoView = scrollIntoView
  auth.user = null
  vi.stubGlobal("fetch", vi.fn())
})
afterEach(() => {
  cleanup()
  delete Element.prototype.scrollIntoView
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const styles = readFileSync(resolve(import.meta.dirname, "../components/Achievements.css"), "utf8")

it("shows profile rarity without a divider below the achievement description", () => {
  const rules = styles.match(/\.ach-detail b\s*\{[^}]+\}/g)
  expect(rules).not.toBeNull()
  for (const rule of rules) expect(rule).not.toMatch(/\bborder(?:-top)?\s*:/)
})

it("leaves room for long level numbers and the native stepper on narrow screens", () => {
  expect(styles).toContain("html:has(.ach-controls) { scroll-behavior: auto; }")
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

function respond(url, highest = 38) {
  const {pathname,searchParams:q} = new URL(url, "https://local.invalid")
  if (pathname.endsWith("/players")) {
    const first=q.get("page")==="1"
    return ok({items:first ? players:[], more:first})
  }
  const current = q.get("username") ? 2 : 0
  const selected = Math.min(Number(q.get("level")) || current || 1, highest)
  const start = 1 + Math.floor((selected - 1) / 8) * 8
  const items = Array.from({length:Math.min(8,highest-start+1)}, (_,i) => ({
    level: start+i, at: start+i<=current?at:null, holders:Math.max(1,12-start-i),
  }))
  return ok({ ...badge, current, selected, highest, items, population:123, generation:"g" })
}

it("fills the selected row through the earned time and stops before the player list", async () => {
  fetch.mockImplementation(url => respond(url))
  render(<style>{styles}</style>)
  mount("/achievements/old-friends?username=Alice&level=1")
  const button = (await screen.findByText("Level 1", { selector: "button span" })).closest("button")
  fireEvent.click(button)
  await screen.findByText("Alice")

  const step = button.closest(".ach-step")
  const row = button.closest(".ach-level-row")
  const stamp = step.querySelector(".ach-earned-time")
  expect(row).toContainElement(stamp)
  expect(row).not.toContainElement(step.querySelector(".ach-players"))
  const fill = getComputedStyle(row).backgroundColor
  expect(fill).not.toBe(getComputedStyle(step.nextElementSibling.querySelector(".ach-level-row")).backgroundColor)
  expect(getComputedStyle(button).borderRadius).toBe("0")
  expect(getComputedStyle(stamp).paddingTop).toBe("0.5rem")
  expect(getComputedStyle(stamp).paddingBottom).toBe("0.75rem")
  expect(getComputedStyle(stamp).backgroundColor).toBe(getComputedStyle(button).backgroundColor)
})

it("shows the UTC date beside each player and keeps the full time on the level", async () => {
  fetch.mockImplementation(url => respond(url))
  mount("/achievements/old-friends?username=Alice&level=1")
  fireEvent.click(await screen.findByText("Level 1", { selector: "button span" }))
  const player = await screen.findByRole("link", { name: "Alice" })
  const date = player.closest(".ach-earner").querySelector("time")
  expect(date).toHaveTextContent(/^2026-05-04$/)
  expect(date).toHaveAttribute("datetime", "2026-05-04")
  fireEvent.pointerEnter(date)
  expect(screen.getByRole("tooltip")).toHaveTextContent(/^UTC$/)
  fireEvent.pointerLeave(date)
  expect(screen.queryByRole("tooltip")).toBeNull()
  expect(document.querySelector('[data-current="true"] .ach-earned-time time')).toHaveTextContent("2026-05-04 01:22:33 UTC")
})

it("shows the entire ladder in order, keeps dates and rarity, and pages only the earners", async () => {
  fetch.mockImplementation(url => respond(url))
  mount("/achievements/old-friends?username=Alice")
  expect(await screen.findByText("Alice · Level 2")).toBeVisible()
  expect(screen.getByText("← Alice")).toHaveAttribute("href", "/user/Alice?badge=old-friends#achievements")
  expect(screen.getAllByText("2026-05-04 01:22:33 UTC", { selector: "time" })).toHaveLength(2)
  expect(screen.queryByLabelText(/Next levels|Previous levels/)).toBeNull()
  await screen.findByText("Level 38")
  const labels = [...document.querySelectorAll(".ach-step [data-earned]")].map(node => node.textContent)
  expect(labels).toEqual(Array.from({length:38}, (_,i) => "Level " + (i+1)))
  expect(fetch).toHaveBeenCalledTimes(5)
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([0,9,17,25,33].map(
    level => "/api/achievements/old-friends/levels?username=Alice&level=" + level
  ))
  expect(screen.getByText("Level 38").closest("button")).toHaveTextContent("0.81%")
  const jump = screen.getByLabelText("Jump to level")
  fireEvent.change(jump, {target:{value:"17"}})
  fireEvent.click(screen.getByText("Go"))
  await waitFor(() => expect(scrollIntoView).toHaveBeenCalledOnce())
  expect(scrollIntoView).toHaveBeenCalledWith({ block:"center", behavior:"instant" })
  expect(scrollIntoView.mock.instances[0]).toHaveTextContent("Level 17")
  expect(screen.getByText("1 of 123 players")).toBeVisible()
  expect(document.querySelectorAll(".ach-step")).toHaveLength(38)
  fireEvent.click(screen.getByText("Level 3",{selector:"button span"}).closest("button"))
  expect(await screen.findByText("Alice")).toBeVisible()
  expect(fetch.mock.calls.at(-1)[0]).toContain("/levels/3/players?generation=g&page=1")
  fireEvent.click(screen.getByText("Next players"))
  expect(await screen.findByText(/No players/)).toBeVisible()
  fireEvent.click(screen.getByText("Previous players"))
  await screen.findByText("Alice")
  fireEvent.click(screen.getByText("Level 3",{selector:"button span"}).closest("button"))
  expect(screen.queryByText("Alice")).toBeNull()
  expect(document.querySelectorAll(".ach-step")).toHaveLength(38)
})

it("keeps both ends of long ladders available and loads other ranges on approach or jump", async () => {
  fetch.mockImplementation(url => respond(url, 1031))
  mount("/achievements/old-friends?level=127")
  await waitFor(() => expect(document.querySelector("[data-page]:last-child")).toHaveTextContent("Level 1,031"))
  expect(document.querySelector("[data-page]")).toHaveTextContent("Level 1")
  expect(document.querySelector('[data-current=true]')).toHaveTextContent("Level 127")
  expect(fetch).toHaveBeenCalledTimes(3)
  const jump = screen.getByLabelText("Jump to level")
  fireEvent.change(jump, {target:{value:"129"}})
  fireEvent.click(screen.getByText("Go"))
  await waitFor(() => expect(scrollIntoView).toHaveBeenCalledOnce())
  const section = scrollIntoView.mock.instances[0]
  expect(section).toHaveAttribute("data-page","16")
  expect(observe).toHaveBeenCalledWith(section)
  act(() => intersect([{target:section, isIntersecting:false}]))
  expect(fetch).toHaveBeenCalledTimes(3)
  act(() => intersect([{target:section, isIntersecting:true}]))
  await waitFor(() => expect(section).toHaveTextContent("Level 129"))
  expect(unobserve).toHaveBeenCalledWith(section)
  expect(fetch).toHaveBeenCalledTimes(4)
  expect(document.querySelector('[data-current=true]')).toHaveTextContent("Level 129")
  expect(screen.getByText("Level 1,031")).toBeVisible()
  cleanup()
  expect(disconnect).toHaveBeenCalled()
})

it("recovers an incomplete or stale ladder and cancels pending loads on navigation", async () => {
  let resolveLast
  fetch.mockImplementationOnce(url => respond(url))
    .mockResolvedValueOnce({ok:false})
    .mockResolvedValueOnce(ok({generation:"new"}))
    .mockResolvedValueOnce(ok({generation:"g",population:134}))
    .mockImplementationOnce(() => new Promise(resolve => { resolveLast=resolve }))
    .mockImplementation(url => respond(url))
  mount("/achievements/old-friends")
  await waitFor(() => expect(screen.getAllByText("Retry achievements")).toHaveLength(3))
  const signal=fetch.mock.calls[4][1].signal
  fireEvent.click(screen.getAllByText("Retry achievements")[0])
  expect(signal.aborted).toBe(true)
  await act(async () => resolveLast(respond("/levels?level=33")))
  expect(await screen.findByText("Level 38")).toBeVisible()
  expect(document.querySelectorAll(".ach-step")).toHaveLength(38)
})

it("supports public, unearned and signed-in viewers", async () => {
  fetch.mockImplementation(url => respond(url,1))
  mount("/achievements/old-friends")
  expect(await screen.findByText("You · Unearned")).toBeVisible()
  expect(document.querySelectorAll(".ach-step")).toHaveLength(1)
  cleanup()
  auth.user = {username:"Bob"}
  fetch.mockImplementation(url => respond(url))
  mount("/achievements/old-friends?level=8")
  expect(await screen.findByText("You · Level 2")).toBeVisible()
  expect(screen.getByText("4 of 123 players")).toBeVisible()
})
