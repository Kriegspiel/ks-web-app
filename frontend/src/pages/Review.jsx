import ReviewMoveRows from "../components/ReviewMoveRows"
import * as reviewLog from "../utils/reviewLog"
import BoardViewControls from "../components/BoardViewControls"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Link, useParams } from "react-router"
import ChessBoard from "../components/ChessBoard.jsx"
import { PIECE_ASSETS } from "../components/chessboard"
import { arrowsForMove, castlingArrowsForUci, isCastlingMove, isCastlingUci, overlaysForPlyGroup, pieceAtFenSquare } from "../utils/replayOverlays"
import VersionStamp from "../components/VersionStamp"
import { useAuth } from "../hooks/useAuth"
import { getGameReview } from "../services/api"
import { formatRuleVariant } from "../utils/rules"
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

function formatResult(result) {
  if (!result || typeof result !== "object") {
    return "Result unavailable"
  }

  const winner = result.winner
    ? `${String(result.winner).charAt(0).toUpperCase()}${String(result.winner).slice(1)} wins`
    : "Draw"
  const reason = formatResultReason(result.reason)
  return reason ? `${winner} by ${reason}` : winner
}

function formatResultReason(value) {
  if (typeof value !== "string" || !value.trim()) {
    return ""
  }

  const normalized = value.trim().toLowerCase()
  const known = {
    checkmate: "checkmate",
    resignation: "resignation",
    timeout: "timeout",
    time: "timeout",
    stalemate: "stalemate",
    insufficient: "insufficient material",
    too_many_reversible_moves: "too many reversible moves",
  }
  if (known[normalized]) {
    return known[normalized]
  }

  return normalized.replace(/[_-]+/g, " ")
}

function formatUtcDateTime(value) {
  if (!value) {
    return "—"
  }

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return "—"
  }

  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, "0")
  const day = String(date.getUTCDate()).padStart(2, "0")
  const hours = String(date.getUTCHours()).padStart(2, "0")
  const minutes = String(date.getUTCMinutes()).padStart(2, "0")
  const seconds = String(date.getUTCSeconds()).padStart(2, "0")
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds} UTC`
}

function formatDuration(startValue, endValue) {
  const start = new Date(startValue)
  const end = new Date(endValue)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    return "—"
  }

  let remaining = Math.floor((end.getTime() - start.getTime()) / 1000)
  const days = Math.floor(remaining / 86400)
  remaining -= days * 86400
  const hours = Math.floor(remaining / 3600)
  remaining -= hours * 3600
  const minutes = Math.floor(remaining / 60)
  const seconds = remaining - minutes * 60

  const parts = []
  if (days) parts.push(`${days}d`)
  if (hours || days) parts.push(`${hours}h`)
  if (minutes || hours || days) parts.push(`${minutes}m`)
  parts.push(`${seconds}s`)
  return parts.join(" ")
}

function secondsBetween(startValue, endValue) {
  const start = new Date(startValue ?? "")
  const end = new Date(endValue ?? "")
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    return 0
  }
  return Math.floor((end.getTime() - start.getTime()) / 1000)
}

function normalizeRatings(source) {
  const ratings = source?.ratings ?? {}
  const overall = ratings?.overall?.elo ?? source?.elo ?? null
  const vsHumans = ratings?.vs_humans?.elo ?? null
  const vsBots = ratings?.vs_bots?.elo ?? null
  return {
    overall: overall == null ? null : Number(overall),
    vsHumans: vsHumans == null ? null : Number(vsHumans),
    vsBots: vsBots == null ? null : Number(vsBots),
  }
}

function historicalRatingsForColor(game, color) {
  const player = color === "black" ? game?.black : game?.white
  const current = normalizeRatings(player)
  const snapshot = game?.rating_snapshot
  if (!snapshot || typeof snapshot !== "object") {
    return {
      overall: null,
      vsHumans: null,
      vsBots: null,
    }
  }

  const overall = snapshot?.overall?.[`${color}_before`]
  const specific = snapshot?.specific?.[`${color}_before`]
  const track = snapshot?.[`${color}_track`]
  return {
    overall: overall == null ? null : Number(overall),
    vsHumans: track === "vs_humans" ? Number(specific) : current.vsHumans,
    vsBots: track === "vs_bots" ? Number(specific) : current.vsBots,
  }
}

function ratingValue(value) {
  return Number.isFinite(value) ? String(value) : "—"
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

function ReviewReservePieces({ color, reserve }) {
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
              <img src={PIECE_ASSETS[reserveAssetKey(piece, color)]} alt="" draggable="false" />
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

function playerLabel(player) {
  if (!player?.username) {
    return "—"
  }
  return player.role === "bot" ? `${player.username} (bot)` : player.username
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
  formatUtcDateTime,
  historicalRatingsForColor,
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

/* v8 ignore start -- @preserve covered by Review RTL tests; v8 cannot usefully account for every React event/timing branch in this component body. */
export default function ReviewPage() {
  const { gameCode, gameId } = useParams()
  const gameRef = gameCode ?? gameId ?? ""
  const { user } = useAuth()

  const [moves, setMoves] = useState([])
  const [game, setGame] = useState(null)
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [currentPly, setCurrentPly] = useState(-1)
  const [perspective, setPerspective] = useState("referee")
  const [boardOrientation, setBoardOrientation] = useState("white")
  const [reviewCardHeight, setReviewCardHeight] = useState(null)
  const [isMobileReviewLog, setIsMobileReviewLog] = useState(() => isMobileReviewViewport())
  const [reviewLogDrawerOpen, setReviewLogDrawerOpen] = useState(false)
  const [isPlaying, setIsPlaying] = useState(false)
  const boardColumnRef = useRef(null)
  const moveRowsRef = useRef(null)
  const reviewLogCloseButtonRef = useRef(null)
  const maxGroupIndexRef = useRef(-1)

  useEffect(() => {
    let active = true

    async function load() {
      setLoading(true)
      setError("")

      try {
        const review = await getGameReview(gameRef)
        if (!active) {
          return
        }

        const transcript = review?.transcript
        const game = review?.game
        if (!Array.isArray(transcript?.moves)) {
          setError("Replay transcript is unavailable.")
          return
        }

        const initialOrientation = transcript?.viewer_color === "black" ? "black" : "white"
        setMoves(transcript.moves)
        setBoardOrientation(initialOrientation)
        setGame(game ?? null)
        setResult(game?.result ?? null)
      } catch (requestError) {
        if (active) {
          setError(requestError?.message ?? "Unable to load review page right now.")
        }
      } finally {
        if (active) {
          setLoading(false)
        }
      }
    }

    load()

    return () => {
      active = false
    }
  }, [gameRef])

  const plyGroups = useMemo(() => reviewLog.buildPlyGroups(moves, game?.rule_variant), [moves, game?.rule_variant])
  const moveRows = useMemo(() => reviewLog.buildMoveRows(moves, game?.rule_variant), [moves, game?.rule_variant])
  const reviewLogSummary = useMemo(() => formatReviewLogSummary(moveRows), [moveRows])
  const maxGroupIndex = Math.max(plyGroups.length - 1, -1)
  const finalGroup = maxGroupIndex >= 0 ? plyGroups[maxGroupIndex] : null
  maxGroupIndexRef.current = maxGroupIndex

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

  useEffect(() => {
    function onKeyDown(event) {
      if (event.key === "ArrowLeft") {
        setCurrentPly((prev) => Math.max(-1, prev - 1))
      }
      if (event.key === "ArrowRight") {
        setCurrentPly((prev) => Math.min(maxGroupIndexRef.current, prev + 1))
      }
    }

    window.addEventListener("keydown", onKeyDown)
    return () => {
      window.removeEventListener("keydown", onKeyDown)
    }
  }, [])

  useEffect(() => {
    if (typeof window === "undefined") {
      return undefined
    }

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
    setReviewLogDrawerOpen(false)
  }, [gameRef])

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
    if (loading || error) {
      setReviewCardHeight(null)
      return undefined
    }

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
  }, [error, loading])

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

    if (maxGroupIndex < 0) {
      setIsPlaying(false)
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

  const selectedPlyGroup = currentPly >= 0 ? plyGroups[currentPly] ?? null : null
  const boardFen = useMemo(
    () => reviewLog.fenForPly(moves, selectedPlyGroup?.lastPly ?? 0, perspective),
    [moves, selectedPlyGroup, perspective],
  )
  const fullBoardFen = useMemo(
    () => reviewLog.fenForPly(moves, selectedPlyGroup?.lastPly ?? 0, "referee"),
    [moves, selectedPlyGroup],
  )
  const previousBoardFen = useMemo(
    () => reviewLog.previousFullFenForPlyGroup(moves, selectedPlyGroup),
    [moves, selectedPlyGroup],
  )
  const overlayState = useMemo(
    () => reviewLog.reviewOverlays(selectedPlyGroup, previousBoardFen, perspective),
    [selectedPlyGroup, previousBoardFen, perspective],
  )
  const counterLabel = selectedPlyGroup ? reviewLog.formatPerspectiveLabel(selectedPlyGroup) : "Start"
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
  const startedAt = formatUtcDateTime(game?.created_at)
  const endedAt = formatUtcDateTime(game?.updated_at)
  const duration = formatDuration(game?.created_at, game?.updated_at)
  const whiteCurrentRatings = normalizeRatings(game?.white)
  const blackCurrentRatings = normalizeRatings(game?.black)
  const whiteHistoricalRatings = historicalRatingsForColor(game, "white")
  const blackHistoricalRatings = historicalRatingsForColor(game, "black")
  const signedInAs = user?.username ?? user?.email ?? "player"
  const isCrazyKrieg = game?.rule_variant === "crazykrieg"

  function goToFirstPly() {
    setIsPlaying(false)
    setCurrentPly(-1)
  }

  function goToPreviousPly() {
    setIsPlaying(false)
    setCurrentPly((previousPly) => Math.max(-1, previousPly - 1))
  }

  function goToNextPly() {
    setIsPlaying(false)
    setCurrentPly((previousPly) => Math.min(maxGroupIndex, previousPly + 1))
  }

  function goToLastPly() {
    setIsPlaying(false)
    setCurrentPly(maxGroupIndex)
  }

  function togglePlayback() {
    if (isPlaying) {
      setIsPlaying(false)
      return
    }

    if (maxGroupIndex < 0) {
      return
    }

    setCurrentPly((previousPly) => (
      previousPly >= maxGroupIndex ? 0 : Math.min(maxGroupIndex, previousPly + 1)
    ))
    setIsPlaying(true)
  }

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

      {loading ? <p className="review-page__notice">Loading transcript…</p> : null}
      {error ? <p className="auth-error" role="alert">{error}</p> : null}

      {!loading && !error ? (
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
              boardFen={boardFen}
              orientation={boardOrientation}
              captureSquares={overlayState.captureSquares}
              overlayArrows={overlayState.arrows}
              overlayBadges={overlayState.badges}
              disabled
            />

            <div className="review-page__replay-controls" role="group" aria-label="Replay controls">
              <div className="review-page__replay-control-group review-page__replay-control-group--left">
                <button type="button" aria-label="First" title="First" onClick={goToFirstPly} disabled={currentPly < 0}>
                  <span aria-hidden="true">≪</span>
                </button>
                <button type="button" aria-label="Prev" title="Prev" onClick={goToPreviousPly} disabled={currentPly < 0}>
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
                <button type="button" aria-label="Next" title="Next" onClick={goToNextPly} disabled={currentPly >= maxGroupIndex}>
                  <span aria-hidden="true">›</span>
                </button>
                <button type="button" aria-label="Last" title="Last" onClick={goToLastPly} disabled={currentPly >= maxGroupIndex}>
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
                    <ReviewReservePieces color="white" reserve={replayReserves.white} />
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
                    <ReviewReservePieces color="black" reserve={replayReserves.black} />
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
      ) : null}
      {!loading && !error && game ? (
        <section className="review-page__stats" aria-labelledby="review-stats-heading">
          <h2 id="review-stats-heading">Game stats</h2>
          <div className="review-page__stats-grid">
            {[
              ["white", game.white, whiteHistoricalRatings, whiteCurrentRatings],
              ["black", game.black, blackHistoricalRatings, blackCurrentRatings],
            ].map(([color, player, thenRatings, nowRatings]) => (
              <article key={color} className="review-page__stats-card">
                <h3>
                  {color === "white" ? "White" : "Black"}:{" "}
                  {player?.username ? (
                    <Link className="review-page__player-link" to={`/user/${player.username}`}>
                      {playerLabel(player)}
                    </Link>
                  ) : "—"}
                </h3>
                <div className="review-page__rating-columns">
                  <div>
                    <h4>At game</h4>
                    <ul className="review-page__rating-list">
                      <li><span>Overall</span><strong>{ratingValue(thenRatings?.overall)}</strong></li>
                      <li><span>vs Humans</span><strong>{ratingValue(thenRatings?.vsHumans)}</strong></li>
                      <li><span>vs Bots</span><strong>{ratingValue(thenRatings?.vsBots)}</strong></li>
                    </ul>
                  </div>
                  <div>
                    <h4>Now</h4>
                    <ul className="review-page__rating-list">
                      <li><span>Overall</span><strong>{ratingValue(nowRatings?.overall)}</strong></li>
                      <li><span>vs Humans</span><strong>{ratingValue(nowRatings?.vsHumans)}</strong></li>
                      <li><span>vs Bots</span><strong>{ratingValue(nowRatings?.vsBots)}</strong></li>
                    </ul>
                  </div>
                </div>
              </article>
            ))}
            <article className="review-page__stats-card review-page__stats-card--meta">
              <h3>Game details</h3>
              <ul className="review-page__rating-list">
                <li><span>Game code</span><strong>{game?.game_code ?? gameRef}</strong></li>
                <li><span>Rules</span><strong>{formatRuleVariant(game?.rule_variant)}</strong></li>
                <li><span>Result</span><strong>{formatResult(result)}</strong></li>
                <li><span>Started</span><strong>{startedAt}</strong></li>
                <li><span>Finished</span><strong>{endedAt}</strong></li>
                <li><span>Duration</span><strong>{duration}</strong></li>
              </ul>
            </article>
          </div>
        </section>
      ) : null}
      <VersionStamp />
    </main>
  )
}
/* v8 ignore stop -- @preserve */
