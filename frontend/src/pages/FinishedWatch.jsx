import { useEffect, useState } from "react"
import { Link, Outlet, useOutletContext, useParams } from "react-router"
import { PIECE_ASSETS } from "../components/chessboard"
import ReplayPosition from "../components/ReplayPosition"
import WatchTurn from "../components/WatchTurn"
import { buildPlyGroups, fenForPly } from "../utils/reviewLog"
import AuthLegalNotice from "../components/AuthLegalNotice"
import { useAuth } from "../hooks/useAuth"
import { useGameReview } from "../hooks/useGameReview"
import { formatCompletedResult } from "../utils/gameSummary"
import { ReviewStats } from "./Review"

// Keep the completed replay in this route subtree, out of history and browser storage.
export function ReplayLayout() {
  const { gameCode } = useParams()
  const { user } = useAuth()
  const [replay, setReplay] = useState(null)
  const prepared = replay?.code === gameCode && replay.user === user ? replay : null
  function prepare(review, pieces) {
    setReplay({ code: gameCode, user, review, pieces })
  }
  return <Outlet context={{ prepared, prepare }} />
}

function FinishBanner({ label, title, message, board, children }) {
  return (
    <header className="watch-finish">
      {board || <div className="watch-kings" aria-hidden="true">
        <img src={PIECE_ASSETS.K} alt="" />
        <img src={PIECE_ASSETS.k} alt="" />
      </div>}
      <div role="status">
        <strong>{label}</strong>
        <h1>{title}</h1>
        <p>{message}</p>
      </div>
      <div className="watch-finish-actions">{children}</div>
    </header>
  )
}

function GuestReview({ code }) {
  const { playAsGuest, actionLoading, actionError } = useAuth()
  return (
    <>
      <FinishBanner label="Game ended" title="The replay is ready"
        message="Continue as a guest or sign in to see the result, replay the moves and explore the achievements.">
        <button type="button" className="button-link--primary" disabled={actionLoading}
          onClick={() => playAsGuest().catch(() => {})}>Continue as guest</button>
        <Link to="/auth/login" state={{ from: { pathname: `/game/${code}/watch` } }}>Sign in</Link>
      </FinishBanner>
      {actionError && <p className="auth-error" role="alert">{actionError}</p>}
      <AuthLegalNotice />
    </>
  )
}

// Hold the twelve static images with this replay. An HTTP preload can be
// evicted before a spectator opens the board or switches perspectives.
function useReplayPieces() {
  const [pieces, setPieces] = useState(null)
  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      const entries = await Promise.all(Object.entries(PIECE_ASSETS).map(async ([key, url]) => {
        const response = await fetch(url, { signal: controller.signal })
        if (!response.ok) throw Error()
        return [key, "data:image/svg+xml," + encodeURIComponent(await response.text())]
      }))
      if (!controller.signal.aborted) setPieces(Object.fromEntries(entries))
    }
    // Ordinary asset URLs still work online if a piece could not be prefetched.
    load().catch(() => {})
    return () => controller.abort()
  }, [])
  return pieces
}

function Result({ code, review }) {
  const { prepare } = useOutletContext()
  const pieces = useReplayPieces()
  const { game, transcript: { moves } } = review
  // A spectator may be rewound or may never have received the winning move.
  const turns = buildPlyGroups(moves, game.rule_variant)
  const last = turns.at(-1)
  const fen = last ? moves.at(-1).replay_fen?.full : fenForPly(moves, 0, "referee")
  // A timeout or resignation can follow rejections in an unfinished turn.
  // Draw the last played move on top without shifting the retry numbers.
  const previous = !moves.at(-1)?.move_done && turns.at(-2)
  const attempts = last?.moves.filter(move => move.question_type !== "ASK_ANY")
  if (previous) attempts.push(previous.moves.at(-1))
  const { result } = game
  const winner = result?.winner
  const score = winner === "white" ? "1–0" : winner === "black" ? "0–1" : "½–½"
  return (
    <>
      <FinishBanner label={result ? "Game ended · " + score : "Game ended"}
        board={fen && <section aria-label="Final position" className="watch-final-board">
          <ReplayPosition moves={moves} group={previous || last} attempts={attempts}
            fen={fen} pieces={pieces ?? PIECE_ASSETS} />
        </section>}
        title={formatCompletedResult(result, game[winner]?.username)}
        message={pieces ? "You can replay this game offline in this tab." : "Replay the game at your own pace."}>
        {previous && <WatchTurn group={previous} />}
        {last && <WatchTurn group={last} />}
        <Link className="button-link button-link--primary" to={`/game/${encodeURIComponent(code)}/review`}
          onClick={() => prepare(review, pieces ?? PIECE_ASSETS)}>
          <span aria-hidden="true">▶</span>Review game
        </Link>
      </FinishBanner>
      <ReviewStats gameRef={code} game={game} />
    </>
  )
}

export default function FinishedWatch({ code, retry }) {
  const { user } = useAuth()
  const { review, state, error } = useGameReview(code, !user)
  if (state === "completed") return user ? <Result code={code} review={review} /> : <GuestReview code={code} />
  if (!error && !state && !review) return <p role="status">Checking the final result…</p>
  return (
    <FinishBanner label="Watch game" title="This game is no longer live"
      message="We couldn’t find a finished game at this link. Check the game code or try again.">
      <button type="button" onClick={retry}>Try again</button>
      <Link to="/lobby">Back to lobby</Link>
    </FinishBanner>
  )
}
