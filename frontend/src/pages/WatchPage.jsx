import { useEffect, useState } from "react"
import { Link, useLocation, useParams } from "react-router"
import BoardViewControls from "../components/BoardViewControls"
import ChessBoard from "../components/ChessBoard"
import { useAuth } from "../hooks/useAuth"
import { spectatorRequest } from "../services/spectators"
import { formatRuleVariant } from "../utils/rules"
import { formatClock, projectClock } from "./gameClock"
import "./Review.css"
import "../components/Spectators.css"

function LiveBoard({ game }) {
  const [perspective, setPerspective] = useState("referee")
  const [orientation, setOrientation] = useState("white")
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(timer)
  }, [])
  const clock = projectClock(game.clock, { syncedAtMs: game.synced, nowMs: now, moveNumber: game.move_number })
  return (
    <>
      <div className="watch-heading">
        <h1>{game.white} vs {game.black}</h1>
        <p><strong>Live</strong> · {formatRuleVariant(game.rule_variant)} · {game.turn === "white" ? "White" : "Black"} to move</p>
      </div>
      <div className="review-page__layout">
        <section className="review-page__board-column" aria-label="Spectator board">
          <BoardViewControls label="Live" perspective={perspective} setPerspective={setPerspective}
            boardOrientation={orientation} setBoardOrientation={setOrientation} />
          <ChessBoard boardFen={game.boards[perspective === "referee" ? "full" : perspective]} orientation={orientation} disabled />
          <div className="game-clocks" aria-label="Game clocks">
            {["white","black"].map(side => (
              <div key={side} className={`game-clock ${clock.active_color === side ? "game-clock--active" : ""}`}>
                <span className="game-clock__label">{side === "white" ? "White" : "Black"}</span>
                <strong className="game-clock__time">{formatClock(clock[side + "_remaining"])}</strong>
              </div>
            ))}
          </div>
        </section>
        <section className="watch-log" aria-label="Public referee log">
          <h2>Referee log</h2>
          {game.calls.length ? <ol aria-live="polite">
            {game.calls.slice().reverse().map((call, index) => (
              <li key={game.calls.length - index}>
                <strong>{call.color === "white" ? "White" : "Black"}</strong>
                <span>{call.messages.join(" · ")}</span>
              </li>
            ))}
          </ol> : <p>Waiting for the first call.</p>}
        </section>
      </div>
    </>
  )
}

const notices = {
  loading: "Connecting to the game…",
  ended: "This game is no longer live.",
  off: "Spectating is off for this game.",
  link: "Open the spectator link shared by a player to watch this game.",
  participant: "You’re playing in this game.",
  approval: "Both players must approve you before you can watch.",
  pending: "Waiting for both players to approve your request.",
  reconnecting: "Connection lost. Checking access again…",
}

function Watch({ code, link, user }) {
  const [game, setGame] = useState({ status: "loading" })
  const [requesting, setRequesting] = useState(false)
  const [failed, setFailed] = useState(false)
  const path = `${encodeURIComponent(code)}/watch`
  useEffect(() => {
    const controller = new AbortController()
    const viewer = crypto.randomUUID()
    let timer
    let cursor = null
    async function read() {
      try {
        const next = await spectatorRequest(path, { viewer, link, cursor }, controller.signal)
        if (controller.signal.aborted) return
        if (next.status === "refresh") {
          cursor = null
        } else if (next.status !== "unchanged") {
          cursor = next.cursor
          setGame({ ...next, synced: Date.now() })
        }
        if (["participant", "ended"].includes(next.status)) return
        timer = setTimeout(read, ["live", "unchanged", "refresh"].includes(next.status) ? 0 : 2500)
      } catch {
        if (controller.signal.aborted) return
        cursor = null
        setGame({ status: "reconnecting" })
        timer = setTimeout(read, 2500)
      }
    }
    read()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [path, link])

  async function request() {
    setRequesting(true)
    setFailed(false)
    try {
      await spectatorRequest(path + "/request", {})
      setGame({ status: "pending" })
    } catch {
      setFailed(true)
    } finally {
      setRequesting(false)
    }
  }

  if (game.status === "live") return <LiveBoard game={game} />
  return (
    <>
      <h1>Watch game</h1>
      <p role="status">{notices[game.status]}</p>
      {game.status === "approval" && (user?.role === "user" ?
        <button type="button" disabled={requesting} onClick={request}>Request approval</button> :
        <p>Use a registered account to request approval. {!user && <Link to="/auth/login"
          state={{ from: { pathname: `/game/${code}/watch` } }}>Sign in</Link>}</p>)}
      {failed && <p role="alert">Unable to request approval. Please try again.</p>}
      {game.status === "participant" && <Link to={`/game/${code}`}>Return to game</Link>}
    </>
  )
}

export default function WatchPage() {
  const { gameCode } = useParams()
  const { hash } = useLocation()
  const { user, bootstrapping } = useAuth()
  return (
    <main className="page-shell review-page watch-page">
      {!bootstrapping && <Watch key={gameCode + hash + user?.username} code={gameCode} link={hash.slice(1)} user={user} />}
    </main>
  )
}
