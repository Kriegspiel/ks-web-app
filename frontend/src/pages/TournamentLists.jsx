import { useState } from "react"
import { Link, Navigate, useParams } from "react-router"
import CopyCode from "../components/CopyCode"
import { useTournamentFeed } from "../services/tournaments"
import { formatRuleVariant } from "../utils/rules"
import Timestamp from "../components/Timestamp"
import TournamentForm from "./TournamentForm"
import "./Tournaments.css"

export function EventRows({ events }) {
  return <ul className="event-list">{events.map(event =>
    <li key={event.id}>
      <div className="event-title">
        <Link to={"/tournaments/" + event.code}>{event.name}</Link>
        <CopyCode code={event.code} kind="tournament" />
      </div>
      <span className={"event-phase " + event.phase}>{event.phase}</span>
      <span className="wide">Arena · {formatRuleVariant(event.rule_variant)} · {event.minutes}+10 · {event.duration} min · {event.entrants} entrants</span>
      <span className="wide">{event.phase === "live" && "Ends "}<Timestamp value={event.phase === "live" ? event.end : event.start} /></span>
    </li>
  )}</ul>
}

export function TournamentCreation({ user, bots }) {
  return (
    <section className="lobby-card lobby-tournaments" aria-labelledby="create-tournament-heading">
      <h2 id="create-tournament-heading">Create tournament</h2>
      {user?.role === "guest" ? <p>A registered account is required to organize or play.</p> : <TournamentForm bots={bots} />}
    </section>
  )
}

export function TournamentSchedule({ feed }) {
  const events = feed.data?.events ?? []
  const ongoing = events.filter(e => e.phase !== "upcoming")
  const upcoming = events.filter(e => e.phase === "upcoming")
  return (
    <div className="lobby-tournaments tournament-schedule">
      <h2>Live tournaments</h2>
      {feed.failed ? <p>Unable to refresh tournaments.</p> : null}
      {ongoing.length ? <EventRows events={ongoing} /> : <p>No live events.</p>}
      <h2>Upcoming tournaments</h2>
      {upcoming.length ? <EventRows events={upcoming} /> : <p>No upcoming events.</p>}
      <nav className="tournament-links">
        <Link to="/tournaments/mine">My tournaments</Link>
        <Link to="/tournaments/history">Tournament history</Link>
      </nav>
    </div>
  )
}

export function TournamentIndex({ scope }) {
  const [offset, setOffset] = useState(0)
  const { data, failed } = useTournamentFeed(`tournaments?scope=${scope}&offset=${offset}`)
  return <main className="page-shell arena-page">
    <Link to="/lobby">Lobby</Link>
    <h1>{scope === "mine" ? "My tournaments" : "Tournament history"}</h1>
    {failed && <p role="alert">Unable to load tournaments.</p>}
    {data && (data.events.length ? <EventRows events={data.events} /> : <p>No tournaments yet.</p>)}
    <nav className="tournament-links">
      {offset > 0 && <button onClick={() => setOffset(offset - 50)}>Previous</button>}
      {data?.more && <button onClick={() => setOffset(offset + 50)}>Next</button>}
    </nav>
  </main>
}

export function TournamentStats({ username }) {
  const { data } = useTournamentFeed("tournaments/stats/" + encodeURIComponent(username))
  return data && <p>Arenas played {data.participations} · Victories {data.victories} · Podium finishes {data.podiums}</p>
}

export function ShortCode() {
  const { code } = useParams()
  const { data, failed } = useTournamentFeed("resolve/" + encodeURIComponent(code))
  if (failed) return <main className="page-shell">Unknown or expired code. <Link to="/lobby">Lobby</Link></main>
  if (!data) return <main className="page-shell">Opening link…</main>
  return <Navigate replace to={data.path} />
}
