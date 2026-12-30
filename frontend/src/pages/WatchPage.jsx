import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Link, useLocation, useParams } from "react-router"
import BoardViewControls from "../components/BoardViewControls"
import GameStats, { PlayerStats } from "../components/GameStats"
import Timestamp from "../components/Timestamp"
import { userApi } from "../services/api"
import { normalizeRatings } from "../utils/gameSummary"
import ReviewMoveRows from "../components/ReviewMoveRows"
import {
  buildReviewLog, fenForPerspective, fenForPly, moveAnnouncements, moveTurnStartAnnouncement,
  previousFullFenForPlyGroup, reviewOverlays,
} from "../utils/reviewLog"
import ChessBoard from "../components/ChessBoard"
import { ReplayMaterial } from "./Review"
import FinishedWatch from "./FinishedWatch"
import { useAuth } from "../hooks/useAuth"
import { spectatorRequest } from "../services/spectators"
import { formatRuleVariant } from "../utils/rules"
import { formatClock, projectClock } from "./gameClock"
import "./Review.css"
import "../components/Spectators.css"

function LiveClocks({ game }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(timer)
  }, [])
  const clock = projectClock(game.clock, { syncedAtMs: game.synced, nowMs: now, moveNumber: game.move_number })
  return (
    <div className="game-clocks" aria-label="Live game clocks">
      {["white", "black"].map(side => (
        <div key={side} className={`game-clock ${clock.active_color === side ? "game-clock--active" : ""}`}>
          <span className="game-clock__label">{sides[side]}</span>
          {side === clock.active_color && clock.opening_remaining != null && <span>First move · {Math.ceil(clock.opening_remaining)}s</span>}
          <strong className="game-clock__time">{formatClock(clock[side + "_remaining"])}</strong>
        </div>
      ))}
    </div>
  )
}

const sides = { white: "White", black: "Black" }

function LivePlayer({ color, username }) {
  const [profile, setProfile] = useState(null)

  useEffect(() => {
    let active = true
    async function loadProfile() {
      try {
        const data = await userApi.getProfile(username)
        if (active) setProfile(data)
      } catch {
        // Keep the seat visible even when its public ratings are unavailable.
      }
    }
    loadProfile()
    return () => { active = false }
  }, [username])

  return <PlayerStats color={color} player={{ username, role: profile?.role }} ratings={normalizeRatings(profile?.stats)} />
}

function WatchTurn({ group, selected, select }) {
  const color = sides[group.color]
  const active = selected >= group.firstPly && selected <= group.lastPly
  let attempt = 0
  return (
    <div className={`review-page__ply-card watch-turn${active ? " is-active" : ""}`}>
      <button type="button" className="review-page__ply-color" aria-label={`Move ${group.turnNumber}, ${color}`}
        onClick={() => select(group.lastPly)}>{color}</button>
      {group.turnStartAnnouncements.map(text => <span key={text} className="watch-hint">{text}</span>)}
      <ol className="review-page__announcement-list">
        {group.moves.map(move => {
          const question = move.question_type === "ASK_ANY"
          const number = question ? "?" : ++attempt
          const message = moveAnnouncements(move, group.ruleVariant).join(" · ")
          const label = question ? "Pawn question" : `Attempt ${number}`
          return (
            <li key={move.ply}>
              <button type="button" className="review-page__announcement-item"
                aria-current={selected === move.ply ? "step" : undefined}
                aria-label={`Move ${group.turnNumber}, ${color}, ${label}, ${message}`}
                onClick={() => select(move.ply)}>
                <span className="review-page__announcement-badge">{number}</span>
                <span>{message}</span>
              </button>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

function LiveBoard({ game }) {
  const [perspective, setPerspective] = useState("referee")
  const [orientation, setOrientation] = useState("white")
  // A null selection follows new attempts. A number pins an exact position, including the start.
  const [pinned, setPinned] = useState(null)
  const log = useRef(null)
  const board = useRef(null)
  const { moves } = game
  const { plyGroups, moveRows } = useMemo(() => buildReviewLog(moves, game.rule_variant), [moves, game.rule_variant])
  const latest = moves.length
  const ply = pinned ?? latest
  const live = pinned === null
  const selected = plyGroups.find(group => group.firstPly <= ply && group.lastPly >= ply)
  const attempts = selected && selected.moves.filter(move => move.ply <= ply && move.question_type !== "ASK_ANY")
  const overlay = reviewOverlays(selected && { ...selected, moves: attempts },
    previousFullFenForPlyGroup(moves, selected), perspective)
  const boardFen = live ? fenForPerspective(game.boards, perspective) : fenForPly(moves, ply, perspective)
  const nextCall = moveTurnStartAnnouncement(moves.at(-1))
  const position = selected
    ? [
        `Move ${selected.turnNumber}`,
        sides[selected.color],
        moves[ply - 1].question_type === "ASK_ANY" ? "Pawn question" : `Attempt ${attempts.length}`,
      ].join(" · ")
    : "Starting position"

  const select = useCallback(target => {
    const next = Math.max(0, target)
    setPinned(next >= latest ? null : next)
  }, [latest])

  function selectEntry(target) {
    select(target)
    if (board.current.getBoundingClientRect().top < 0) board.current.scrollIntoView({ block: "start" })
  }

  useEffect(() => {
    const list = log.current
    if (!list) return
    if (live || !ply) {
      list.scrollTop = live ? list.scrollHeight : 0
      return
    }
    const current = list.querySelector('[aria-current="step"]')
    const bounds = list.getBoundingClientRect()
    list.scrollTop += current.getBoundingClientRect().top - bounds.top - (list.clientHeight - current.offsetHeight) / 2
  }, [live, ply])

  useEffect(() => {
    function move(event) {
      if (event.key === "ArrowLeft") select(ply - 1)
      if (event.key === "ArrowRight") select(ply + 1)
    }
    window.addEventListener("keydown", move)
    return () => window.removeEventListener("keydown", move)
  }, [ply, select])

  return (
    <>
      <div className="watch-heading">
        <h1>{game.white} vs {game.black}</h1>
        <p><strong>{live ? "Live" : "Review"}</strong> · {formatRuleVariant(game.rule_variant)} · {sides[game.turn]} to move{!live && " in the live game"}</p>
      </div>
      <div className="review-page__layout">
        <section className="review-page__board-column" aria-label="Spectator board" ref={board}>
          <BoardViewControls label="Live" perspective={perspective} setPerspective={setPerspective}
            boardOrientation={orientation} setBoardOrientation={setOrientation} />
          <ChessBoard boardFen={boardFen} orientation={orientation} disabled
            captureSquares={overlay.captureSquares} overlayArrows={overlay.arrows} overlayBadges={overlay.badges} />
          <div className="watch-navigation" role="group" aria-label="Replay controls">
            <span role="status">{live ? position : `Reviewing · ${position}`}</span>
            <button type="button" aria-label="Starting position" disabled={!ply} onClick={() => select(0)}>≪</button>
            <button type="button" aria-label="Previous entry" disabled={!ply} onClick={() => select(ply - 1)}>‹</button>
            <button type="button" aria-label="Next entry" disabled={live} onClick={() => select(ply + 1)}>›</button>
            <button type="button" className="watch-follow" disabled={live} onClick={() => select(latest)}>
              {live ? "Live" : "Back to live"}
            </button>
          </div>
          <LiveClocks game={game} />
          <ReplayMaterial watch moves={moves} ply={ply} ruleVariant={game.rule_variant}
            fullFen={live ? game.boards.full : fenForPly(moves, ply, "referee")} />
        </section>
        <aside className="review-page__log-column" aria-label="Public referee log">
          <div className="review-page__log-header">
            <h2>Referee log</h2>
            <span className="review-page__log-summary">
              {live ? "Following live" : `${latest - ply} behind live`}
            </span>
          </div>
          {latest ? (
            <ReviewMoveRows gameCreatedAt={game.created_at} moveRows={moveRows} moveRowsRef={log}
              renderPly={group => <WatchTurn key={group.id} group={group} selected={ply} select={selectEntry} />}>
              {nextCall && <li className="watch-hint"><strong>{sides[game.turn]}</strong> · <span>{nextCall}</span></li>}
            </ReviewMoveRows>
          ) : <p className="review-page__log-empty">Waiting for the first call.</p>}
        </aside>
      </div>
      <GameStats code={game.game_code} ruleVariant={game.rule_variant} details={[
        ["Status", <span key="status" className="watch-live-status">Live</span>],
        ["Turn", sides[game.turn]],
        // The API counts each side separately. The referee log groups White and Black together.
        ["Move number", Math.ceil(game.move_number / 2)],
        ["Started", <Timestamp key="started" value={game.created_at} />],
      ]}>
        {["white", "black"].map(color => (
          <LivePlayer key={game[color]} color={color} username={game[color]} />
        ))}
      </GameStats>
    </>
  )
}

const notices = {
  loading: "Connecting to the game…",
  off: "Spectating is off for this game.",
  link: "Open the spectator link shared by a player to watch this game.",
  participant: "You’re playing in this game.",
  approval: "Both players must approve you before you can watch.",
  pending: "Waiting for both players to approve your request.",
  reconnecting: "Connection lost. Checking access again…",
}

function Watch({ code, link, user, retry }) {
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
      setGame(current => current.status === "approval" ? { status: "pending" } : current)
    } catch {
      setFailed(true)
    } finally {
      setRequesting(false)
    }
  }

  if (game.status === "ended") return <FinishedWatch code={code} retry={retry} />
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
  const [attempt, setAttempt] = useState(0)
  const { user, bootstrapping } = useAuth()
  return (
    <main className="page-shell review-page watch-page">
      {!bootstrapping && <Watch key={[gameCode, hash, user?.username, attempt].join("/")}
        code={gameCode} link={hash.slice(1)} user={user} retry={() => setAttempt(attempt + 1)} />}
    </main>
  )
}
