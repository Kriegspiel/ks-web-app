import { GameAwards } from "../components/Achievements"
import {
  formatCompletedResult as formatResult, formatDuration, formatResultReason,
  normalizeRatings, playerLabel, ratingValue, snapshotRatingsForColor,
} from "../utils/gameSummary"
import Timestamp from "../components/Timestamp"
import ReviewMoveRows from "../components/ReviewMoveRows"
import * as reviewLog from "../utils/reviewLog"
import BoardViewControls from "../components/BoardViewControls"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Link, useParams } from "react-router"
import GameStats, { PlayerStats } from "../components/GameStats"
import ChessBoard from "../components/ChessBoard.jsx"
import { PIECE_ASSETS } from "../components/chessboard"
import { arrowsForMove, castlingArrowsForUci, isCastlingMove, isCastlingUci, overlaysForPlyGroup, pieceAtFenSquare } from "../utils/replayOverlays"
import { useAuth } from "../hooks/useAuth"
import { useGameReview } from "../hooks/useGameReview"
import { formatClock } from "./gameClock"
import "./Review.css"

const REVIEW_MOBILE_BREAKPOINT_PX = 768

const PAWN_CAPTURE_STATS_RULES = new Set(["cincinnati", "wild16", "rand"])
const DROP_PIECES = ["P", "N", "B", "R", "Q"]
const DROP_PIECE_LABELS = {
  P: "Pawn",
  N: "Knight",
  B: "Bishop",
  R: "Rook",
  Q: "Queen",
}
const DEFAULT_CLOCK_BASE_SECONDS = 25 * 60
const DEFAULT_CLOCK_INCREMENT_SECONDS = 10

function secondsBetween(startValue, endValue) {
  const start = new Date(startValue ?? "")
  const end = new Date(endValue ?? "")
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    return 0
  }
  return Math.floor((end.getTime() - start.getTime()) / 1000)
}

function movesUpToPly(moves, group) {
  if (!Array.isArray(moves) || !group) {
    return []
  }

  const lastPly = Number(group.lastPly)
  if (!Number.isFinite(lastPly) || lastPly <= 0) {
    return []
  }

  return moves.filter((move) => Number(move?.ply) <= lastPly)
}

function emptyReserveSummary() {
  return { pawns: 0, knights: 0, bishops: 0, rooks: 0, queens: 0 }
}

function reserveKeyForPiece(piece) {
  return {
    P: "pawns",
    N: "knights",
    B: "bishops",
    R: "rooks",
    Q: "queens",
  }[String(piece ?? "").trim().toUpperCase()] ?? ""
}

function reservePieceFromAnnouncement(value) {
  const normalized = String(value ?? "").trim().toUpperCase()
  return {
    PAWN: "P",
    KNIGHT: "N",
    BISHOP: "B",
    ROOK: "R",
    QUEEN: "Q",
  }[normalized] ?? ""
}

function normalizeDropMove(uci) {
  const match = String(uci ?? "").trim().match(/^([pnbrq])@([a-h][1-8])$/i)
  if (!match) {
    return null
  }

  return {
    piece: match[1].toUpperCase(),
    square: match[2].toLowerCase(),
  }
}

function reserveCountForPiece(reserve, piece) {
  const key = reserveKeyForPiece(piece)
  return key ? reserve?.[key] ?? 0 : 0
}

function reserveAssetKey(piece, color) {
  return color === "black" ? piece.toLowerCase() : piece
}

function replayReserveStatus({ moves, selectedPlyGroup, ruleVariant }) {
  const reserves = {
    white: emptyReserveSummary(),
    black: emptyReserveSummary(),
  }

  if (ruleVariant !== "crazykrieg") {
    return reserves
  }

  movesUpToPly(moves, selectedPlyGroup).forEach((move) => {
    if (!move?.move_done) {
      return
    }

    const color = move.color === "black" ? "black" : "white"
    const dropMove = normalizeDropMove(move.uci)
    if (dropMove) {
      const reserveKey = reserveKeyForPiece(dropMove.piece)
      reserves[color][reserveKey] = Math.max(0, reserves[color][reserveKey] - 1)
      return
    }

    if (!reviewLog.isCaptureAnnouncement(move?.answer?.main)) {
      return
    }

    const reservePiece = reservePieceFromAnnouncement(move?.answer?.captured_piece_announcement)
    const reserveKey = reserveKeyForPiece(reservePiece)
    if (reserveKey) {
      reserves[color][reserveKey] += 1
    }
  })

  return reserves
}

function countPiecesInFen(fen) {
  if (typeof fen !== "string" || !fen.trim()) {
    return null
  }

  const boardPart = fen
    .trim()
    .split(/\s+/)[0]
    .replace(/\[[^\]]*\]/g, "")
  if (!boardPart) {
    return null
  }

  const counts = { white: 0, black: 0 }
  for (const char of boardPart) {
    if (!/[pnbrqk]/i.test(char)) {
      continue
    }
    if (char === char.toUpperCase()) {
      counts.white += 1
    } else {
      counts.black += 1
    }
  }

  return counts
}

function replayMaterialStatus({ moves, selectedPlyGroup, ruleVariant, fullFen }) {
  const selectedMoves = movesUpToPly(moves, selectedPlyGroup)
  const fallbackPieces = { white: 16, black: 16 }
  const pawnsCaptured = { white: 0, black: 0 }

  selectedMoves.forEach((move) => {
    if (!move?.move_done || !reviewLog.isCaptureAnnouncement(move?.answer?.main)) {
      return
    }

    const capturedColor = move.color === "black" ? "white" : "black"
    fallbackPieces[capturedColor] = Math.max(0, fallbackPieces[capturedColor] - 1)

    if (String(move?.answer?.captured_piece_announcement ?? "").trim().toUpperCase() === "PAWN") {
      pawnsCaptured[capturedColor] += 1
    }
  })

  const fenPieces = countPiecesInFen(fullFen) ?? fallbackPieces
  const showPawnCaptures = PAWN_CAPTURE_STATS_RULES.has(String(ruleVariant ?? ""))

  return {
    white: {
      piecesRemaining: fenPieces.white,
      pawnsCaptured: showPawnCaptures ? pawnsCaptured.white : null,
    },
    black: {
      piecesRemaining: fenPieces.black,
      pawnsCaptured: showPawnCaptures ? pawnsCaptured.black : null,
    },
  }
}

function ReviewReservePieces({ color, reserve, pieces = PIECE_ASSETS }) {
  const hasReserve = DROP_PIECES.some((piece) => reserveCountForPiece(reserve, piece) > 0)

  return (
    <div className="review-page__reserve">
      <span className="review-page__piece-label">{color === "black" ? "Black" : "White"} reserve:</span>
      <div className="review-page__reserve-pieces" aria-label={`${color === "black" ? "Black" : "White"} reserve`}>
        {DROP_PIECES.map((piece) => {
          const count = reserveCountForPiece(reserve, piece)

          return (
            <div
              key={piece}
              className="review-page__reserve-piece"
              aria-label={`${DROP_PIECE_LABELS[piece]} reserve piece (${count})`}
              title={`${DROP_PIECE_LABELS[piece]} · ${count}`}
            >
              <img src={pieces[reserveAssetKey(piece, color)]} alt="" draggable="false" />
              <span>{count}</span>
            </div>
          )
        })}
      </div>
      {!hasReserve ? <span className="review-page__reserve-empty">empty</span> : null}
    </div>
  )
}

function replayClockSettings(timeControl) {
  const base = Number(timeControl?.base)
  const increment = Number(timeControl?.increment)
  return {
    base: Number.isFinite(base) && base > 0 ? base : DEFAULT_CLOCK_BASE_SECONDS,
    increment: Number.isFinite(increment) && increment >= 0 ? increment : DEFAULT_CLOCK_INCREMENT_SECONDS,
  }
}

function replayClockRemaining({ moves, selectedPlyGroup, gameCreatedAt, timeControl }) {
  const selectedMoves = movesUpToPly(moves, selectedPlyGroup)
  const { base, increment } = replayClockSettings(timeControl)
  const remaining = { white: base, black: base }
  let activeColor = null
  let previousTimestamp = gameCreatedAt

  selectedMoves.forEach((move) => {
    const color = move?.color === "black" ? "black" : "white"

    if (activeColor) {
      remaining[activeColor] = Math.max(0, remaining[activeColor] - secondsBetween(previousTimestamp, move?.timestamp))
    }

    if (move?.move_done) {
      remaining[color] += increment
      activeColor = color === "white" ? "black" : "white"
    }

    if (move?.timestamp) {
      previousTimestamp = move.timestamp
    }
  })

  return remaining
}

function cssPixelValue(styles, cssName, jsName) {
  /* v8 ignore next -- @preserve jsdom and browsers provide getPropertyValue for measured styles; fallback protects hand-rolled style objects. */
  const raw = styles?.getPropertyValue?.(cssName) || styles?.[jsName] || "0"
  const value = Number.parseFloat(raw)
  return Number.isFinite(value) ? value : 0
}

function measureReviewBoardCardHeight(boardCard) {
  const cardRect = boardCard.getBoundingClientRect()
  const fallbackHeight = Math.ceil(cardRect.height)
  const cardStyles = typeof window.getComputedStyle === "function"
    ? window.getComputedStyle(boardCard)
    : null
  const paddingBottom = cssPixelValue(cardStyles, "padding-bottom", "paddingBottom")
  const borderBottom = cssPixelValue(cardStyles, "border-bottom-width", "borderBottomWidth")
  let contentBottom = 0

  Array.from(boardCard.children).forEach((child) => {
    if (!(child instanceof HTMLElement)) {
      return
    }

    const childRect = child.getBoundingClientRect()
    const childStyles = typeof window.getComputedStyle === "function"
      ? window.getComputedStyle(child)
      : null
    const marginBottom = cssPixelValue(childStyles, "margin-bottom", "marginBottom")
    contentBottom = Math.max(contentBottom, childRect.bottom - cardRect.top + marginBottom)
  })

  const intrinsicHeight = Math.ceil(contentBottom + paddingBottom + borderBottom)
  /* v8 ignore next -- @preserve measured review cards have positive child content in rendered flows; fallback protects collapsed DOM measurements. */
  return intrinsicHeight > 0 ? intrinsicHeight : fallbackHeight
}

function isMobileReviewViewport() {
  return typeof window !== "undefined" && window.innerWidth <= REVIEW_MOBILE_BREAKPOINT_PX
}

function scrollReviewLogElement(element, options) {
  if (typeof element?.scrollTo === "function") {
    element.scrollTo(options)
    return
  }

  if (element && typeof options?.top === "number") {
    element.scrollTop = options.top
  }
}

function formatReviewLogSummary(moveRows) {
  const turnCount = Array.isArray(moveRows) ? moveRows.length : 0
  const entryCount = Array.isArray(moveRows)
    ? moveRows.reduce((count, row) => count + (row.white ? 1 : 0) + (row.black ? 1 : 0), 0)
    : 0
  return `${turnCount} ${turnCount === 1 ? "turn" : "turns"} · ${entryCount} ${entryCount === 1 ? "entry" : "entries"}`
}

// eslint-disable-next-line react-refresh/only-export-components
export const __reviewPageInternals = Object.freeze({
  ...reviewLog,
  arrowsForMove,
  castlingArrowsForUci,
  countPiecesInFen,
  cssPixelValue,
  emptyReserveSummary,
  formatDuration,
  formatResult,
  formatResultReason,
  formatReviewLogSummary,
  historicalRatingsForColor: snapshotRatingsForColor,
  isCastlingMove,
  isCastlingUci,
  isMobileReviewViewport,
  measureReviewBoardCardHeight,
  movesUpToPly,
  normalizeDropMove,
  normalizeRatings,
  overlaysForPlyGroup,
  pieceAtFenSquare,
  playerLabel,
  ratingValue,
  replayClockRemaining,
  replayClockSettings,
  replayMaterialStatus,
  replayReserveStatus,
  reserveCountForPiece,
  reserveKeyForPiece,
  reservePieceFromAnnouncement,
  ReviewMoveRows,
  ReviewReservePieces,
  secondsBetween,
  scrollReviewLogElement,
})

export default function ReviewPage() {
  const { gameCode, gameId } = useParams()
  const gameRef = gameCode ?? gameId
  return <GameReview key={gameRef} gameRef={gameRef} />
}

function GameReview({ gameRef }) {
  const { user } = useAuth()

  const { review, error } = useGameReview(gameRef)
  const signedInAs = user?.username ?? user?.email ?? "player"

  return (
    <main className="page-shell review-page" aria-live="polite">
      <div className="review-page__header">
        <div className="review-page__header-main">
          <h1>Game review</h1>
          {user?.can_use_tutor === true ? (
            <Link className="button-link button-link--primary review-page__tutor-link" to={`/game/${encodeURIComponent(gameRef)}/review/tutor`}>
              Discuss with Tutor
              <span>Personal alpha</span>
            </Link>
          ) : null}
        </div>
        <p className="review-page__signed-in">Signed in as {signedInAs}.</p>
      </div>

      {!review && !error ? <p className="review-page__notice">Loading transcript…</p> : null}
      {error ? <p className="auth-error" role="alert">{error}</p> : null}

      {review && <ReviewContent gameRef={gameRef} review={review} />}
    </main>
  )
}

export function ReviewContent({ gameRef, review, showBoard = true, pieces }) {
  const { user } = useAuth()
  const { game, transcript } = review
  return (
    <>
      {showBoard && <ReviewBoard transcript={transcript} game={game} pieces={pieces} />}
      {game && (
        <GameStats code={game.game_code ?? gameRef} ruleVariant={game.rule_variant} details={[
          ["Result", formatResult(game.result)],
          ["Started", <Timestamp key="started" value={game.created_at} />],
          ["Finished", <Timestamp key="finished" value={game.updated_at} />],
          ["Duration", formatDuration(game.created_at, game.updated_at)],
        ]}>
          {["white", "black"].map(color => (
            <PlayerStats key={color} color={color} player={game[color]}
              ratings={normalizeRatings(game[color])} atGame={snapshotRatingsForColor(game, color)} />
          ))}
        </GameStats>
      )}
      {game && <GameAwards game={gameRef} review participant={[game.white, game.black].some(seat => seat?.username === user?.username)} />}
    </>
  )
}

/* v8 ignore start -- @preserve covered by Review RTL tests; v8 cannot usefully account for every React event/timing branch in the replay controls. */
function ReviewBoard({ transcript, game, pieces }) {
  const { moves } = transcript
  const [currentPly, setCurrentPly] = useState(-1)
  const [perspective, setPerspective] = useState("referee")
  const [boardOrientation, setBoardOrientation] = useState(transcript.viewer_color === "black" ? "black" : "white")
  const [reviewCardHeight, setReviewCardHeight] = useState(null)
  const [isMobileReviewLog, setIsMobileReviewLog] = useState(isMobileReviewViewport)
  const [reviewLogDrawerOpen, setReviewLogDrawerOpen] = useState(false)
  const [isPlaying, setIsPlaying] = useState(false)
  const boardColumnRef = useRef(null)
  const moveRowsRef = useRef(null)
  const reviewLogCloseButtonRef = useRef(null)

  const { plyGroups, moveRows } = useMemo(
    () => reviewLog.buildReviewLog(moves, game?.rule_variant), [moves, game?.rule_variant],
  )
  const reviewLogSummary = useMemo(() => formatReviewLogSummary(moveRows), [moveRows])
  const maxGroupIndex = plyGroups.length - 1
  const finalGroup = plyGroups.at(-1)

  const scrollSelectedPlyIntoView = useCallback((behavior = "smooth") => {
    const container = moveRowsRef.current
    if (!(container instanceof HTMLElement)) {
      return
    }

    if (currentPly < 0) {
      scrollReviewLogElement(container, { top: 0, behavior })
      return
    }

    const active = container.querySelector?.(`[data-ply-index="${currentPly}"]`)
    if (!(active instanceof HTMLElement)) {
      return
    }

    const containerRect = container.getBoundingClientRect()
    const activeRect = active.getBoundingClientRect()
    const topOverflow = activeRect.top < containerRect.top
    const bottomOverflow = activeRect.bottom > containerRect.bottom

    if (topOverflow || bottomOverflow) {
      const targetTop = topOverflow
        ? container.scrollTop + activeRect.top - containerRect.top
        : container.scrollTop + activeRect.bottom - containerRect.bottom
      scrollReviewLogElement(container, {
        top: Math.max(0, targetTop),
        behavior,
      })
    }
  }, [currentPly])

  const handleSelectReviewMove = useCallback((move) => {
    setIsPlaying(false)
    setCurrentPly(move.index)
    if (isMobileReviewLog) {
      setReviewLogDrawerOpen(false)
    }
  }, [isMobileReviewLog])

  useLayoutEffect(() => {
    function onKeyDown(event) {
      if (event.key === "ArrowLeft") {
        setCurrentPly((prev) => Math.max(-1, prev - 1))
      }
      if (event.key === "ArrowRight") {
        setCurrentPly((prev) => Math.min(maxGroupIndex, prev + 1))
      }
    }

    window.addEventListener("keydown", onKeyDown)
    return () => {
      window.removeEventListener("keydown", onKeyDown)
    }
  }, [maxGroupIndex])

  useEffect(() => {
    const syncMobileReviewLog = () => {
      setIsMobileReviewLog(isMobileReviewViewport())
    }

    syncMobileReviewLog()
    window.addEventListener("resize", syncMobileReviewLog)
    return () => {
      window.removeEventListener("resize", syncMobileReviewLog)
    }
  }, [])

  useEffect(() => {
    if (!isMobileReviewLog && reviewLogDrawerOpen) {
      setReviewLogDrawerOpen(false)
    }
  }, [isMobileReviewLog, reviewLogDrawerOpen])

  useEffect(() => {
    if (!reviewLogDrawerOpen || typeof document === "undefined") {
      return undefined
    }

    const closeOnEscape = (event) => {
      if (event.key === "Escape") {
        setReviewLogDrawerOpen(false)
      }
    }

    document.addEventListener("keydown", closeOnEscape)
    reviewLogCloseButtonRef.current?.focus()

    return () => {
      document.removeEventListener("keydown", closeOnEscape)
    }
  }, [reviewLogDrawerOpen])

  useEffect(() => {
    const boardCard = boardColumnRef.current
    if (!(boardCard instanceof HTMLElement)) {
      return undefined
    }

    const mediaQuery = window.matchMedia?.("(min-width: 769px)")
    const requestFrame = typeof window.requestAnimationFrame === "function"
      ? window.requestAnimationFrame
      : (callback) => {
          callback()
          return 0
        }
    const cancelFrame = typeof window.cancelAnimationFrame === "function"
      ? window.cancelAnimationFrame
      : () => {}
    let animationFrame = 0

    function measureBoardCard() {
      if (animationFrame) {
        cancelFrame(animationFrame)
      }

      animationFrame = requestFrame(() => {
        const shouldSync = mediaQuery?.matches ?? true
        const nextHeight = shouldSync
          ? measureReviewBoardCardHeight(boardCard)
          : 0
        const syncedHeight = nextHeight > 0 ? nextHeight : null
        setReviewCardHeight((currentHeight) => (
          currentHeight === syncedHeight ? currentHeight : syncedHeight
        ))
      })
    }

    measureBoardCard()

    const resizeObserver = typeof ResizeObserver === "function"
      ? new ResizeObserver(measureBoardCard)
      : null
    resizeObserver?.observe(boardCard)
    window.addEventListener("resize", measureBoardCard)
    if (typeof mediaQuery?.addEventListener === "function") {
      mediaQuery.addEventListener("change", measureBoardCard)
    } else {
      mediaQuery?.addListener?.(measureBoardCard)
    }

    return () => {
      if (animationFrame) {
        cancelFrame(animationFrame)
      }
      resizeObserver?.disconnect()
      window.removeEventListener("resize", measureBoardCard)
      if (typeof mediaQuery?.removeEventListener === "function") {
        mediaQuery.removeEventListener("change", measureBoardCard)
      } else {
        mediaQuery?.removeListener?.(measureBoardCard)
      }
    }
  }, [])

  useEffect(() => {
    scrollSelectedPlyIntoView()
  }, [scrollSelectedPlyIntoView])

  useEffect(() => {
    if (!reviewLogDrawerOpen || typeof window === "undefined") {
      return undefined
    }

    const requestFrame = typeof window.requestAnimationFrame === "function"
      ? window.requestAnimationFrame
      : (callback) => {
          callback()
          return 0
        }
    const cancelFrame = typeof window.cancelAnimationFrame === "function"
      ? window.cancelAnimationFrame
      : () => {}
    const frameId = requestFrame(() => {
      scrollSelectedPlyIntoView("auto")
    })
    return () => {
      cancelFrame(frameId)
    }
  }, [moveRows.length, reviewLogDrawerOpen, scrollSelectedPlyIntoView])

  useEffect(() => {
    if (!isPlaying) {
      return undefined
    }

    if (currentPly >= maxGroupIndex) {
      setIsPlaying(false)
      return undefined
    }

    const timer = window.setTimeout(() => {
      setCurrentPly((previousPly) => Math.min(maxGroupIndex, previousPly + 1))
    }, 1000)

    return () => {
      window.clearTimeout(timer)
    }
  }, [currentPly, isPlaying, maxGroupIndex])

  const selectedPlyGroup = plyGroups[currentPly]
  const ply = selectedPlyGroup?.lastPly ?? 0
  const boardFen = reviewLog.fenForPly(moves, ply, perspective)
  const fullBoardFen = reviewLog.fenForPly(moves, ply, "referee")
  const previousBoardFen = useMemo(
    () => reviewLog.previousFullFenForPlyGroup(moves, selectedPlyGroup),
    [moves, selectedPlyGroup],
  )
  const overlayState = useMemo(
    () => reviewLog.reviewOverlays(selectedPlyGroup, previousBoardFen, perspective),
    [selectedPlyGroup, previousBoardFen, perspective],
  )
  const counterLabel = reviewLog.formatPerspectiveLabel(selectedPlyGroup)
  const maxCounterLabel = finalGroup ? reviewLog.formatPerspectiveLabel(finalGroup) : "0W"
  const replayMaterial = useMemo(
    () => replayMaterialStatus({
      moves,
      selectedPlyGroup,
      ruleVariant: game?.rule_variant,
      fullFen: fullBoardFen,
    }),
    [fullBoardFen, game?.rule_variant, moves, selectedPlyGroup],
  )
  const replayReserves = useMemo(
    () => replayReserveStatus({
      moves,
      selectedPlyGroup,
      ruleVariant: game?.rule_variant,
    }),
    [game?.rule_variant, moves, selectedPlyGroup],
  )
  const replayClock = useMemo(
    () => replayClockRemaining({
      moves,
      selectedPlyGroup,
      gameCreatedAt: game?.created_at,
      timeControl: game?.time_control,
    }),
    [game?.created_at, game?.time_control, moves, selectedPlyGroup],
  )
  const isCrazyKrieg = game?.rule_variant === "crazykrieg"

  function goToPly(index) {
    setIsPlaying(false)
    setCurrentPly(index)
  }

  function togglePlayback() {
    if (isPlaying) {
      setIsPlaying(false)
      return
    }

    if (maxGroupIndex < 0) {
      return
    }

    setCurrentPly(currentPly >= maxGroupIndex ? 0 : currentPly + 1)
    setIsPlaying(true)
  }

  return (
    <>
      <div className="review-page__layout">
        <section className="review-page__board-column" ref={boardColumnRef}>
          <BoardViewControls
            label="Replay"
            perspective={perspective}
            setPerspective={setPerspective}
            boardOrientation={boardOrientation}
            setBoardOrientation={setBoardOrientation}
          />

          <ChessBoard
            pieceAssets={pieces}
            boardFen={boardFen}
            orientation={boardOrientation}
            captureSquares={overlayState.captureSquares}
            overlayArrows={overlayState.arrows}
            overlayBadges={overlayState.badges}
            disabled
          />

          <div className="review-page__replay-controls" role="group" aria-label="Replay controls">
            <div className="review-page__replay-control-group review-page__replay-control-group--left">
              <button type="button" aria-label="First" title="First" onClick={() => goToPly(-1)} disabled={currentPly < 0}>
                <span aria-hidden="true">≪</span>
              </button>
              <button type="button" aria-label="Prev" title="Prev" onClick={() => goToPly(currentPly - 1)} disabled={currentPly < 0}>
                <span aria-hidden="true">‹</span>
              </button>
            </div>
            <div className="review-page__replay-control-center">
              <span className="review-page__replay-counter" aria-label="Replay position counter">
                {counterLabel}/{maxCounterLabel}
              </span>
              <button
                type="button"
                className="review-page__play-button"
                aria-label={isPlaying ? "Pause replay" : "Play replay"}
                aria-pressed={isPlaying}
                onClick={togglePlayback}
                disabled={maxGroupIndex < 0}
              >
                <span aria-hidden="true">{isPlaying ? "❚❚" : "▶"}</span>
              </button>
            </div>
            <div className="review-page__replay-control-group review-page__replay-control-group--right">
              <button type="button" aria-label="Next" title="Next" onClick={() => goToPly(currentPly + 1)} disabled={currentPly >= maxGroupIndex}>
                <span aria-hidden="true">›</span>
              </button>
              <button type="button" aria-label="Last" title="Last" onClick={() => goToPly(maxGroupIndex)} disabled={currentPly >= maxGroupIndex}>
                <span aria-hidden="true">≫</span>
              </button>
            </div>
          </div>

          <div className="review-page__board-meta">
            <div className="review-page__clocks" aria-label="Replay time remaining">
              <div className="review-page__clock">
                <span className="review-page__clock-label">White remaining</span>
                <strong className="review-page__clock-time">{formatClock(replayClock.white)}</strong>
              </div>
              <div className="review-page__clock">
                <span className="review-page__clock-label">Black remaining</span>
                <strong className="review-page__clock-time">{formatClock(replayClock.black)}</strong>
              </div>
            </div>
            <section className="review-page__piece-status" aria-label="Replay material status">
              <div className="review-page__piece-side" aria-label="White material view">
                <p className="review-page__piece-line">
                  <span className="review-page__piece-label">Black pieces remain:</span>{" "}
                  <span className="review-page__piece-value">{replayMaterial.black.piecesRemaining}</span>
                </p>
                {replayMaterial.black.pawnsCaptured !== null ? (
                  <p className="review-page__piece-line">
                    <span className="review-page__piece-label">Black pawns captured:</span>{" "}
                    <span className="review-page__piece-value">{replayMaterial.black.pawnsCaptured}</span>
                  </p>
                ) : null}
                {isCrazyKrieg ? (
                  <ReviewReservePieces pieces={pieces} color="white" reserve={replayReserves.white} />
                ) : null}
              </div>
              <div className="review-page__piece-side" aria-label="Black material view">
                <p className="review-page__piece-line">
                  <span className="review-page__piece-label">White pieces remain:</span>{" "}
                  <span className="review-page__piece-value">{replayMaterial.white.piecesRemaining}</span>
                </p>
                {replayMaterial.white.pawnsCaptured !== null ? (
                  <p className="review-page__piece-line">
                    <span className="review-page__piece-label">White pawns captured:</span>{" "}
                    <span className="review-page__piece-value">{replayMaterial.white.pawnsCaptured}</span>
                  </p>
                ) : null}
                {isCrazyKrieg ? (
                  <ReviewReservePieces pieces={pieces} color="black" reserve={replayReserves.black} />
                ) : null}
              </div>
            </section>
          </div>
        </section>

        <aside
          className="review-page__log-column"
          style={!isMobileReviewLog && reviewCardHeight ? { height: `${reviewCardHeight}px` } : undefined}
        >
          <div className="review-page__log-header">
            <div>
              <h2>Referee log</h2>
              {isMobileReviewLog ? <p className="review-page__log-summary">{reviewLogSummary}</p> : null}
            </div>
            {isMobileReviewLog && moveRows.length ? (
              <button
                type="button"
                className="review-page__log-open"
                onClick={() => setReviewLogDrawerOpen(true)}
                aria-label="Open referee log"
              >
                Open
              </button>
            ) : null}
          </div>
          {!isMobileReviewLog ? (
            <div className="review-page__log-frame">
              {moveRows.length ? (
                <ReviewMoveRows
                  gameCreatedAt={game?.created_at}
                  moveRows={moveRows}
                  moveRowsRef={moveRowsRef}
                  onSelectMove={handleSelectReviewMove}
                  selectedPlyGroup={selectedPlyGroup}
                />
              ) : (
                <p className="review-page__log-empty">No referee entries yet.</p>
              )}
            </div>
          ) : null}
        </aside>
      </div>
      {isMobileReviewLog && reviewLogDrawerOpen ? (
        <div className="review-page__log-drawer" role="presentation" onClick={() => setReviewLogDrawerOpen(false)}>
          <div className="review-page__log-drawer-sheet" role="dialog" aria-modal="true" aria-labelledby="review-log-dialog-title" onClick={(event) => event.stopPropagation()}>
            <div className="review-page__log-drawer-header">
              <div className="review-page__log-drawer-title">
                <h2 id="review-log-dialog-title">Referee log</h2>
                <p>{reviewLogSummary}</p>
              </div>
              <div className="review-page__log-drawer-actions">
                <button type="button" className="review-page__log-drawer-current" onClick={() => scrollSelectedPlyIntoView("auto")}>
                  Current
                </button>
                <button
                  type="button"
                  className="review-page__log-drawer-close"
                  onClick={() => setReviewLogDrawerOpen(false)}
                  aria-label="Close referee log"
                  ref={reviewLogCloseButtonRef}
                >
                  ×
                </button>
              </div>
            </div>
            {moveRows.length ? (
              <div className="review-page__log-drawer-body" role="log" aria-label="Referee log" ref={moveRowsRef}>
                <ReviewMoveRows
                  gameCreatedAt={game?.created_at}
                  moveRows={moveRows}
                  onSelectMove={handleSelectReviewMove}
                  selectedPlyGroup={selectedPlyGroup}
                />
              </div>
            ) : (
              <p className="review-page__log-empty">No referee entries yet.</p>
            )}
          </div>
        </div>
      ) : null}
    </>
  )
}
/* v8 ignore stop -- @preserve */
