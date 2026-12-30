import { useEffect, useRef, useState } from "react"
import { Link, useLocation, useNavigate, useParams } from "react-router"
import CopyCode from "../components/CopyCode"
import { useAuth } from "../hooks/useAuth"
import { getBots } from "../services/api"
import { arenaEntry, tournamentRequest } from "../services/tournaments"
import { formatUtcDateTime } from "../utils/dateTime"
import { formatRuleVariant } from "../utils/rules"
import TournamentForm from "./TournamentForm"

const eligibility = { humans: "Humans only", mixed: "Humans and bots", bots: "Bots only" }
const outcomes = { white: "1–0", black: "0–1", draw: "½–½", canceled: "Canceled", forfeit: "White +1 by forfeit" }

function formatArenaCountdown(target, now) {
  const seconds = Math.max(0, Math.ceil((Date.parse(target) - Date.parse(now)) / 1000))
  if (!Number.isFinite(seconds)) return "--:--:--"
  const days = Math.floor(seconds / 86400)
  const clock = [Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60]
    .map(part => String(part).padStart(2, "0")).join(":")
  return days ? `${days} ${days === 1 ? "day" : "days"} ${clock}` : clock
}

function Standings({ rows, pending, final }) {
  return <>
    <h2>{final ? "Final standings" : "Standings"}</h2>
    {!rows.length ? <p>No completed games yet.</p> : <div className="event-table">
      <table><thead><tr><th>Rank</th><th>Player</th><th>Points</th><th>W–D–L</th><th title="Forfeits won">F</th></tr></thead>
        <tbody>{rows.map(p => <tr key={p.id}>
          <td>{p.rank} {final && p.medal}</td><td>{p.username}{p.bot && " (bot)"}<small>{p.status}</small></td>
          <td><strong>{p.points}</strong></td><td>{p.wins}–{p.draws}–{p.losses}</td><td>{p.forfeits}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    {pending.length > 0 && <><h3>Awaiting a completed game</h3>
      <ul>{pending.map(p => <li key={p.id}>{p.username} · {p.status} · {p.points} pending</li>)}</ul></>}
  </>
}

function Boards({ event }) {
  const names = Object.fromEntries([...event.standings, ...event.pending].map(p => [p.id, p.username]))
  return <section><h2>Pairings</h2>
    {!event.pairs.length && <p>Pairings will appear here.</p>}
    <ul className="arena-boards">{event.pairs.map(pair => <li key={pair.id}>
      <strong>{names[pair.white]} – {names[pair.black]}</strong>
      <span>{outcomes[pair.outcome] || "Playing"}</span>
      {pair.game_code && (pair.outcome
        ? <Link to={`/game/${pair.game_code}/review`}>Review</Link>
        : <Link to={`/game/${pair.game_code}/watch`}>{pair.watch === "approval" ? "Request access" : "Watch"}</Link>)}
    </li>)}</ul>
  </section>
}

function Queue({ event, act, busy }) {
  const { user } = useAuth()
  if (event.participants === "bots") return null
  if (!user || user.role === "guest") return <p>Sign in with a registered account to play.</p>
  const { me } = event
  const status = me?.status
  if (status === "removed") return <p>Three opening deadlines missed. Your earned results stand.</p>
  const active = status === "queued" || status === "countdown"
  const last = event.pairs.find(pair => pair.mine)
  return <section className="arena-seat">
    {last && <p>Last pairing · {outcomes[last.outcome]} · {me.points} points · {me.misses}/3 missed openings</p>}
    {status === "queued" && <strong>Waiting for an opponent…</strong>}
    {status === "countdown" && <strong>Rejoining in {Math.max(0, Math.ceil((Date.parse(me.ready_at) - Date.parse(event.now)) / 1000))}s</strong>}
    <div className="tournament-links">
      {!active && <button disabled={busy} onClick={() => act(status === "paused" ? "resume" : "join")}>
        {status === "paused" ? "Resume" : "Join Arena"}</button>}
      {status === "countdown" && <button disabled={busy} onClick={() => act("next")}>Play next</button>}
      {active && <button disabled={busy} onClick={() => act("pause")}>Pause</button>}
      {(active || status === "paused") && <button disabled={busy} onClick={() => act("leave")}>Leave Arena</button>}
    </div>
  </section>
}

function EventView({ code, token, returned, originalId }) {
  const navigate = useNavigate()
  const [event, setEvent] = useState(null)
  const [bots, setBots] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [copied, setCopied] = useState(false)
  const generation = useRef(0)
  const path = "/tournaments/" + code
  const [id, setIdentity] = useState(originalId)
  const status = event?.me?.status
  const phase = event?.phase
  const finished = phase === "completed"
  const upcoming = phase === "upcoming"
  const live = phase === "live"
  const share = window.location.origin + path + (event?.invitation ? "#invite=" + event.invitation : "")

  useEffect(() => {
    if (finished) return
    const controller = new AbortController()
    const signal = controller.signal
    let timer
    let count = 0
    async function load() {
      const version = generation.current
      try {
        const heartbeat = status === "queued" && ++count % 5 === 0
        const result = heartbeat ? await arenaEntry(code, id, "heartbeat", token, signal)
          : await tournamentRequest("tournaments/" + code, { token, signal })
        if (signal.aborted) return
        if (version !== generation.current) {
          timer = setTimeout(load, 1000)
          return
        }
        if (id && result.id !== id) {
          setError("This tournament has ended and its code was reused.")
          setEvent(null)
          return
        }
        if (result.me?.status === "playing") {
          const board = result.pairs.find(pair => pair.mine && !pair.outcome)
          if (board.game_id === returned) {
            timer = setTimeout(load, 500)
            return
          }
          navigate("/game/" + board.game_code, { replace: true, state: { arena: { code, id: result.id, game: board.game_id } } })
          return
        }
        setIdentity(result.id)
        setEvent(result)
      } catch (failure) {
        if (signal.aborted) return
        setError(failure.message)
        if (failure.status === 404) {
          setEvent(null)
          return
        }
      }
      timer = setTimeout(load, 1000)
    }
    void load()
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [code, token, status, id, finished, navigate, returned])

  function saved(result) {
    generation.current++
    setBots(null)
    setEvent(result)
  }

  async function perform(action) {
    setBusy(true)
    setError("")
    try {
      if (action === "edit") {
        setBots((await getBots()).bots)
      } else if (action === "copy") {
        await navigator.clipboard.writeText(share)
        setCopied(true)
      } else {
        const result = await arenaEntry(code, id, action, token)
        if (result.canceled) navigate("/lobby", { replace: true })
        else saved(result)
      }
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return <main className="page-shell arena-page">
    <nav className="tournament-links"><Link to="/lobby">Lobby</Link><Link to="/tournaments/history">Tournament history</Link></nav>
    {error && <p role="alert" className="auth-error">{error}</p>}
    {!event && !error && <p>Loading tournament…</p>}
    {event && <>
      <header className="arena-header">
        <div>
          <div className="event-title">
            <span className={"event-phase " + phase}>{phase}</span>
            <CopyCode code={code} kind="tournament" />
          </div>
          <h1>{event.name}</h1>
          <p>
            Hosted by <Link to={"/user/" + encodeURIComponent(event.organizer)}>{event.organizer}</Link>
            {" · "}{event.private ? "Private" : "Public"} · {eligibility[event.participants]}
          </p>
          <strong>{formatRuleVariant(event.rule_variant)} · {event.minutes}+10 · {event.duration} min · Rated</strong>
        </div>
        {(live || upcoming) && <div className="arena-countdown">{upcoming ? "Starts in" : "Matchmaking ends in"}
          <strong>{formatArenaCountdown(upcoming ? event.start : event.end, event.now)}</strong>
        </div>}
      </header>
      <div className="arena-times"><span>Starts {formatUtcDateTime(event.start)}</span><span>Ends {formatUtcDateTime(event.end)}</span></div>
      {event.roster.length > 0 && <p>Selected bots · {event.roster.map(b => b.username).join(", ")}</p>}
      {(!event.private || event.owner) && <div className="tournament-links">
        <button onClick={() => perform("copy")}>{copied ? "Copied" : event.private ? "Copy invitation" : "Copy link"}</button>
        {upcoming && event.owner && <>
          <button onClick={() => perform("edit")}>Edit Arena</button>
          <button disabled={busy} onClick={() => perform("cancel")}>Cancel Arena</button>
        </>}
      </div>}
      {upcoming && bots && <TournamentForm event={event} bots={bots} onSave={saved} />}
      {upcoming && <p>Come back at the start to join. No check-in is needed.</p>}
      {live && <Queue event={event} act={perform} busy={busy} />}
      {phase === "finishing" && <p>Matchmaking has closed. Standings are provisional while the remaining games finish.</p>}
      {!upcoming && <div className="arena-columns">
        <section><Standings rows={event.standings} pending={event.pending} final={finished} /></section>
        <Boards event={event} />
      </div>}
      <section className="arena-rules">
        <h2>Arena rules</h2>
        <p>Play just like you would in a regular game. Join in and have fun! Here’s how the Arena works:</p>
        <ul>
          <li>Join or leave any time while the Arena is live. Finish at least one game to qualify for the final standings.</li>
          <li>Earn 1 point for a win and ½ point for a draw.</li>
          <li>You each have 60 seconds to make your first move. Your game clock runs during that time.</li>
          <li>If White misses the deadline, the game is canceled. If Black misses it, White gets 1 Arena point. Neither counts as a completed game.</li>
          <li>Miss three first moves and you’ll sit out the rest of this Arena. You keep your points.</li>
          <li>When you play the same opponent again, you switch colors. There’s a one-minute wait for a back-to-back rematch.</li>
          <li>If you’re already paired when the Arena ends, you can finish your game.</li>
        </ul>
      </section>
    </>}
  </main>
}

export default function TournamentPage() {
  const { code } = useParams()
  const { hash, state } = useLocation()
  const token = new URLSearchParams(hash.slice(1)).get("invite") || ""
  return <EventView key={code + token} code={code} token={token} returned={state?.returned} originalId={state?.tournamentId} />
}
