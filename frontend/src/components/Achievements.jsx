import { useEffect, useRef, useState } from "react"
import { Link, Navigate, useParams, useSearchParams } from "react-router"
import { badge } from "../../../../ks-content/binary/achievements/render.mjs"
import library from "../../../../ks-content/binary/achievements/manifest.json"
import { useAuth } from "../hooks/useAuth"
import { fetchAchievements, rarity, useAchievements } from "../hooks/useAchievements"
import Timestamp from "./Timestamp"
import "./Achievements.css"

const base = import.meta.env.BADGE_ROOT
const num = n => n.toLocaleString("en-US")
const playerUrl = name => "/user/" + encodeURIComponent(name)
const ladderUrl = (id, username) => "/achievements/" + encodeURIComponent(id) + "/" + encodeURIComponent(username)

function Medal({ id, level, large = false }) {
  // During a rolling release a newer server can know about more artwork.
  if (!library[id]) return <strong>Lv. {level}</strong>
  const mark = badge(library, id, level, large ? 768 : 160)
  return <svg className="ach-medal" aria-hidden="true" viewBox="0 0 1000 1000">
    <g className="ach-art">
      <image href={base + mark.art} x="38.75" y="38.75" width="922.5" height="922.5" />
      {mark.overlay && <image href={base + mark.overlay} width="1000" height="1000" />}
    </g>
    <g transform={mark.transform} stroke="#fff1d5" strokeWidth="14" strokeLinecap="round" strokeLinejoin="round" fill="none">
      {mark.digits.map(({ x, d }) => <path key={x} d={d} transform={"translate(" + x + ")"} />)}
    </g>
  </svg>
}

function Category({ item }) {
  return <span className="ach-category" style={{ "--hue": library[item.id]?.hue }}>{item.category}</span>
}

// Two grid tracks per hexagon. Each shorter row starts half a hexagon in.
function starts(length, columns) {
  const out = []
  for (let width = columns; out.length < length; width = width === columns ? columns - 1 : columns) {
    const n = Math.min(width, length - out.length)
    const first = columns - width + 1 + 2 * Math.floor((width - n) / 2)
    for (let i = 0; i < n; i++) out.push(first + 2 * i)
  }
  return out
}

export function Honeycomb({ className, result, username }) {
  const [query, setQuery] = useSearchParams()
  const picked = result.items.find(item => item.id === query.get("badge"))
  const item = picked || result.items[0]
  const last = useRef(null)
  const count = result.items.length
  const desktop = starts(count, 10)
  const phone = starts(count, 6)
  const select = id => {
    const params = new URLSearchParams(query)
    if (id) params.set("badge", id)
    else params.delete("badge")
    setQuery(params, { replace: true, preventScrollReset: true })
  }
  const close = () => {
    select(null)
    last.current?.focus({ preventScroll: true })
  }
  return <section className={className + " ach-profile"} aria-label="Achievements" id="achievements">
    <header><h2>Achievements</h2><span>{count} earned{count > 1 && " · Rarest first"}</span><Link to="/achievements">All achievements</Link></header>
    {item && <div className="ach-layout" onKeyDown={e => { if (e.key === "Escape") close() }}>
      <div className="ach-comb">
        {result.items.map((entry, i) => <button type="button" key={entry.id}
          aria-label={entry.name + ", level " + entry.level + ", " + rarity(entry.holders, result.population)}
          aria-pressed={picked === entry}
          style={{ "--wide": desktop[i], "--phone": phone[i], "--hue": library[entry.id]?.hue }}
          onClick={event => {
            last.current = event.currentTarget
            select(picked === entry ? null : entry.id)
          }}><Medal {...entry} /></button>)}
      </div>
      <aside className={"ach-detail" + (picked ? " is-picked" : "")} aria-live="polite">
        {picked && <button className="ach-close" aria-label="Close achievement" onClick={close}>×</button>}
        <Medal {...item} large />
        <div>
          {picked && <Category item={item} />}
          <h3>{item.name}</h3>
          <strong>Level {num(item.level)}</strong>
          <p>{item.description}</p>
          <b>{rarity(item.holders, result.population)}</b>
          <Link className="button-link button-link--primary" to={ladderUrl(item.id, username)}>View level ladder</Link>
        </div>
      </aside>
    </div>}
  </section>
}

function Status({ state }) {
  return state.failed
    ? <button className="ach-retry" onClick={state.retry}>Retry achievements</button>
    : <span role="status">Loading achievements…</span>
}

const celebrated = new Set()

export function GameAwards({ game, review = false, observed = false, participant = false }) {
  const response = useAchievements("/game/" + encodeURIComponent(game) + "/achievements", true)
  const { data } = response
  const [celebration, setCelebration] = useState(null)
  useEffect(() => {
    if (!review && observed && data?.live && !celebrated.has(game)) {
      celebrated.add(game)
      setCelebration(game)
    }
  }, [data, observed, review, game])
  if (response.failed) return <Status state={response} />
  if (!data?.groups.length) return null
  const playing = data.groups.some(group => group.mine) || participant || !review
  return <section aria-label="Achievements earned" className={"ach-game" + (review ? " ach-review" : "")} aria-live="polite">
    {review && <h2>Achievements earned</h2>}
    {data.groups.map(group => <div key={group.color}
      className={"ach-group" + (playing && !group.mine ? " ach-opponent" : "") + (celebration === game ? " ach-arrive" : "")}>
      <h3>{group.mine ? "Your achievements" : group.username + "’s achievements"}{!playing && " · " + group.color}</h3>
      <div className="ach-row">
        {group.items.map(item => <Link key={item.id} to={ladderUrl(item.id, group.username)}
          aria-label={item.name + ", " + (item.previous ? "level up to " + item.level : "new achievement") + ", " + rarity(item.holders, data.population)}>
          <Medal {...item} /><strong>{item.name}</strong>
          {item.previous ? <b>↑ Level {num(item.level)}</b> : <b className="ach-new">✦ New</b>}
        </Link>)}
      </div>
    </div>)}
  </section>
}

function AwardDate({ at, gameCode, username, level }) {
  const dateLink = gameCode && {
    to: "/game/" + encodeURIComponent(gameCode) + "/review",
    label: "Review " + username + "’s game for level " + num(level),
  }
  return <Timestamp value={at} dateOnly dateLink={dateLink} />
}

function Earners({ path, level }) {
  const [page, setPage] = useState(1)
  const state = useAchievements(path + "&page=" + page)
  if (!state.data) return <Status state={state} />
  const { items, more } = state.data
  const groups = Object.groupBy(items, player => player.is_bot ? "Bots" : "Humans")
  return <div className="ach-players">
    {items.length ? <div className="ach-groups">
      {["Humans", "Bots"].map(label => <section key={label} aria-label={label}>
        <h3>{label}</h3>
        {groups[label]?.map(({ username, at, game_code }) => <div className="ach-earner" key={username}>
          <Link to={playerUrl(username)}><strong>{username}</strong></Link>
          <AwardDate at={at} gameCode={game_code} username={username} level={level} />
        </div>) || <span>—</span>}
      </section>)}
    </div> : <p>No players have reached this level yet.</p>}
    {(page > 1 || more) && <nav aria-label="Players">
      <button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous players</button>
      <button disabled={!more} onClick={() => setPage(page + 1)}>Next players</button>
    </nav>}
  </div>
}

function Ladder({ id, profile, level }) {
  const { user } = useAuth()
  const username = profile || user?.username || ""
  const path = "/achievements/" + encodeURIComponent(id) + "/levels"
  const url = path + "?username=" + encodeURIComponent(username) + "&level="
  const state = useAchievements(url + encodeURIComponent(level))
  if (!state.data) return <Status state={state} />
  return <LevelList item={state.data} profile={profile} path={path} url={url} retry={state.retry} />
}

const pageSize = 8
const pageOf = level => Math.floor((level - 1) / pageSize)

function LevelList({ item, profile, path, url, retry }) {
  const { id, highest, current, population, generation } = item
  const [expanded, expand] = useState(0)
  const list = useRef(null)
  const initial = pageOf(item.selected)
  const [pages, setPages] = useState({ [initial]: item.items })
  // Expanding another row must not change a named player's best level.
  const selected = profile ? item.selected : expanded || item.selected
  const choice = pages[pageOf(selected)][(selected - 1) % pageSize]
  const pageCount = Math.ceil(highest / pageSize)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function load(index) {
      let rows
      try {
        const first = index * pageSize + 1
        const data = await fetchAchievements(url + first, signal)
        if (data.generation !== generation || data.population !== population || data.items[0].level !== first) throw Error()
        rows = data.items
      } catch {
        rows = false
      }
      if (!signal.aborted) setPages(prev => ({ ...prev, [index]: rows }))
    }
    // Long ladders can span thousands of API responses. Keep both ends
    // reachable immediately and prefetch the intervening rows as they approach.
    const observer = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (isIntersecting) {
          observer.unobserve(target)
          load(Number(target.dataset.page))
        }
      }
    }, { rootMargin: "800px" })
    for (const section of list.current.querySelectorAll("[data-page]")) {
      const index = Number(section.dataset.page)
      if (index === initial) continue
      if (pageCount <= 6 || index === 0 || index === pageCount - 1) load(index)
      else observer.observe(section)
    }
    return () => {
      observer.disconnect()
      controller.abort()
    }
  }, [generation, initial, pageCount, population, url])

  return <>
    {profile && <Link className="ach-back" to={playerUrl(profile) + "?badge=" + id + "#achievements"}>← {profile}</Link>}
    <header className="ach-banner">
      <Medal id={id} level={selected} large />
      <div><Category item={item} /><h1>{item.name}</h1><p>{item.description}</p>
        <strong>{profile || "You"} · {current ? "Level " + num(current) : "Unearned"}</strong>
      </div>
      <div className="ach-summary">
        <strong>Level {num(selected)}</strong>
        <b>{rarity(choice.holders, population)}</b>
        <span>{num(choice.holders)} of {num(population)} players</span>
      </div>
    </header>
    <h2 className="ach-level-title">Level rarity</h2>
    <p className="ach-sub">Players who reached each level or higher.
      {highest > 1 && <span> Levels 1–{num(highest)}.</span>}
      {!profile && " Dates show when each level was first earned."}
    </p>
    <div className="ach-columns ach-head"><span>Level</span><span>Players</span><span>Rarity</span></div>
    <div ref={list}>
      {Array.from({ length: pageCount }, (_, index) => {
        const rows = pages[index]
        return <div key={index} data-page={index} data-dated={!profile || index * pageSize < current}
          className={rows ? "" : "ach-waiting"}>
          {rows === false && <button onClick={retry}>Retry achievements</button>}
          {rows && rows.map(row => {
            const open = row.level === expanded
            const marked = Boolean(profile) && row.level === current
            const date = profile ? row.at : row.first_at
            return <div key={row.level} className="ach-step" data-current={marked}>
              <div className="ach-level-row">
                <button className="ach-columns" aria-expanded={open} aria-current={marked}
                  onClick={() => expand(open ? 0 : row.level)}>
                  <span data-earned={row.level <= current}>Level {num(row.level)}</span>
                  <span>{num(row.holders)}</span><strong>{rarity(row.holders, population)}</strong>
                </button>
                {date && <div className="ach-earned-time">
                  <AwardDate at={date} gameCode={profile && row.game_code} username={profile} level={row.level} />
                </div>}
              </div>
              {open && <Earners level={row.level} path={path + "/" + row.level + "/players?generation=" + generation} />}
            </div>
          })}
        </div>
      })}
    </div>
  </>
}

function Catalogue() {
  const state = useAchievements("/achievements")
  if (!state.data) return <Status state={state} />
  return <><h1>Achievements</h1>
    {Object.entries(Object.groupBy(state.data, item => item.category)).map(([category, entries]) =>
      <section key={category} className="ach-catalogue"><h2>{category}</h2>
        {entries.map(item => <Link key={item.id} to={"/achievements/" + item.id}>
          <Medal id={item.id} level={1} /><span><strong>{item.name}</strong>{item.description}</span>
        </Link>)}
      </section>)}
  </>
}

export function AchievementPage() {
  const { badgeId, username } = useParams()
  const [query] = useSearchParams()
  const profile = username || query.get("username")
  if (badgeId && profile && query.size) return <Navigate replace to={ladderUrl(badgeId, profile)} />
  return <main className="page-shell ach-page">
    {badgeId ? <>
      <Link className="ach-back" to="/achievements">All achievements</Link>
      <Ladder key={badgeId} id={badgeId} profile={profile} level={query.get("level") || 0} />
    </> : <Catalogue />}
  </main>
}
