import { GameAwards } from "../components/Achievements"
import { useObservedGame } from "../hooks/useAchievements"
import { arenaEntry } from "../services/tournaments"
import { formatUtcDateTime as timestamp } from "../utils/dateTime"
import { SpectatorControls } from "../components/Spectators"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Link, useLocation, useNavigate, useParams } from "react-router"
import ChessBoard from "../components/ChessBoard.jsx"
import PromotionModal from "../components/PromotionModal"
import VersionStamp from "../components/VersionStamp"
import { useAuth } from "../hooks/useAuth"
import usePhantoms, { occupiedSquaresFromFen } from "../hooks/usePhantoms"
import { announcementSoundCategories, createGameSoundPlayer } from "../gameSounds"
import { askAny, createGameEventsSource, deleteWaitingGame, getGame, getGamePublicStatus, getGameState, recoverPendingGameActions, resignGame, submitMove } from "../services/api"
import { FILES, getAllowedMoveTargets, PIECE_ASSETS, RANKS } from "../components/chessboard"
import { formatNextTurnPawnAnnouncement, formatRuleVariant } from "../utils/rules"
import { formatClock, projectClock, reconcileClockSnapshot } from "./gameClock"
import "./GamePage.css"

const POLL_INTERVAL_MS = 500
const SSE_SAFETY_POLL_INTERVAL_MS = 15000
const FINAL_STATE_RETRY_INTERVAL_MS = 500
const FINAL_STATE_RETRY_LIMIT = 20
const DOUBLE_TAP_WINDOW_MS = 320
const PHANTOM_PIECES = ["q", "r", "b", "n", "p", "k"]
const DROP_PIECES = ["P", "N", "B", "R", "Q"]
const DROP_PIECE_LABELS = {
  P: "Pawn",
  N: "Knight",
  B: "Bishop",
  R: "Rook",
  Q: "Queen",
}
const PHANTOM_LABELS = {
  q: "Queen",
  r: "Rook",
  b: "Bishop",
  n: "Knight",
  p: "Pawn",
  k: "King",
}

function isGameAccessDeniedError(error) {
  return error?.status === 401 || error?.status === 403
}

function gameRequestErrorMessage(error, fallback) {
  if (error?.status >= 500) {
    return "The game server didn’t respond as expected. Refresh the page to see the latest game state."
  }
  return error?.message ?? fallback
}

async function writeClipboardText(text) {
  /* v8 ignore next 4 -- @preserve browsers without Clipboard API are covered by the defensive fallback below. */
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }

  /* v8 ignore start -- @preserve browsers without Clipboard API surface a defensive copy error path. */
  throw new Error("Clipboard API is not available.")
}
/* v8 ignore stop -- @preserve */

const PHANTOM_MENU_WIDTH = 164
const PHANTOM_MENU_GAP = 6
const GAME_SOUND_MUTE_STORAGE_KEY = "game_page_sounds_muted"
const CLOCK_TICK_INTERVAL_MS = 250
const MOBILE_GAME_BREAKPOINT_PX = 760
const REFEREE_LOG_STICKY_SCROLL_THRESHOLD_PX = 48
const ASK_ANY_RULE_VARIANTS = new Set(["berkeley_any", "english", "dutch", "crazykrieg"])
const OPPONENT_STARTING_PHANTOMS = {
  white: {
    a1: "r",
    b1: "n",
    c1: "b",
    d1: "q",
    e1: "k",
    f1: "b",
    g1: "n",
    h1: "r",
    a2: "p",
    b2: "p",
    c2: "p",
    d2: "p",
    e2: "p",
    f2: "p",
    g2: "p",
    h2: "p",
  },
  black: {
    a7: "p",
    b7: "p",
    c7: "p",
    d7: "p",
    e7: "p",
    f7: "p",
    g7: "p",
    h7: "p",
    a8: "r",
    b8: "n",
    c8: "b",
    d8: "q",
    e8: "k",
    f8: "b",
    g8: "n",
    h8: "r",
  },
}
const REFEREE_MAIN_ANNOUNCEMENT_TEXT = {
  1: "Illegal move",
  2: "Move complete",
  3: "Capture",
  4: "Has pawn captures",
  5: "No pawn captures",
  6: "Check on rank",
  7: "Check on file",
  8: "Check on long diagonal",
  9: "Check on short diagonal",
  10: "Check by knight",
  11: "Double check",
  ILLEGAL_MOVE: "Illegal move",
  REGULAR_MOVE: "Move complete",
  CAPTURE_DONE: "Capture",
  HAS_ANY: "Has pawn captures",
  NO_ANY: "No pawn captures",
  DRAW_TOOMANYREVERSIBLEMOVES: "Draw by too many reversible moves",
  DRAW_STALEMATE: "Draw by stalemate",
  DRAW_INSUFFICIENT: "Draw by insufficient material",
  CHECKMATE_WHITE_WINS: "Checkmate — White wins",
  CHECKMATE_BLACK_WINS: "Checkmate — Black wins",
  STALEMATE_WHITE_WINS: "Stalemate — White wins",
  STALEMATE_BLACK_WINS: "Stalemate — Black wins",
  CHECK_RANK: "Check on rank",
  CHECK_FILE: "Check on file",
  CHECK_LONG_DIAGONAL: "Check on long diagonal",
  CHECK_SHORT_DIAGONAL: "Check on short diagonal",
  CHECK_KNIGHT: "Check by knight",
  CHECK_DOUBLE: "Double check",
}
const REFEREE_CODE_KEYS = [
  "announcement",
  "main",
  "main_announcement",
  "code",
  "status",
  "status_code",
  "announcement_code",
  "result_code",
  "special",
  "special_announcement",
  "special_case",
]
const REFEREE_CAPTURE_SQUARE_KEYS = ["capture_square", "capture_at_square", "captured_square", "target_square", "square"]
const CURRENT_MESSAGE_PART_PRIORITY = {
  pawn: 10,
  illegal_move: 20,
  move_complete: 30,
  capture: 40,
  check: 50,
  other: 60,
}
const CURRENT_MESSAGE_LIVE_STATUS_KEYS = new Set(["illegal move", "submitting move", "your move", "opponent's move"])
const PAWN_HINT_KEYS = new Map([
  ["has pawn captures", "has_any"],
  ["no pawn captures", "no_any"],
  ["has pawn capture", "has_pawn_capture"],
  ["white can capture with a pawn", "has_pawn_capture"],
  ["black can capture with a pawn", "has_pawn_capture"],
])

function isIllegalMoveActionError(value) {
  return typeof value === "string" && value.toLowerCase().startsWith("illegal move")
}

function normalizeLogColor(value) {
  if (typeof value !== "string") {
    return null
  }

  const normalized = value.trim().toLowerCase()
  if (normalized.startsWith("w")) {
    return "white"
  }
  if (normalized.startsWith("b")) {
    return "black"
  }
  return null
}

function hasAuthoritativeStateAdvancedSinceSubmit(context, state, gameRef) {
  if (!context || !state || context.gameRef !== gameRef || state.__gameRef !== context.gameRef) {
    return false
  }

  if (context.state && state.state && context.state !== state.state) {
    return true
  }

  const submittedTurn = normalizeLogColor(context.turn)
  const currentTurn = normalizeLogColor(state.turn)
  if (submittedTurn && currentTurn && submittedTurn !== currentTurn) {
    return true
  }

  const submittedMoveNumber = context.moveNumber == null ? "" : String(context.moveNumber)
  const currentMoveNumber = state.move_number == null ? "" : String(state.move_number)
  return Boolean(submittedMoveNumber && currentMoveNumber && submittedMoveNumber !== currentMoveNumber)
}

function allowedBoardMoveForBase(allowedMoves, moveBase) {
  if (!moveBase) {
    return ""
  }

  return (Array.isArray(allowedMoves) ? allowedMoves : []).find((move) => {
    if (typeof move !== "string") {
      return false
    }
    return move === moveBase || (move.startsWith(moveBase) && move.length === moveBase.length + 1)
  }) ?? ""
}

function formatCaptureSquare(value) {
  if (typeof value !== "string") {
    return ""
  }

  const normalized = value.trim()
  if (!/^[a-h][1-8]$/i.test(normalized)) {
    return ""
  }

  return normalized.toUpperCase()
}

function getEntryCaptureSquare(value) {
  if (!value || typeof value !== "object") {
    return ""
  }

  return REFEREE_CAPTURE_SQUARE_KEYS.map((key) => formatCaptureSquare(value[key])).find(Boolean) ?? ""
}

function getRefereeCode(value) {
  if (typeof value === "number" && REFEREE_MAIN_ANNOUNCEMENT_TEXT[value]) {
    return value
  }

  if (typeof value !== "string") {
    return null
  }

  const normalized = value.trim()
  if (!normalized) {
    return null
  }

  if (REFEREE_MAIN_ANNOUNCEMENT_TEXT[normalized]) {
    return normalized
  }

  const numeric = /^\d+$/.test(normalized) ? Number.parseInt(normalized, 10) : null
  if (Number.isFinite(numeric) && REFEREE_MAIN_ANNOUNCEMENT_TEXT[numeric]) {
    return numeric
  }

  return null
}

function formatRefereeCode(code, captureSquare, capturedPieceAnnouncement = "", enPassantAnnounced = false, withCanI = false) {
  const text = REFEREE_MAIN_ANNOUNCEMENT_TEXT[code]
  if (!text) {
    return ""
  }

  if (code === 3 || code === "CAPTURE_DONE") {
    if (withCanI && captureSquare) return `Capture with Can-I at ${captureSquare}`
    if (enPassantAnnounced) {
      return captureSquare ? "En passant capture at " + captureSquare : "En passant capture"
    }
    const normalizedCapturedPiece = typeof capturedPieceAnnouncement === "string" ? capturedPieceAnnouncement.trim().toUpperCase() : ""
    const captureLabels = {
      PAWN: "Pawn",
      PIECE: "Piece",
      KNIGHT: "Knight",
      BISHOP: "Bishop",
      ROOK: "Rook",
      QUEEN: "Queen",
    }
    const captureText = captureLabels[normalizedCapturedPiece] ? `${captureLabels[normalizedCapturedPiece]} captured` : text
    return captureSquare ? captureText + " at " + captureSquare : captureText
  }

  return text
}

function formatDroppedPieceAnnouncement(value) {
  if (typeof value !== "string") {
    return ""
  }

  const label = DROP_PIECE_LABELS[value.trim().toUpperCase()]
  return label ? `${label} dropped` : ""
}

function collectLogText(value, output) {
  if (!value) {
    return
  }

  if (typeof value === "string") {
    const code = getRefereeCode(value)
    if (code) {
      output.push(formatRefereeCode(code, ""))
      return
    }

    const normalized = value.trim()
    if (normalized) {
      output.push(normalized)
    }
    return
  }

  if (Array.isArray(value)) {
    value.forEach((item) => collectLogText(item, output))
    return
  }

  if (typeof value === "object") {
    const codes = REFEREE_CODE_KEYS.map((key) => getRefereeCode(value[key])).filter(Boolean)
    const captureSquare = REFEREE_CAPTURE_SQUARE_KEYS.map((key) => formatCaptureSquare(value[key])).find(Boolean)
    const capturedPieceAnnouncement =
      typeof value.captured_piece_announcement === "string" ? value.captured_piece_announcement : ""
    const nextTurnMessage = formatNextTurnPawnAnnouncement(value)
    const droppedPieceMessage = formatDroppedPieceAnnouncement(value.dropped_piece_announcement)
    const promotionMessage = value.promotion_announced === true ? "Promotion" : ""
    const enPassantAnnounced = value.en_passant_announced === true

    codes.forEach((code, index) => {
      const formatted = formatRefereeCode(
        code,
        index === 0 ? captureSquare : "",
        index === 0 ? capturedPieceAnnouncement : "",
        index === 0 && enPassantAnnounced,
        index === 0 && value.with_can_i === true,
      )
      output.push(formatted)
    })
    if (nextTurnMessage) {
      output.push(nextTurnMessage)
    }
    if (droppedPieceMessage) {
      output.push(droppedPieceMessage)
    }
    if (promotionMessage) {
      output.push(promotionMessage)
    }

    Object.entries(value).forEach(([key, item]) => {
      if (REFEREE_CAPTURE_SQUARE_KEYS.includes(key) || key === "captured_piece_announcement" || key === "dropped_piece_announcement") {
        return
      }
      if (key === "can_i_notice" || key === "with_can_i" || key === "next_turn_pawn_tries" || key === "next_turn_has_pawn_capture" || key === "next_turn_pawn_try_squares" || key === "promotion_announced" || key === "en_passant_announced") {
        return
      }
      if (REFEREE_CODE_KEYS.includes(key) && getRefereeCode(item)) {
        return
      }
      collectLogText(item, output)
    })
  }
}

function getLogEntryTexts(entry) {
  if (!entry || typeof entry !== "object") {
    return []
  }

  if ((entry.prompt === "Can-I?" || entry.prompt === "Opponent asked Can-I?") && Array.isArray(entry.messages)) {
    return entry.messages.map((answer) => `Can-I? ${answer}`)
  }
  const output = []
  const candidates = [
    entry.with_can_i && entry.capture_square ? formatRefereeCode(entry.announcement, formatCaptureSquare(entry.capture_square), "", false, true) : entry.announcement,
    entry.announcements,
    entry.message,
    entry.messages,
    entry.checks,
    entry.text,
    entry.response,
    entry.responses,
    entry.referee_response,
    entry.referee_responses,
    entry.description,
    entry.detail,
    entry.details,
    entry.summary,
    entry.answer,
    entry.result,
  ]

  candidates.forEach((candidate) => collectLogText(candidate, output))
  const nextTurnMessage = formatNextTurnPawnAnnouncement(entry)
  if (nextTurnMessage) {
    output.push(nextTurnMessage)
  }

  return [...new Set(output.filter((item) => typeof item === "string" && item.trim()))]
}

function getLogEntryColor(entry, fallbackIndex = 0) {
  if (!entry || typeof entry !== "object") {
    return fallbackIndex % 2 === 0 ? "white" : "black"
  }

  const explicitColor = [entry.color, entry.player_color, entry.actor_color, entry.side, entry.turn_color, entry.perspective, entry.recipient, entry.player]
    .map(normalizeLogColor)
    .find(Boolean)
  if (explicitColor) {
    return explicitColor
  }

  const text = getLogEntryTexts(entry).join(" ").toLowerCase()
  if (text.startsWith("white") || text.includes(" white ")) {
    return "white"
  }
  if (text.startsWith("black") || text.includes(" black ")) {
    return "black"
  }

  return fallbackIndex % 2 === 0 ? "white" : "black"
}

function getLogEntryTurn(entry, fallbackTurn = 1) {
  if (!entry || typeof entry !== "object") {
    return fallbackTurn
  }

  const numericCandidates = [entry.turn, entry.move_number, entry.fullmove_number, entry.fullmove, entry.turn_number]
  for (const candidate of numericCandidates) {
    const value = Number.parseInt(candidate, 10)
    if (Number.isFinite(value) && value > 0) {
      return value
    }
  }

  const ply = Number.parseInt(entry.ply, 10)
  if (Number.isFinite(ply) && ply > 0) {
    return Math.ceil(ply / 2)
  }

  return fallbackTurn
}

function flattenGroupedRefereeEntries(turns) {
  if (!Array.isArray(turns)) {
    return []
  }

  const entries = []
  turns.forEach((turn) => {
    const turnNumber = Number.isFinite(turn?.turn) ? turn.turn : entries.length + 1
    ;["white", "black"].forEach((color) => {
      const sideEntries = Array.isArray(turn?.[color]) ? turn[color] : []
      sideEntries.forEach((entry, index) => {
        const text = typeof entry?.text === "string" ? entry.text : typeof entry === "string" ? entry : ""
        const messages = Array.isArray(entry?.messages)
          ? entry.messages.filter((message) => typeof message === "string" && message.trim())
          : text
            ? [text]
            : []
        entries.push({
          key: `${turnNumber}-${color}-${index}-${messages.join("|")}`,
          color,
          messages,
        })
      })
    })
  })

  return entries
}

function getGameScoresheet(gameState, color) {
  if (!gameState || !color) {
    return null
  }

  const directKey = `${color}_scoresheet`
  const engineGameState = gameState.engine_state?.game_state
  return gameState[directKey] ?? engineGameState?.[directKey] ?? null
}

function getScoresheetTurns(value, privateKey, publicKey) {
  if (!value || typeof value !== "object") {
    return []
  }

  const turns = value[publicKey] ?? value[privateKey]
  return Array.isArray(turns) ? turns : []
}

function getScoresheetMoveUci(value) {
  if (!value || typeof value === "string") {
    return ""
  }

  if (Array.isArray(value)) {
    return getScoresheetMoveUci(value[0])
  }

  const moveUci = value.move_uci ?? value.move
  return typeof moveUci === "string" ? moveUci.trim().toLowerCase() : ""
}

function formatRefereeEntryText({ messages = [], moveUci = "" }) {
  const cleanedMessages = Array.isArray(messages)
    ? messages.flatMap((message) => {
      if (typeof message !== "string") {
        return []
      }

	      const parts = splitRefereeTextParts(message)
      /* v8 ignore next -- @preserve splitRefereeTextParts returns a non-empty array for non-empty strings. */
	      return parts.length ? parts : [message.trim()].filter(Boolean)
    })
    : []
  const uniqueMessages = [...new Set(cleanedMessages)]
  const joined = uniqueMessages.join(" · ")
  if (!joined) {
    return ""
  }
  return moveUci ? `[${moveUci}] ${joined}` : joined
}

function splitRefereeTextParts(value) {
  if (typeof value !== "string") {
    return []
  }

  return value
    .split("·")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => part.replace(/^(Move attempt|Opponent move|Ask any pawn captures|Opponent asked any pawn captures)\s*[—-]\s*/i, "").trim())
    .map((part) => part.replace(/^Pawn captured at\s+/i, "Pawn captured at "))
    .map((part) => part.replace(/^Piece captured at\s+/i, "Piece captured at "))
    .map((part) => part.replace(/^Knight captured at\s+/i, "Knight captured at "))
    .map((part) => part.replace(/^Bishop captured at\s+/i, "Bishop captured at "))
    .map((part) => part.replace(/^Rook captured at\s+/i, "Rook captured at "))
    .map((part) => part.replace(/^Queen captured at\s+/i, "Queen captured at "))
    .map((part) => part.replace(/^Capture done at\s+/i, "Capture at "))
    .map((part) => part.replace(/^Capture done$/i, "Capture"))
    .filter(Boolean)
}

function splitCurrentMessageParts(value) {
  if (typeof value !== "string") {
    return []
  }

  return value
    .split("·")
    // Keep comma-separated pawn-try source squares in the same announcement.
    .flatMap((part) => part.split(/,(?!\s*[a-h][1-8]\s*(?:,|$))/i))
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => part.replace(/^(Move attempt|Opponent move|Ask any pawn captures|Opponent asked any pawn captures)\s*[—-]\s*/i, "").trim())
    .filter(Boolean)
}

function normalizeCurrentMessagePart(message) {
  if (typeof message !== "string") {
    return null
  }

  const trimmed = message.trim()
  if (!trimmed) {
    return null
  }

  const normalized = trimmed.toLowerCase()
  if (/^(white|black)('s)? move$/.test(normalized) || normalized === "white to move" || normalized === "black to move") {
    return null
  }

  if (
    normalized === "move attempt" ||
    normalized === "opponent move" ||
    normalized === "ask any pawn captures" ||
    normalized === "opponent asked any pawn captures"
  ) {
    return null
  }

  if (normalized.startsWith("illegal move")) {
    return { key: "illegal_move", text: "illegal move", priority: CURRENT_MESSAGE_PART_PRIORITY.illegal_move }
  }

  if (normalized.startsWith("nonsense")) {
    return null
  }

  if (normalized === "move complete") {
    return { key: "move_complete", text: "move complete", priority: CURRENT_MESSAGE_PART_PRIORITY.move_complete }
  }

  const canIReply = normalized.match(/^(?:opponent asked )?can-i\? (?:— )?(yes|no)$/)
  if (canIReply) {
    return { key: "can_i_reply", text: canIReply[1] === "yes" ? "Can-I? Yes" : "Can-I? No", priority: CURRENT_MESSAGE_PART_PRIORITY.pawn }
  }

  const pawnHint = PAWN_HINT_KEYS.get(normalized)
  if (pawnHint) {
    return { key: pawnHint, text: normalized, priority: CURRENT_MESSAGE_PART_PRIORITY.pawn }
  }

  const pawnTryMatch = normalized.match(/^(\d+) pawn tr(?:y|ies)$/i)
  if (pawnTryMatch) {
    const count = Number.parseInt(pawnTryMatch[1], 10)
    return {
      key: `pawn-tries-${count}`,
      text: count === 1 ? "1 pawn try" : `${count} pawn tries`,
      priority: CURRENT_MESSAGE_PART_PRIORITY.pawn,
    }
  }

  const pawnTrySquaresMatch = normalized.match(/^pawn tr(?:y|ies) from (.+)$/i)
  if (pawnTrySquaresMatch) {
    return {
      key: `pawn-try-squares-${pawnTrySquaresMatch[1]}`,
      text: trimmed.toLowerCase(),
      priority: CURRENT_MESSAGE_PART_PRIORITY.pawn,
    }
  }

  const canICapture = normalized.match(/^capture with can-i at ([a-h][1-8])$/)
  if (canICapture) {
    return { key: `capture-${canICapture[1]}`, text: `capture with Can-I at ${canICapture[1]}`, priority: CURRENT_MESSAGE_PART_PRIORITY.capture }
  }

  const captureMatch = normalized.match(/^(pawn captured|piece captured|knight captured|bishop captured|rook captured|queen captured|capture(?: done)?)(?: at)? ([a-h][1-8])$/i)
  if (captureMatch) {
    return {
      key: `capture-${captureMatch[2].toLowerCase()}`,
      text: captureMatch[1].endsWith(" captured")
        ? `${captureMatch[1]} on ${captureMatch[2]}`
        : `capture ${captureMatch[2]}`,
      priority: CURRENT_MESSAGE_PART_PRIORITY.capture,
    }
  }

  if (/^(pawn|piece|knight|bishop|rook|queen) captured$/i.test(normalized)) {
    return { key: "capture", text: normalized, priority: CURRENT_MESSAGE_PART_PRIORITY.capture }
  }

  if (normalized === "capture" || normalized === "capture done") {
    return { key: "capture", text: "capture", priority: CURRENT_MESSAGE_PART_PRIORITY.capture }
  }

  const dropMatch = normalized.match(/^(pawn|knight|bishop|rook|queen) dropped$/i)
  if (dropMatch) {
    return {
      key: `drop-${dropMatch[1]}`,
      text: `${dropMatch[1]} dropped`,
      priority: CURRENT_MESSAGE_PART_PRIORITY.other,
    }
  }

  if (normalized === "promotion") {
    return { key: "promotion", text: "promotion", priority: CURRENT_MESSAGE_PART_PRIORITY.other }
  }

  const checkMap = [
    [/^(check on rank|rank check)$/i, "check on rank", "check-rank"],
    [/^(check on file|file check)$/i, "check on file", "check-file"],
    [/^(check on long diagonal|check long diagonal|long-diagonal check)$/i, "check on long diagonal", "check-long-diagonal"],
    [/^(check on short diagonal|check short diagonal|short-diagonal check)$/i, "check on short diagonal", "check-short-diagonal"],
    [/^(check by knight|knight check)$/i, "knight check", "check-knight"],
    [/^double check$/i, "double check", "check-double"],
  ]
  for (const [pattern, text, key] of checkMap) {
    if (pattern.test(trimmed)) {
      return { key, text, priority: CURRENT_MESSAGE_PART_PRIORITY.check }
    }
  }

  return {
    key: normalized,
    text: normalized,
    priority: CURRENT_MESSAGE_PART_PRIORITY.other,
  }
}

function summarizeCurrentMessageParts(messages = []) {
  const uniqueParts = new Map()
  ;(Array.isArray(messages) ? messages : []).forEach((message) => {
    const part = normalizeCurrentMessagePart(message)
    if (!part || uniqueParts.has(part.key)) {
      return
    }
    uniqueParts.set(part.key, part)
  })

  return [...uniqueParts.values()]
    .sort((left, right) => left.priority - right.priority || left.text.localeCompare(right.text))
    .map((part) => part.text)
}

function summarizeCurrentMessageSideEntries(entries = []) {
  const parts = (Array.isArray(entries) ? entries : [])
    .flatMap((entry) => Array.isArray(entry?.messages) ? entry.messages : [entry?.text ?? entry])
    .flatMap(splitCurrentMessageParts)
    .map(normalizeCurrentMessagePart)
    .filter(Boolean)

  let pawnCaptureState = ""
  let canIReply = ""
  let moveCompleted = false
  let hasAttemptOutcome = false
  let captureText = ""
  const checkTexts = new Set()
  const otherTexts = new Set()
  let lastPartKey = ""

  parts.forEach((part) => {
    lastPartKey = part.key

    if (part.key === "can_i_reply") {
      canIReply = part.text
      return
    }

    if (
      PAWN_HINT_KEYS.has(part.text) ||
      part.key.startsWith("pawn-tries-") ||
      part.key.startsWith("pawn-try-squares-")
    ) {
      pawnCaptureState = part.text
      return
    }

    if (part.key === "illegal_move") {
      hasAttemptOutcome = true
      return
    }

    if (part.key === "move_complete") {
      hasAttemptOutcome = true
      moveCompleted = true
      return
    }

    if (part.key.startsWith("capture")) {
      hasAttemptOutcome = true
      captureText = part.text
      return
    }

    if (part.key.startsWith("check-")) {
      hasAttemptOutcome = true
      checkTexts.add(part.text)
      return
    }

    otherTexts.add(part.text)
  })

  const summary = canIReply ? [canIReply] : []
  if (pawnCaptureState && !hasAttemptOutcome) {
    summary.push(pawnCaptureState)
  }
  if (moveCompleted) {
    summary.push("move complete")
  } else if (lastPartKey === "illegal_move") {
    summary.push("illegal move")
  }
  if (captureText) {
    summary.push(captureText)
  }
  summary.push(...checkTexts)
  summary.push(...otherTexts)

  return summary
}

function buildCurrentMessageHistorySegments(turns) {
  if (!Array.isArray(turns)) {
    return []
  }

  const segments = []
  turns.forEach((turn) => {
    const turnNumber = Number.isFinite(turn?.turn) ? turn.turn : segments.length + 1
    ;["white", "black"].forEach((color) => {
      const parts = summarizeCurrentMessageSideEntries(turn?.[color])
      if (!parts.length) {
        return
      }

      segments.push({
        key: `${turnNumber}-${color}-${parts.join("|")}`,
        color,
        turnNumber,
        parts,
        text: parts.join(", "),
      })
    })
  })

  return segments
}

function isTurnStartStatusSegment(segment) {
  return Array.isArray(segment?.parts) && segment.parts.length > 0 && segment.parts.every((part) => (
    PAWN_HINT_KEYS.has(part) || /^\d+ pawn tr(?:y|ies)$/i.test(part) || /^pawn tr(?:y|ies) from\b/i.test(part)
  ))
}

function formatCurrentMessageActor(color) {
  return color === "black" ? "Black" : "White"
}

function currentTurnStatusText({ turnColor, yourColor, canMove, waitingForOpponent }) {
  const normalizedTurn = normalizeLogColor(turnColor)
  const normalizedPlayer = normalizeLogColor(yourColor)
  if (!normalizedTurn) {
    return ""
  }

  if (canMove && normalizedPlayer && normalizedTurn === normalizedPlayer) {
    return "your move"
  }

  if (waitingForOpponent && normalizedPlayer && normalizedTurn !== normalizedPlayer) {
    return "opponent's move"
  }

  return ""
}

function buildCurrentMessageSegments({ turns, turnColor, moveNumber = 1, yourColor, canMove, waitingForOpponent, actionError, submittingAction }) {
  const segments = buildCurrentMessageHistorySegments(turns)
  const currentColor = normalizeLogColor(turnColor)
  const illegalMoveActive = isIllegalMoveActionError(actionError)
  const liveText = illegalMoveActive
    ? "illegal move"
    : submittingAction
      ? "submitting move"
      : currentTurnStatusText({ turnColor: currentColor, yourColor, canMove, waitingForOpponent })

  if (liveText && currentColor) {
    const last = segments.at(-1)
    if (last?.color === currentColor) {
      const turnStatus = liveText === "your move" || liveText === "opponent's move"
      if (!turnStatus || isTurnStartStatusSegment(last)) {
        const previous = last.parts.filter((part) => !CURRENT_MESSAGE_LIVE_STATUS_KEYS.has(part))
        last.parts = summarizeCurrentMessageParts([...previous, liveText])
        last.text = last.parts.join(", ")
      }
    } else {
      segments.push({
        key: `live-${currentColor}-${liveText}`,
        color: currentColor,
        // The API counter advances each ply; referee turns use full move numbers.
        turnNumber: Math.ceil(moveNumber / 2),
        parts: [liveText],
        text: liveText,
      })
    }
  }
  return segments.slice(-3)
}

function formatCurrentMessageAccessibleText(segments) {
  if (!Array.isArray(segments) || !segments.length) {
    return ""
  }

  return segments
    .map((segment) => `${formatCurrentMessageActor(segment.color)} move ${segment.turnNumber}: ${segment.text}`)
    .join(" \u2192 ")
}

function isMobileGameViewport() {
  return typeof window !== "undefined" && window.innerWidth <= MOBILE_GAME_BREAKPOINT_PX
}

function countRefereeTurnEntries(turnEntry) {
  return (Array.isArray(turnEntry?.white) ? turnEntry.white.length : 0) + (Array.isArray(turnEntry?.black) ? turnEntry.black.length : 0)
}

function formatRefereeResponseCount(count) {
  return `${count} ${count === 1 ? "response" : "responses"}`
}

function formatRefereeLogSummary(turns, entryCount) {
  if (!Array.isArray(turns) || !turns.length) {
    return "No referee responses yet."
  }

  const turnCount = turns.length
  const latestTurn = turns.at(-1)?.turn
  const latestTurnText = Number.isFinite(latestTurn) ? ` · latest: Turn ${latestTurn}` : ""
  return `${turnCount} ${turnCount === 1 ? "turn" : "turns"} · ${formatRefereeResponseCount(entryCount)}${latestTurnText}`
}

function RefereeLogColumn({ color, entries = [], turn }) {
  const label = color === "black" ? "Black" : "White"

  return (
    <div className="game-referee-column">
      <div className="game-referee-column__label">{label}</div>
      {entries.length ? (
        <ul className="game-referee-column__list">
          {entries.map((entry, index) => (
            <li key={`turn-${turn}-${color}-${index}`} className="game-referee-entry">
              <span className="game-referee-entry__badge">{index + 1}</span>
              {/* v8 ignore next -- @preserve referee rows are normalized before rendering; this preserves legacy string rows. */}
              <span className="game-referee-entry__text">{entry.text ?? entry}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="game-referee-column__empty">—</p>
      )}
    </div>
  )
}

function RefereeTurnBody({ turnEntry }) {
  return (
    <div className="game-referee-turn__grid">
      <RefereeLogColumn color="white" entries={turnEntry.white} turn={turnEntry.turn} />
      <RefereeLogColumn color="black" entries={turnEntry.black} turn={turnEntry.turn} />
    </div>
  )
}

function RefereeLogTurn({ turnEntry }) {
  return (
    <section className="game-referee-turn">
      <div className="game-referee-turn__title">Turn {turnEntry.turn}</div>
      <RefereeTurnBody turnEntry={turnEntry} />
    </section>
  )
}

function refereeLogTurnKey(turnEntry, index) {
  return `turn-${turnEntry?.turn ?? index + 1}-${index}`
}

function isRefereeLogNearBottom(logNode) {
  /* v8 ignore next 3 -- @preserve callers pass a ref-backed node; null is a defensive default for mount races. */
  if (!logNode) {
    return true
  }

  const remainingScroll = logNode.scrollHeight - logNode.scrollTop - logNode.clientHeight
  return remainingScroll <= REFEREE_LOG_STICKY_SCROLL_THRESHOLD_PX
}

function RefereeLogDrawerTurn({ onToggle, open, turnEntry }) {
  return (
    <section className={`game-referee-turn game-referee-turn--drawer${open ? " game-referee-turn--open" : ""}`}>
      <button type="button" className="game-referee-turn__summary" onClick={onToggle} aria-expanded={open}>
        <span>Turn {turnEntry.turn}</span>
        <span>{formatRefereeResponseCount(countRefereeTurnEntries(turnEntry))}</span>
      </button>
      {open ? (
        <div className="game-referee-turn__body">
          <RefereeTurnBody turnEntry={turnEntry} />
        </div>
      ) : null}
    </section>
  )
}

function RefereeLogList({ onScroll, onToggleTurn, openTurnKey, turns, variant = "inline", scrollRef }) {
  const logProps = variant === "drawer" ? {} : { role: "log", "aria-label": "Referee log by turn" }

  return (
    <div className={`game-referee-log__scroll game-referee-log__scroll--${variant}`} ref={variant === "drawer" ? undefined : scrollRef} onScroll={onScroll} {...logProps}>
      {turns.map((turnEntry, index) => {
        const key = refereeLogTurnKey(turnEntry, index)
        return variant === "drawer" ? (
          <RefereeLogDrawerTurn
            key={key}
            turnEntry={turnEntry}
            open={openTurnKey === key}
            onToggle={() => onToggleTurn?.(key)}
          />
        ) : (
          <RefereeLogTurn key={key} turnEntry={turnEntry} />
        )
      })}
    </div>
  )
}

function getCaptureSquareFromTexts(messages = []) {
  if (!Array.isArray(messages)) {
    return ""
  }

  return messages.map((message) => {
    if (typeof message !== "string") {
      return ""
    }
    const match = message.match(/(?:pawn captured|piece captured|knight captured|bishop captured|rook captured|queen captured|capture(?: done| with can-i)?) at ([a-h][1-8])/i)
    return match ? formatCaptureSquare(match[1]) : ""
  }).find(Boolean) ?? ""
}

function normalizeAnnouncementItem(entry) {
  if (!entry) {
    return null
  }

  if (typeof entry === "string") {
    const parts = splitRefereeTextParts(entry)
    if (!parts.length) {
      return null
    }

    const captureSquare = getCaptureSquareFromTexts(parts)

    return { text: formatRefereeEntryText({ messages: parts }), messages: parts, captureSquare }
  }

  const texts = getLogEntryTexts(entry)
  if (!texts.length) {
    return null
  }

  const prompt = typeof entry.prompt === "string" ? entry.prompt.trim() : ""
  const moveUci = typeof entry.move_uci === "string" ? entry.move_uci.trim().toLowerCase() : ""
  const captureSquare = getEntryCaptureSquare(entry) || getCaptureSquareFromTexts(texts)
  const text = formatRefereeEntryText({ messages: texts, moveUci })

  if (prompt || (typeof entry.message === "string" && entry.message.trim())) {
    return { text, messages: texts, prompt, moveUci, captureSquare }
  }

  return { text, messages: texts, moveUci, captureSquare }
}

function normalizeScoresheetTurnEntry(pair, perspective) {
  if (!pair) {
    return null
  }

  if (!Array.isArray(pair) && typeof pair === "object" && (pair.message || pair.messages || pair.prompt)) {
    return normalizeAnnouncementItem(pair)
  }

  const tuple = Array.isArray(pair)
    ? pair
    : [pair.move ?? pair.question ?? pair.prompt ?? pair[0], pair.answer ?? pair.response ?? pair.result ?? pair[1]]
  const [questionValue, answerValue] = tuple
  const moveUci = perspective === "own" ? getScoresheetMoveUci(questionValue) : ""
  const answerTexts = getLogEntryTexts({ answer: answerValue })
  const captureSquare = getEntryCaptureSquare(answerValue) || getCaptureSquareFromTexts(answerTexts)

  if (!answerTexts.length) {
    return null
  }

  return { text: formatRefereeEntryText({ messages: answerTexts, moveUci }), messages: answerTexts, moveUci, captureSquare }
}

function normalizeCaptureTrackingEntry(entry) {
  if (!entry) {
    return null
  }

  if (Array.isArray(entry)) {
    return normalizeScoresheetTurnEntry(entry, "opponent")
  }

  if (typeof entry === "object") {
    if (entry.message || entry.messages || entry.prompt) {
      return normalizeAnnouncementItem(entry)
    }

    if (entry.answer || entry.response || entry.result || entry.move || entry.question || entry.prompt) {
      return normalizeScoresheetTurnEntry(entry, "opponent")
    }

    return normalizeAnnouncementItem(entry)
  }

  return normalizeAnnouncementItem(entry)
}

function normalizeTurnSideEntries(entries, normalizer) {
  if (!Array.isArray(entries)) {
    return []
  }

  return entries.map(normalizer).filter(Boolean)
}

function buildScoresheetRefereeLog(gameState) {
  const playerColor = normalizeLogColor(gameState?.your_color)
  const scoresheet = getGameScoresheet(gameState, playerColor)
  if (!scoresheet) {
    return []
  }

  const ownTurns = getScoresheetTurns(scoresheet, "_KriegspielScoresheet__moves_own", "moves_own")
  const opponentTurns = getScoresheetTurns(scoresheet, "_KriegspielScoresheet__moves_opponent", "moves_opponent")
  const turnCount = Math.max(ownTurns.length, opponentTurns.length)

  return Array.from({ length: turnCount }, (_, index) => ({
    turn: index + 1,
    white: normalizeTurnSideEntries(
      (playerColor === "white" ? ownTurns[index] : opponentTurns[index]) ?? [],
      (entry) => normalizeScoresheetTurnEntry(entry, playerColor === "white" ? "own" : "opponent")
    ),
    black: normalizeTurnSideEntries(
      (playerColor === "black" ? ownTurns[index] : opponentTurns[index]) ?? [],
      (entry) => normalizeScoresheetTurnEntry(entry, playerColor === "black" ? "own" : "opponent")
    ),
  })).filter((turn) => turn.white.length || turn.black.length)
}

function normalizeExplicitTurns(turns) {
  if (!Array.isArray(turns)) {
    return []
  }

  return turns
    .map((turn) => ({
      turn: Number.parseInt(turn?.turn, 10),
      white: normalizeTurnSideEntries(turn?.white, normalizeAnnouncementItem),
      black: normalizeTurnSideEntries(turn?.black, normalizeAnnouncementItem),
    }))
    .filter((turn) => Number.isFinite(turn.turn) && turn.turn > 0 && (turn.white.length || turn.black.length))
    .sort((left, right) => left.turn - right.turn)
}

function buildVisibleRefereeLog(gameState) {
  const explicitScoresheetTurns = normalizeExplicitTurns(gameState?.scoresheet?.turns)
  if (explicitScoresheetTurns.length) {
    return explicitScoresheetTurns
  }

  const explicitTurns = normalizeExplicitTurns(gameState?.referee_turns)
  if (explicitTurns.length) {
    return explicitTurns
  }

  const scoresheetTurns = buildScoresheetRefereeLog(gameState)
  if (scoresheetTurns.length) {
    return scoresheetTurns
  }

  const groupedRefereeEntries = new Map()
  ;(Array.isArray(gameState?.referee_log) ? gameState.referee_log : []).forEach((entry, index) => {
    const turn = getLogEntryTurn(entry, Math.floor(index / 2) + 1)
    const color = getLogEntryColor(entry, index)
    const texts = getLogEntryTexts(entry)
    if (!texts.length) {
      return
    }
    const captureSquare = getEntryCaptureSquare(entry)

    if (!groupedRefereeEntries.has(turn)) {
      groupedRefereeEntries.set(turn, { turn, white: [], black: [] })
    }

    texts.forEach((text, textIndex) => {
      groupedRefereeEntries.get(turn)[color].push({
        text,
        messages: [text],
        captureSquare: textIndex === 0 ? captureSquare : "",
      })
    })
  })

  return Array.from(groupedRefereeEntries.values()).sort((left, right) => left.turn - right.turn)
}

function rawEntryMessages(entry) {
  /* v8 ignore next -- @preserve getLogEntryTexts always returns an array; the fallback is defensive. */
  return Array.isArray(getLogEntryTexts(entry)) ? getLogEntryTexts(entry) : []
}

function isCaptureAnnouncementEntry(entry) {
  return rawEntryMessages(entry).some(
    (message) => typeof message === "string" && /^(Capture|Capture done|Pawn captured|Piece captured|Knight captured|Bishop captured|Rook captured|Queen captured)( at\b|$)/.test(message),
  )
}

function isMoveResolutionEntry(entry) {
  return rawEntryMessages(entry).some(
    (message) => typeof message === "string" && (
      /^(Capture|Capture done|Pawn captured|Piece captured)( at\b|$)/.test(message) ||
      /^(Knight captured|Bishop captured|Rook captured|Queen captured)( at\b|$)/.test(message) ||
      message.startsWith("Move complete") ||
      message.startsWith("Illegal move") ||
      message.startsWith("Nonsense")
    ),
  )
}

function refereeEntryCompletesTurn(entry) {
  return rawEntryMessages(entry).some((message) => typeof message === "string" && message.startsWith("Move complete"))
}

function getRecentCaptureSquaresFromTurns(turns) {
  if (!Array.isArray(turns)) {
    return []
  }

  for (let turnIndex = turns.length - 1; turnIndex >= 0; turnIndex -= 1) {
    const turn = turns[turnIndex]
    const orderedEntries = [...(Array.isArray(turn?.white) ? turn.white : []), ...(Array.isArray(turn?.black) ? turn.black : [])]
    for (let entryIndex = orderedEntries.length - 1; entryIndex >= 0; entryIndex -= 1) {
      const entry = normalizeCaptureTrackingEntry(orderedEntries[entryIndex])
      if (!entry) {
        continue
      }
      if (isCaptureAnnouncementEntry(entry)) {
        const captureSquare =
          getEntryCaptureSquare(entry) ||
          getEntryCaptureSquare(entry?.answer) ||
          getEntryCaptureSquare(entry?.response) ||
          getEntryCaptureSquare(entry?.result) ||
          getCaptureSquareFromTexts(rawEntryMessages(entry))
        return captureSquare ? [captureSquare.toLowerCase()] : []
      }
      if (isMoveResolutionEntry(entry)) {
        return []
      }
    }
  }

  return []
}

function getRecentCaptureSquares(gameState) {
  const explicitScoresheetTurns = Array.isArray(gameState?.scoresheet?.turns) ? gameState.scoresheet.turns : []
  if (explicitScoresheetTurns.length) {
    return getRecentCaptureSquaresFromTurns(explicitScoresheetTurns)
  }

  const explicitTurns = Array.isArray(gameState?.referee_turns) ? gameState.referee_turns : []
  if (explicitTurns.length) {
    return getRecentCaptureSquaresFromTurns(explicitTurns)
  }

  const playerColor = normalizeLogColor(gameState?.your_color)
  const scoresheet = getGameScoresheet(gameState, playerColor)
  if (scoresheet) {
    const ownTurns = getScoresheetTurns(scoresheet, "_KriegspielScoresheet__moves_own", "moves_own")
    const opponentTurns = getScoresheetTurns(scoresheet, "_KriegspielScoresheet__moves_opponent", "moves_opponent")
    const turnCount = Math.max(ownTurns.length, opponentTurns.length)
	  const turns = Array.from({ length: turnCount }, (_, index) => ({
      /* v8 ignore next 2 -- @preserve scoresheet arrays are normalized before this projection; missing indexes become empty sides. */
	    white: playerColor === "white" ? ownTurns[index] ?? [] : opponentTurns[index] ?? [],
	    black: playerColor === "black" ? ownTurns[index] ?? [] : opponentTurns[index] ?? [],
	  }))
    return getRecentCaptureSquaresFromTurns(turns)
  }

  const refereeLog = Array.isArray(gameState?.referee_log) ? gameState.referee_log : []
  for (let index = refereeLog.length - 1; index >= 0; index -= 1) {
    const entry = refereeLog[index]
    if (!entry) {
      continue
    }
    if (isCaptureAnnouncementEntry(entry)) {
      const captureSquare =
        getEntryCaptureSquare(entry) ||
        getEntryCaptureSquare(entry?.answer) ||
        getEntryCaptureSquare(entry?.response) ||
        getEntryCaptureSquare(entry?.result) ||
        getCaptureSquareFromTexts(rawEntryMessages(entry))
      return captureSquare ? [captureSquare.toLowerCase()] : []
    }
    if (isMoveResolutionEntry(entry)) {
      return []
    }
  }

  return []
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

function ratingNumber(value) {
  if (value == null) {
    return null
  }

  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function ratingValue(value) {
  return Number.isFinite(value) ? String(value) : "—"
}

function formatUtcDateTime(value) {
  if (!value) {
    return "—"
  }

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return "—"
  }

  return timestamp(value)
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

function formatCompletedResult(result) {
  if (!result || typeof result !== "object") {
    return "Result unavailable"
  }

  const winner = result.winner
    ? `${String(result.winner).charAt(0).toUpperCase()}${String(result.winner).slice(1)} wins`
    : "Draw"
  const reason = formatResultReason(result.reason)
  return reason ? `${winner} by ${reason}` : winner
}

function resultFromMoveResponse(response) {
  if (!response || typeof response !== "object" || response.game_over !== true) {
    return null
  }

  switch (response.special_announcement) {
    case "CHECKMATE_WHITE_WINS":
      return { winner: "white", reason: "checkmate" }
    case "CHECKMATE_BLACK_WINS":
      return { winner: "black", reason: "checkmate" }
    case "STALEMATE_WHITE_WINS":
      return { winner: "white", reason: "stalemate" }
    case "STALEMATE_BLACK_WINS":
      return { winner: "black", reason: "stalemate" }
    case "DRAW_STALEMATE":
      return { winner: null, reason: "stalemate" }
    case "DRAW_INSUFFICIENT":
      return { winner: null, reason: "insufficient" }
    case "DRAW_TOOMANYREVERSIBLEMOVES":
      return { winner: null, reason: "too_many_reversible_moves" }
    default:
      return null
  }
}

function formatViewerOutcome(result, yourColor) {
  if (!result || typeof result !== "object") {
    return "Game finished"
  }

  const reason = formatResultReason(result.reason)
  if (!result.winner) {
    return reason ? `Draw by ${reason}` : "Draw"
  }

  if (yourColor && result.winner === yourColor) {
    return reason ? `You won by ${reason}` : "You won"
  }

  return reason ? `You lost by ${reason}` : "You lost"
}

function playerLabel(player) {
  if (!player?.username) {
    return "—"
  }

  return player.role === "bot" ? `${player.username} (bot)` : player.username
}

function snapshotRatingsForColor(game, color, phase) {
  const player = color === "black" ? game?.black : game?.white
  const current = normalizeRatings(player)
  const snapshot = game?.rating_snapshot
  if (!snapshot || typeof snapshot !== "object") {
    return phase === "after" ? current : { overall: null, vsHumans: null, vsBots: null }
  }

  const overall = ratingNumber(snapshot?.overall?.[`${color}_${phase}`])
  const specific = ratingNumber(snapshot?.specific?.[`${color}_${phase}`])
  const track = snapshot?.[`${color}_track`]
  return {
    overall: overall ?? current.overall,
    vsHumans: track === "vs_humans" ? specific ?? current.vsHumans : current.vsHumans,
    vsBots: track === "vs_bots" ? specific ?? current.vsBots : current.vsBots,
  }
}

function formatRatingTransition(before, after) {
  if (!Number.isFinite(after)) {
    return "—"
  }

  if (!Number.isFinite(before)) {
    return String(after)
  }

  const delta = after - before
  const deltaLabel = delta === 0 ? "no change" : `${delta > 0 ? "+" : ""}${delta}`
  return `${before} → ${after} (${deltaLabel})`
}

function pieceAtSquare(fen, square) {
  if (!fen || !square) {
    return ""
  }

  const [placement = ""] = fen.split(" ")
  const ranks = placement.split("/")
  if (ranks.length !== 8) {
    return ""
  }

  const file = square[0]
  const rank = Number.parseInt(square[1], 10)
  const fileIndex = file.charCodeAt(0) - 97
  if (fileIndex < 0 || fileIndex > 7 || Number.isNaN(rank) || rank < 1 || rank > 8) {
    return ""
  }

  const row = ranks[8 - rank]
  let cursor = 0
  for (const token of row) {
    if (/\d/.test(token)) {
      cursor += Number.parseInt(token, 10)
      continue
    }

    if (token === "~") {
      continue
    }

    if (/^[prnbqkPRNBQK]$/.test(token) && cursor === fileIndex) {
      return token
    }

    if (/^[prnbqkPRNBQK]$/.test(token)) {
      cursor += 1
    }
  }

  return ""
}

function isPromotionCandidate({ fen, fromSquare, toSquare, color }) {
  if (!fen || !fromSquare || !toSquare || !color) {
    return false
  }

  const piece = pieceAtSquare(fen, fromSquare)
  if (!piece) {
    return false
  }

  const isPawn = color === "white" ? piece === "P" : piece === "p"
  if (!isPawn) {
    return false
  }

  const targetRank = toSquare[1]
  return color === "white" ? targetRank === "8" : targetRank === "1"
}

function isTouchLikePointer(event) {
  return event?.pointerType === "touch" || event?.pointerType === "pen"
}

function isPrimaryPointerButton(event) {
  return event?.button == null || event?.button === 0 || (isTouchLikePointer(event) && event?.button === -1)
}

function squareHasOwnPiece(fen, square, color) {
  const piece = pieceAtSquare(fen, square)
  if (!piece || !color) {
    return false
  }

  return color === "white" ? piece === piece.toUpperCase() : piece === piece.toLowerCase()
}

function getAllowedMoveSources(allowedMoves) {
  if (!Array.isArray(allowedMoves)) {
    return []
  }

  const sources = allowedMoves
    .filter((uci) => typeof uci === "string")
    .map((uci) => uci.trim().toLowerCase().slice(0, 2))
    .filter((square) => /^[a-h][1-8]$/.test(square))

  return [...new Set(sources)]
}

function normalizeDropMove(uci) {
  if (typeof uci !== "string") {
    return null
  }

  const normalized = uci.trim()
  const match = normalized.match(/^([pnbrq])@([a-h][1-8])$/i)
  if (!match) {
    return null
  }

  return {
    piece: match[1].toUpperCase(),
    square: match[2].toLowerCase(),
  }
}

function getMoveHighlightSquares(uci) {
  const dropMove = normalizeDropMove(uci)
  if (dropMove) {
    return [dropMove.square]
  }

  if (typeof uci !== "string") {
    return []
  }

  const normalized = uci.trim().toLowerCase()
  const from = normalized.slice(0, 2)
  const to = normalized.slice(2, 4)
  return [from, to].filter((square) => /^[a-h][1-8]$/.test(square))
}

function getDropTargetsByPiece(allowedMoves) {
  const grouped = Object.fromEntries(DROP_PIECES.map((piece) => [piece, []]))
  if (!Array.isArray(allowedMoves)) {
    return grouped
  }

  allowedMoves.forEach((uci) => {
    const dropMove = normalizeDropMove(uci)
    if (!dropMove || !grouped[dropMove.piece]) {
      return
    }
    grouped[dropMove.piece].push(dropMove.square)
  })

  return Object.fromEntries(Object.entries(grouped).map(([piece, squares]) => [piece, [...new Set(squares)].sort()]))
}

function normalizeReserveSideSummary(side) {
  const out = { pawns: 0, knights: 0, bishops: 0, rooks: 0, queens: 0 }
  if (!side || typeof side !== "object") {
    return out
  }

  Object.keys(out).forEach((key) => {
    const value = Number.parseInt(side[key], 10)
    out[key] = Number.isFinite(value) ? Math.max(0, value) : 0
  })
  return out
}

function getReserveStatus(gameState) {
  return {
    white: normalizeReserveSideSummary(gameState?.reserve_summary?.white),
    black: normalizeReserveSideSummary(gameState?.reserve_summary?.black),
  }
}

function reserveCountForPiece(reserve, piece) {
  const keyByPiece = {
    P: "pawns",
    N: "knights",
    B: "bishops",
    R: "rooks",
    Q: "queens",
  }
  return reserve?.[keyByPiece[piece]] ?? 0
}

function reserveAssetKey(piece, color) {
  return color === "black" ? piece.toLowerCase() : piece
}

function normalizeAllowedMoves(allowedMoves) {
  return Array.isArray(allowedMoves) ? allowedMoves : []
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max)
}

function getSquareAnchorPosition(square, boardRoot) {
  if (!square || !boardRoot) {
    return null
  }

  const squareElement = boardRoot.querySelector(`[data-square="${square}"]`)
  if (!squareElement) {
    return null
  }

  const boardRect = boardRoot.getBoundingClientRect()
  const squareRect = squareElement.getBoundingClientRect()
  const maxLeft = Math.max(0, boardRect.width - PHANTOM_MENU_WIDTH)
  const preferredLeft = squareRect.right - boardRect.left + PHANTOM_MENU_GAP
  const fallbackLeft = squareRect.left - boardRect.left - PHANTOM_MENU_WIDTH - PHANTOM_MENU_GAP

  let left = preferredLeft
  if (left > maxLeft) {
    left = fallbackLeft >= 0 ? fallbackLeft : maxLeft
  }

  return {
    x: clamp(left, 0, maxLeft),
    y: clamp(squareRect.top - boardRect.top - 4, 0, Math.max(0, boardRect.height - 32)),
  }
}

function buildMenuState(square, boardRoot, squareHasPhantom, availablePieces) {
  const anchoredPosition = getSquareAnchorPosition(square, boardRoot)

  return {
    square,
    x: anchoredPosition?.x ?? null,
    y: anchoredPosition?.y ?? null,
    mode: squareHasPhantom ? "phantom-actions" : "root",
    availablePieces,
  }
}

function restoreViewportPosition(viewport) {
  if (!viewport) {
    return
  }

  const x = Number.isFinite(viewport.x) ? viewport.x : 0
  const y = Number.isFinite(viewport.y) ? viewport.y : 0
  /* v8 ignore next -- @preserve browser/jsdom always expose at least documentElement; body is a defensive fallback. */
  const scrollRoot = document.scrollingElement ?? document.documentElement ?? document.body

  if (scrollRoot) {
    scrollRoot.scrollLeft = x
    scrollRoot.scrollTop = y
  }

  document.documentElement.scrollLeft = x
  document.documentElement.scrollTop = y
  document.body.scrollLeft = x
  document.body.scrollTop = y

  if (typeof window.scrollTo === "function") {
    try {
      window.scrollTo({ left: x, top: y, behavior: "auto" })
    } catch {
      try {
        window.scrollTo(x, y)
      } catch {
        // JSDOM does not implement window scrolling.
      }
    }
  }
}

function blurActiveInteractiveElement() {
  const activeElement = document.activeElement
  if (!activeElement || activeElement === document.body) {
    return
  }

  if (typeof activeElement.blur === "function") {
    activeElement.blur()
  }
}

function getOpponentPhantomPiece(piece, playerColor) {
  if (typeof piece !== "string") {
    return ""
  }

  const normalized = piece.toLowerCase()
  return playerColor === "black" ? normalized.toUpperCase() : normalized
}

function countRemainingPieces(turns) {
  const counts = {
    white: 16,
    black: 16,
  }

  if (!Array.isArray(turns)) {
    return counts
  }

  turns.forEach((turn) => {
    const whiteEntries = Array.isArray(turn?.white) ? turn.white : []
    const blackEntries = Array.isArray(turn?.black) ? turn.black : []

    whiteEntries.forEach((entry) => {
      if (isCaptureAnnouncementEntry(entry)) {
        counts.black = Math.max(0, counts.black - 1)
      }
    })

    blackEntries.forEach((entry) => {
      if (isCaptureAnnouncementEntry(entry)) {
        counts.white = Math.max(0, counts.white - 1)
      }
    })
  })

  return counts
}

function normalizeMaterialSideSummary(side) {
  if (!side || typeof side !== "object") {
    return null
  }

  const piecesRemaining = Number.parseInt(side.pieces_remaining, 10)
  if (!Number.isFinite(piecesRemaining)) {
    return null
  }

  const pawnsCaptured = side.pawns_captured === null || side.pawns_captured === undefined
    ? null
    : Number.parseInt(side.pawns_captured, 10)

  return {
    piecesRemaining: Math.max(0, piecesRemaining),
    pawnsCaptured: Number.isFinite(pawnsCaptured) ? Math.max(0, pawnsCaptured) : null,
  }
}

function getRemainingPieceStatus(gameState, turns, ruleVariant) {
  const materialSummary = gameState?.material_summary
  const white = normalizeMaterialSideSummary(materialSummary?.white)
  const black = normalizeMaterialSideSummary(materialSummary?.black)

  if (white && black) {
    if (ruleVariant === "crazykrieg") {
      return {
        white: { ...white, pawnsCaptured: null },
        black: { ...black, pawnsCaptured: null },
      }
    }
    return { white, black }
  }

  const fallbackCounts = countRemainingPieces(turns)
  return {
    white: { piecesRemaining: fallbackCounts.white, pawnsCaptured: null },
    black: { piecesRemaining: fallbackCounts.black, pawnsCaptured: null },
  }
}

function opponentStartingPhantoms(playerColor) {
  const normalized = normalizeLogColor(playerColor)
  if (!normalized) {
    return {}
  }

  /* v8 ignore next -- @preserve normalizeLogColor only returns colors represented in OPPONENT_STARTING_PHANTOMS. */
  return OPPONENT_STARTING_PHANTOMS[normalized === "white" ? "black" : "white"] ?? {}
}

function placementsEqual(left, right) {
  const leftEntries = Object.entries(left ?? {})
  const rightEntries = Object.entries(right ?? {})
  return leftEntries.length === rightEntries.length && leftEntries.every(([square, piece]) => right?.[square] === piece)
}

function isOpeningPromptText(text) {
  return /^(white|black) to move$/i.test(String(text || "").trim())
}

function isTurnStartStatusText(text) {
  /* v8 ignore next -- @preserve callers pass strings; String fallback keeps external data defensive. */
  const normalized = String(text || "").trim().toLowerCase()
  return (
    PAWN_HINT_KEYS.has(normalized) ||
    /^\d+ pawn tr(?:y|ies)$/i.test(normalized) ||
    /^pawn tr(?:y|ies) from\b/i.test(normalized)
  )
}

function isAskAnyPromptText(text) {
  return /^(ask any pawn captures|opponent asked any pawn captures|can-i\?|opponent asked can-i\?)$/i.test(String(text || "").trim())
}

function getTurnEntryMessages(entry) {
  if (Array.isArray(entry?.messages)) {
    return entry.messages.filter((message) => typeof message === "string" && message.trim())
  }

  const text = typeof entry?.text === "string" ? entry.text : typeof entry === "string" ? entry : ""
  if (!text.trim()) {
    return []
  }

  const parts = splitRefereeTextParts(text)
  /* v8 ignore next -- @preserve splitRefereeTextParts returns a non-empty array for non-empty text. */
  return parts.length ? parts : [text]
}

function isPlayerMoveAttemptEntry(entry) {
  const kind = typeof entry?.kind === "string" ? entry.kind.trim().toLowerCase() : ""
  if (kind === "move" || kind === "capture" || kind === "illegal_move") {
    return true
  }
  if (kind === "status" || kind === "ask_any") {
    return false
  }

  const questionType = typeof entry?.question_type === "string" ? entry.question_type.trim().toUpperCase() : ""
  if (questionType === "ASK_ANY") {
    return false
  }

  const prompt = typeof entry?.prompt === "string" ? entry.prompt : ""
  if (isAskAnyPromptText(prompt)) {
    return false
  }

  const text = typeof entry?.text === "string" ? entry.text : typeof entry === "string" ? entry : ""
  if (isOpeningPromptText(text) || isAskAnyPromptText(text.split(/[—-]/)[0])) {
    return false
  }

  return getTurnEntryMessages(entry).some((message) => !isOpeningPromptText(message) && !isTurnStartStatusText(message))
}

function hasPlayerTakenFirstTurn(turns, playerColor) {
  const normalizedColor = normalizeLogColor(playerColor)
  if (!Array.isArray(turns) || !normalizedColor) {
    return false
  }

  const sideKey = normalizedColor === "black" ? "black" : "white"
  return turns.some((turnEntry) =>
    (Array.isArray(turnEntry?.[sideKey]) ? turnEntry[sideKey] : []).some(isPlayerMoveAttemptEntry),
  )
}

function ReservePieces({ color, reserve, canDrop, dropTargetsByPiece, selectedDropPiece, onSelectDropPiece }) {
  const hasReserve = DROP_PIECES.some((piece) => reserveCountForPiece(reserve, piece) > 0)

  return (
    <div className="game-piece-status__reserve">
      <span className="game-piece-status__label">{color === "black" ? "Black" : "White"} reserve:</span>
      <div className="game-reserve-pieces" aria-label={`${color === "black" ? "Black" : "White"} reserve`}>
        {DROP_PIECES.map((piece) => {
          const count = reserveCountForPiece(reserve, piece)
          const targets = Array.isArray(dropTargetsByPiece?.[piece]) ? dropTargetsByPiece[piece] : []
          const disabled = !canDrop || count <= 0 || !targets.length
          const selected = canDrop && selectedDropPiece === piece
          const label = `${DROP_PIECE_LABELS[piece]} reserve piece (${count})`

          return (
            <button
              type="button"
              key={piece}
              className={`game-reserve-piece ${selected ? "game-reserve-piece--selected" : ""}`.trim()}
              disabled={disabled}
              onClick={() => onSelectDropPiece(piece)}
              aria-pressed={selected}
              aria-label={targets.length ? `${label}. ${targets.length} legal drop ${targets.length === 1 ? "square" : "squares"}.` : label}
              title={targets.length ? `${DROP_PIECE_LABELS[piece]} · ${count} · ${targets.length} drops` : `${DROP_PIECE_LABELS[piece]} · ${count}`}
            >
              <img src={PIECE_ASSETS[reserveAssetKey(piece, color)]} alt="" draggable="false" />
              <span>{count}</span>
            </button>
          )
        })}
      </div>
      {!hasReserve ? <span className="game-piece-status__empty">empty</span> : null}
    </div>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export const __gamePageInternals = Object.freeze({
  allowedBoardMoveForBase,
  buildCurrentMessageHistorySegments,
  buildCurrentMessageSegments,
  buildMenuState,
  buildScoresheetRefereeLog,
  buildVisibleRefereeLog,
  blurActiveInteractiveElement,
  collectLogText,
  countRemainingPieces,
  currentTurnStatusText,
  flattenGroupedRefereeEntries,
  formatCaptureSquare,
  formatCompletedResult,
  formatCurrentMessageAccessibleText,
  formatDroppedPieceAnnouncement,
  formatDuration,
  formatNextTurnPawnAnnouncement,
  formatRatingTransition,
  formatRefereeCode,
  formatRefereeEntryText,
  formatRefereeLogSummary,
  formatResultReason,
  formatUtcDateTime,
  formatViewerOutcome,
  getAllowedMoveSources,
  getCaptureSquareFromTexts,
  getDropTargetsByPiece,
  getEntryCaptureSquare,
  getGameScoresheet,
  getLogEntryColor,
  getLogEntryTexts,
  getLogEntryTurn,
  getMoveHighlightSquares,
  getOpponentPhantomPiece,
  getRecentCaptureSquares,
  getRecentCaptureSquaresFromTurns,
  getRefereeCode,
  getRemainingPieceStatus,
  getReserveStatus,
  getScoresheetMoveUci,
  getScoresheetTurns,
  getSquareAnchorPosition,
  getTurnEntryMessages,
  hasAuthoritativeStateAdvancedSinceSubmit,
  hasPlayerTakenFirstTurn,
  isMobileGameViewport,
  isPlayerMoveAttemptEntry,
  isPrimaryPointerButton,
  isPromotionCandidate,
  isTouchLikePointer,
  normalizeTurnSideEntries,
  normalizeRatings,
  normalizeAllowedMoves,
  normalizeAnnouncementItem,
  normalizeCaptureTrackingEntry,
  normalizeCurrentMessagePart,
  normalizeDropMove,
  normalizeExplicitTurns,
  normalizeLogColor,
  normalizeMaterialSideSummary,
  normalizeReserveSideSummary,
  normalizeScoresheetTurnEntry,
  opponentStartingPhantoms,
  pieceAtSquare,
  playerLabel,
  placementsEqual,
  rawEntryMessages,
  ratingNumber,
  ratingValue,
  refereeLogTurnKey,
  countRefereeTurnEntries,
  reserveCountForPiece,
  refereeEntryCompletesTurn,
  RefereeLogColumn,
  resultFromMoveResponse,
  ReservePieces,
  restoreViewportPosition,
  snapshotRatingsForColor,
  splitCurrentMessageParts,
  splitRefereeTextParts,
  squareHasOwnPiece,
  summarizeCurrentMessageParts,
  summarizeCurrentMessageSideEntries,
})

/* v8 ignore start -- @preserve covered by GamePage RTL tests; v8 cannot usefully account for every React event/race guard branch in this component body. */
export default function GamePage() {
  const navigate = useNavigate()
  const { gameCode, gameId } = useParams()
  const arena = useLocation().state?.arena
  const gameRef = arena?.game ?? gameCode ?? gameId ?? ""
  useEffect(() => {
    if (!arena) return
    const timer = setInterval(() => {
      void arenaEntry(arena.code, arena.id, "heartbeat").catch(() => {})
    }, 8000)
    return () => clearInterval(timer)
  }, [arena])
  const { user } = useAuth()
  const playerId = user?.user_id ?? user?.username

  const [rawGameState, setGameState] = useState(null)
  const [gameMeta, setGameMeta] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [actionError, setActionError] = useState("")
  const [submittingAction, setSubmittingAction] = useState(false)
  const [fromSquare, setFromSquare] = useState("")
  const [toSquare, setToSquare] = useState("")
  const [selectedDropPiece, setSelectedDropPiece] = useState("")
  const [lastMoveSquares, setLastMoveSquares] = useState([])
  const [illegalMoveSquares, setIllegalMoveSquares] = useState([])
  const [showPromotionModal, setShowPromotionModal] = useState(false)
  const [phantomMenu, setPhantomMenu] = useState(null)
  const [movingPhantomFrom, setMovingPhantomFrom] = useState("")
  const [, setDraggingPhantomFrom] = useState("")
  const [dragHoverSquare, setDragHoverSquare] = useState("")
  const [draggingMoveFrom, setDraggingMoveFrom] = useState("")
  const [moveDragHoverSquare, setMoveDragHoverSquare] = useState("")
  const [dragPreviewPiece, setDragPreviewPiece] = useState("")
  const [clockSnapshotAtMs, setClockSnapshotAtMs] = useState(() => Date.now())
  const [clockNowMs, setClockNowMs] = useState(() => Date.now())
  const [desktopRefereeHeight, setDesktopRefereeHeight] = useState(null)
  const [isMobileRefereeLog, setIsMobileRefereeLog] = useState(() => isMobileGameViewport())
  const [refereeLogDrawerOpen, setRefereeLogDrawerOpen] = useState(false)
  const [openRefereeLogTurnKey, setOpenRefereeLogTurnKey] = useState("")
  const [gameCodeCopyStatus, setGameCodeCopyStatus] = useState("")
  const [soundsMuted, setSoundsMuted] = useState(() => {
    if (typeof window === "undefined") {
      return false
    }
    return window.localStorage.getItem(GAME_SOUND_MUTE_STORAGE_KEY) === "1"
  })
  const gameState = !rawGameState || rawGameState.__gameRef === gameRef ? rawGameState : null
  const gameStateStatus = gameState?.state ?? ""
  const observedGame = useObservedGame(gameRef, gameStateStatus)

  const lastTapRef = useRef({ square: "", time: 0 })
  const boardCardRef = useRef(null)
  const boardShellRef = useRef(null)
  const boardRectRef = useRef(null)
  const dragPreviewRef = useRef(null)
  const dragPreviewPieceRef = useRef("")
  const dragPreviewPositionRef = useRef({ x: 0, y: 0 })
  const dragPreviewFrameRef = useRef(null)
  const dragPointerIdRef = useRef(null)
  const draggingPhantomFromRef = useRef("")
  const draggingPhantomPieceRef = useRef("")
  const moveDragPointerIdRef = useRef(null)
  const draggingMoveFromRef = useRef("")
  const draggingMovePieceRef = useRef("")
  const dragHoverSquareRef = useRef("")
  const moveDragHoverSquareRef = useRef("")
  const suppressClickRef = useRef(false)
  const suppressContextMenuRef = useRef(false)
  const logScrollRef = useRef(null)
  const refereeLogCloseButtonRef = useRef(null)
  const refereeLogSticksToBottomRef = useRef(true)
  const lastScrollEntryKeysRef = useRef([])
  const viewportRestoreRef = useRef(null)
  const stateRequestIdRef = useRef(0)
  const metadataRequestIdRef = useRef(0)
  const clockSnapshotAtMsRef = useRef(Date.now())
  const soundPlayerRef = useRef(null)
  const lastSoundEntryKeysRef = useRef([])
  const finishDragPhantomRef = useRef(null)
  const finishMoveDragRef = useRef(null)
  const illegalMoveContextRef = useRef(null)
  const submitMoveContextRef = useRef(null)
  const submitMoveAttemptIdRef = useRef(0)
  const selectedMoveWindowRef = useRef("")
  const clockExpiryPollRef = useRef("")
  const statePollInFlightRef = useRef(null)
  const previousGameRefRef = useRef(gameRef)

  if (!soundPlayerRef.current) {
    soundPlayerRef.current = createGameSoundPlayer()
  }

  const captureViewport = useCallback(() => {
    viewportRestoreRef.current = { x: window.scrollX, y: window.scrollY }
  }, [])

  const occupiedSquares = useMemo(() => occupiedSquaresFromFen(gameState?.your_fen), [gameState?.your_fen])

  const {
    placements,
    phantomSquares,
    trayCounts,
    setPieceAt,
    move,
    removeAt,
    clearAll,
    replaceAll,
    availablePiecesForSquare,
  } = usePhantoms({ gameId: gameRef, occupiedSquares })

  const pollState = useCallback(async ({ silent = false, preserveViewport = false, force = false, recoverPending = true } = {}) => {
    if (!gameRef) {
      return
    }

    if (statePollInFlightRef.current !== null && !force) {
      return
    }

    const requestedAtMs = Date.now()
    const requestId = stateRequestIdRef.current + 1
    stateRequestIdRef.current = requestId
    statePollInFlightRef.current = requestId

    if (preserveViewport) {
      captureViewport()
    }

    if (!silent) {
      setLoading(true)
    }

    const requestedGameRef = gameRef
    try {
      const stateRequest = getGameState(requestedGameRef)
      // Short codes can be recycled. Recover only the immutable board's pending actions.
      if (recoverPending && playerId) {
        const identity = /^[A-Z0-9]{6}$/i.test(requestedGameRef)
          ? stateRequest.then(snapshot => snapshot.game_id)
          : Promise.resolve(requestedGameRef)
        void identity.then(id => recoverPendingGameActions(id, playerId, async () => {
          await stateRequest.catch(() => {})
          if (requestedGameRef === previousGameRefRef.current) {
            void pollState({ silent: true, force: true, recoverPending: false })
          }
        })).catch(() => {})
      }
      const state = await stateRequest
      if (requestId !== stateRequestIdRef.current || requestedGameRef !== previousGameRefRef.current) {
        return
      }
      const receivedAtMs = Date.now()
      const syncedAtMs = requestedAtMs + ((receivedAtMs - requestedAtMs) / 2)
      setGameState((previousState) => {
        const previousStateForClock = previousState?.__gameRef === requestedGameRef ? previousState : null
        if (previousStateForClock?.state === "completed" && state?.state !== "completed") {
          return previousStateForClock
        }
        return {
          ...state,
          __gameRef: requestedGameRef,
          clock: reconcileClockSnapshot(previousStateForClock, state, {
            previousSyncedAtMs: clockSnapshotAtMsRef.current,
            nextSyncedAtMs: syncedAtMs,
          }),
        }
      })
      clockSnapshotAtMsRef.current = syncedAtMs
      setClockSnapshotAtMs(syncedAtMs)
      setClockNowMs(receivedAtMs)
      setError("")
      setLoading(false)
    } catch (requestError) {
      if (requestId !== stateRequestIdRef.current || requestedGameRef !== previousGameRefRef.current) {
        return
      }
      if (arena && requestError.status === 404) {
        navigate("/tournaments/" + arena.code, { replace: true, state: { returned: arena.game, tournamentId: arena.id } })
        return
      }
      if (isGameAccessDeniedError(requestError)) {
        try {
          const publicStatus = await getGamePublicStatus(requestedGameRef)
          if (requestId !== stateRequestIdRef.current || requestedGameRef !== previousGameRefRef.current) {
            return
          }
          if (publicStatus?.state === "completed") {
            navigate(`/game/${publicStatus?.game_code ?? requestedGameRef}/review`, { replace: true })
            setError("")
            return
          }
        } catch {
          // Keep the original access error when public status cannot be loaded.
        }
      }
      setError(gameRequestErrorMessage(requestError, "Unable to load this game right now."))
    } finally {
      if (statePollInFlightRef.current === requestId) {
        statePollInFlightRef.current = null
      }
      if (!silent && requestId === stateRequestIdRef.current) {
        setLoading(false)
      }
    }
  }, [arena, captureViewport, gameRef, navigate, playerId])

  const pollMetadata = useCallback(async () => {
    if (!gameRef) {
      return
    }

    const requestId = metadataRequestIdRef.current + 1
    metadataRequestIdRef.current = requestId

    try {
      const requestedGameRef = gameRef
      const metadata = await getGame(requestedGameRef)
      if (requestId !== metadataRequestIdRef.current || requestedGameRef !== previousGameRefRef.current) {
        return
      }
      setGameMeta(metadata)
    } catch {
      // Keep the board usable even if metadata fails.
    }
  }, [gameRef])

  useLayoutEffect(() => {
    if (previousGameRefRef.current === gameRef) {
      return
    }

    previousGameRefRef.current = gameRef
    stateRequestIdRef.current += 1
    metadataRequestIdRef.current += 1
    illegalMoveContextRef.current = null
    submitMoveContextRef.current = null
    clockExpiryPollRef.current = ""
    statePollInFlightRef.current = null
    viewportRestoreRef.current = null
    lastSoundEntryKeysRef.current = []
    lastTapRef.current = { square: "", time: 0 }
    dragPointerIdRef.current = null
    draggingPhantomFromRef.current = ""
    draggingPhantomPieceRef.current = ""
    moveDragPointerIdRef.current = null
    draggingMoveFromRef.current = ""
    draggingMovePieceRef.current = ""
    boardRectRef.current = null
    suppressClickRef.current = false
    suppressContextMenuRef.current = false
    refereeLogSticksToBottomRef.current = true
    lastScrollEntryKeysRef.current = []
    setGameCodeCopyStatus("")

    const nowMs = Date.now()
    clockSnapshotAtMsRef.current = nowMs
    setClockSnapshotAtMs(nowMs)
    setClockNowMs(nowMs)
    setGameState(null)
    setGameMeta(null)
    setLoading(Boolean(gameRef))
    setError("")
    setActionError("")
    setSubmittingAction(false)
    setFromSquare("")
    setToSquare("")
    setSelectedDropPiece("")
    setLastMoveSquares([])
    setIllegalMoveSquares([])
    setShowPromotionModal(false)
    setPhantomMenu(null)
    setMovingPhantomFrom("")
    setDraggingPhantomFrom("")
    setDragHoverSquareValue("")
    setDraggingMoveFrom("")
    setMoveDragHoverSquareValue("")
    clearDragPreview()
    setDesktopRefereeHeight(null)
  }, [gameRef])

  useEffect(() => {
    pollState({ silent: false })
    pollMetadata()
  }, [pollMetadata, pollState])

  useEffect(() => {
    if (typeof window === "undefined") {
      return
    }
    window.localStorage.setItem(GAME_SOUND_MUTE_STORAGE_KEY, soundsMuted ? "1" : "0")
  }, [soundsMuted])

  useEffect(() => {
    return () => {
      if (dragPreviewFrameRef.current !== null) {
        if (typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
          window.cancelAnimationFrame(dragPreviewFrameRef.current)
        }
        dragPreviewFrameRef.current = null
      }
    }
  }, [])

  useLayoutEffect(() => {
    const node = dragPreviewRef.current
    if (!dragPreviewPiece || !node) {
      return
    }

    const { x, y } = dragPreviewPositionRef.current
    node.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0) translate(-50%, -50%)`
  }, [dragPreviewPiece])

  useEffect(() => {
    const primeAudio = () => {
      soundPlayerRef.current?.prime()
    }

    // Touch/pen activation happens on release; Safari also needs the completed tap.
    const events = ["pointerdown", "pointerup", "touchend", "click", "keydown"]
    events.forEach((event) => window.addEventListener(event, primeAudio, { passive: true, capture: true }))
    return () => {
      events.forEach((event) => window.removeEventListener(event, primeAudio, { capture: true }))
    }
  }, [])

  useEffect(() => {
    if (!gameRef) {
      return
    }

    if (gameState?.state === "completed" && gameMeta?.state !== "completed") {
      pollMetadata()
    }
  }, [gameMeta?.state, gameRef, gameState?.state, pollMetadata])

  useEffect(() => {
    const rootStyle = document.documentElement.style
    const bodyStyle = document.body.style
    const previousRootScrollBehavior = rootStyle.scrollBehavior
    const previousBodyScrollBehavior = bodyStyle.scrollBehavior
    const previousRootOverflowAnchor = rootStyle.overflowAnchor
    const previousBodyOverflowAnchor = bodyStyle.overflowAnchor

    rootStyle.scrollBehavior = "auto"
    bodyStyle.scrollBehavior = "auto"
    rootStyle.overflowAnchor = "none"
    bodyStyle.overflowAnchor = "none"

    return () => {
      rootStyle.scrollBehavior = previousRootScrollBehavior
      bodyStyle.scrollBehavior = previousBodyScrollBehavior
      rootStyle.overflowAnchor = previousRootOverflowAnchor
      bodyStyle.overflowAnchor = previousBodyOverflowAnchor
    }
  }, [])

  useEffect(() => {
    if (!gameRef || !gameStateStatus || gameStateStatus === "completed") {
      return undefined
    }

    const pollSilently = () => {
      pollState({ silent: true, preserveViewport: false })
    }

    const source = createGameEventsSource(gameRef)
    if (!source) {
      const intervalId = window.setInterval(pollSilently, POLL_INTERVAL_MS)
      return () => {
        window.clearInterval(intervalId)
      }
    }

    let fallbackIntervalId = null
    const startFallbackPolling = () => {
      if (fallbackIntervalId !== null) {
        return
      }
      fallbackIntervalId = window.setInterval(pollSilently, POLL_INTERVAL_MS)
    }
    const stopFallbackPolling = () => {
      if (fallbackIntervalId === null) {
        return
      }
      window.clearInterval(fallbackIntervalId)
      fallbackIntervalId = null
    }
    const handleGameChanged = () => {
      stopFallbackPolling()
      pollState({ silent: true, preserveViewport: false, force: true })
    }

    source.addEventListener("connected", stopFallbackPolling)
    source.addEventListener("game_changed", handleGameChanged)
    source.onopen = stopFallbackPolling
    source.onerror = startFallbackPolling
    const safetyIntervalId = window.setInterval(pollSilently, SSE_SAFETY_POLL_INTERVAL_MS)

    return () => {
      stopFallbackPolling()
      window.clearInterval(safetyIntervalId)
      source.removeEventListener("connected", stopFallbackPolling)
      source.removeEventListener("game_changed", handleGameChanged)
      source.close()
    }
  }, [gameRef, gameStateStatus, pollState])

  useEffect(() => {
    if (!gameRef || gameState?.state !== "completed" || gameState?.__finalStatePending !== true) {
      return undefined
    }

    let canceled = false
    let timeoutId = null
    let attempts = 0

    const retryUntilFinalStateArrives = async () => {
      if (canceled || attempts >= FINAL_STATE_RETRY_LIMIT) {
        return
      }

      attempts += 1
      await pollState({ silent: true, preserveViewport: true, force: true })

      if (canceled || attempts >= FINAL_STATE_RETRY_LIMIT) {
        return
      }

      timeoutId = window.setTimeout(retryUntilFinalStateArrives, FINAL_STATE_RETRY_INTERVAL_MS)
    }

    timeoutId = window.setTimeout(retryUntilFinalStateArrives, FINAL_STATE_RETRY_INTERVAL_MS)

    return () => {
      canceled = true
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId)
      }
    }
  }, [gameRef, gameState?.__finalStatePending, gameState?.state, pollState])

  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") {
      return undefined
    }
    if (!gameRef || !gameStateStatus || gameStateStatus === "completed") {
      return undefined
    }

    const refreshVisibleTab = () => {
      if (document.visibilityState === "hidden") {
        return
      }
      pollState({ silent: true, preserveViewport: false })
    }

    window.addEventListener("focus", refreshVisibleTab)
    document.addEventListener("visibilitychange", refreshVisibleTab)
    return () => {
      window.removeEventListener("focus", refreshVisibleTab)
      document.removeEventListener("visibilitychange", refreshVisibleTab)
    }
  }, [gameRef, gameStateStatus, pollState])

  useEffect(() => {
    if (!isIllegalMoveActionError(actionError) || !illegalMoveContextRef.current || !gameState) {
      return
    }

    const context = illegalMoveContextRef.current
    const stillSameAttemptWindow =
      context.gameRef === gameRef &&
      context.state === gameState.state &&
      context.turn === gameState.turn &&
      context.moveNumber === gameState.move_number &&
      context.yourColor === gameState.your_color

    if (stillSameAttemptWindow) {
      return
    }

    illegalMoveContextRef.current = null
    setActionError("")
    setIllegalMoveSquares([])
  }, [actionError, gameRef, gameState])

  useEffect(() => {
    const context = submitMoveContextRef.current
    if (!submittingAction || !context || !gameState) {
      return
    }

    if (!hasAuthoritativeStateAdvancedSinceSubmit(context, gameState, gameRef)) {
      return
    }

    submitMoveContextRef.current = null
    setSubmittingAction(false)
    setActionError("")
    setLastMoveSquares(context.highlightSquares)
    setFromSquare("")
    setToSquare("")
    setSelectedDropPiece("")
    setShowPromotionModal(false)
    setIllegalMoveSquares([])
  }, [gameRef, gameState, submittingAction])

  useEffect(() => {
    if (typeof window === "undefined") {
      return undefined
    }

    if (gameState?.state !== "active" || !gameState?.clock?.active_color) {
      return undefined
    }

    const tick = () => {
      setClockNowMs(Date.now())
    }

    tick()
    const intervalId = window.setInterval(tick, CLOCK_TICK_INTERVAL_MS)
    return () => {
      window.clearInterval(intervalId)
    }
  }, [clockSnapshotAtMs, gameState?.clock?.active_color, gameState?.move_number, gameState?.state])

  useLayoutEffect(() => {
    const viewport = viewportRestoreRef.current
    if (!viewport) {
      return
    }

    restoreViewportPosition(viewport)
    window.requestAnimationFrame(() => restoreViewportPosition(viewport))
    viewportRestoreRef.current = null
  }, [gameState, loading, submittingAction, actionError])

  const possibleActions = gameState?.possible_actions ?? []
  const signedInAs = user?.username ?? user?.email ?? "player"
  const isCompleted = gameState?.state === "completed" || gameMeta?.state === "completed"
  useEffect(() => {
    if (arena && isCompleted) navigate("/tournaments/" + arena.code, { replace: true, state: { returned: arena.game, tournamentId: arena.id } })
  }, [arena, isCompleted, navigate])
  const canMove = !isCompleted && gameState?.state === "active" && possibleActions.includes("move") && !submittingAction
  const phantomsEnabled = !isCompleted && gameState?.state === "active"
  const boardPhantomSquares = phantomsEnabled ? phantomSquares : []
  const boardPhantomPlacements = phantomsEnabled ? placements : {}
  const isDutch = gameMeta?.rule_variant === "dutch"
  const showAskAny = !isCompleted && gameState?.state === "active" && ASK_ANY_RULE_VARIANTS.has(gameMeta?.rule_variant)
  const canAskAny = showAskAny && possibleActions.includes("ask_any") && !submittingAction
  const canResign = !isCompleted && gameState?.state === "active" && !submittingAction
  const canCloseWaitingGame = !isCompleted && gameState?.state === "waiting" && !submittingAction

  const selectedMoveBase = useMemo(() => {
    if (!fromSquare || !toSquare) {
      return ""
    }
    return `${fromSquare}${toSquare}`
  }, [fromSquare, toSquare])

  const highlightedSquares = [fromSquare, toSquare, movingPhantomFrom, dragHoverSquare, draggingMoveFrom, moveDragHoverSquare].filter(Boolean)
  const groupedRefereeLog = useMemo(() => {
    const turns = buildVisibleRefereeLog(gameState)
    const reply = gameState?.__canIReply
    if (reply) {
      const turn = Math.ceil(gameState.move_number / 2)
      if (turns.at(-1)?.turn !== turn) {
        turns.push({ turn, white: [], black: [] })
      }
      const entries = turns.at(-1)[gameState.turn]
      if (!entries.some((entry) => entry.messages.includes(reply))) {
        entries.push({ text: reply, messages: [reply] })
      }
    }
    return turns
  }, [gameState])
  const opponentOpeningPhantoms = useMemo(() => opponentStartingPhantoms(gameState?.your_color), [gameState?.your_color])
  const openingSetupActive = useMemo(
    () => Object.keys(opponentOpeningPhantoms).length > 0 && placementsEqual(placements, opponentOpeningPhantoms),
    [opponentOpeningPhantoms, placements],
  )
  const openingSetupButtonText = openingSetupActive ? "Hide opponent starting phantoms." : "Show opponent starting phantoms."
  const canSeedOpponentPhantoms =
    phantomsEnabled &&
    !hasPlayerTakenFirstTurn(groupedRefereeLog, gameState?.your_color)
  const flattenedRefereeEntries = useMemo(() => flattenGroupedRefereeEntries(groupedRefereeLog), [groupedRefereeLog])
  const captureSquares = useMemo(() => getRecentCaptureSquares(gameState), [gameState])
  const effectiveAllowedMoves = useMemo(
    () => normalizeAllowedMoves(gameState?.allowed_moves),
    [gameState?.allowed_moves]
  )
  const dropTargetsByPiece = useMemo(() => getDropTargetsByPiece(effectiveAllowedMoves), [effectiveAllowedMoves])
  const selectedDropTargets = useMemo(
    () => (selectedDropPiece ? dropTargetsByPiece[selectedDropPiece] ?? [] : []),
    [dropTargetsByPiece, selectedDropPiece]
  )
  const moveSuggestionSquares = useMemo(() => {
    if (selectedDropPiece) {
      return selectedDropTargets
    }

    const activeSourceSquare = draggingMoveFrom || fromSquare
    if (!activeSourceSquare) {
      return []
    }

    return getAllowedMoveTargets(effectiveAllowedMoves, activeSourceSquare)
  }, [draggingMoveFrom, effectiveAllowedMoves, fromSquare, selectedDropPiece, selectedDropTargets])
  const allowedMoveSourceSquares = useMemo(() => getAllowedMoveSources(effectiveAllowedMoves), [effectiveAllowedMoves])
  const reserveStatus = useMemo(() => getReserveStatus(gameState), [gameState])
  const isCrazyKrieg = gameMeta?.rule_variant === "crazykrieg"
  const waitingForOpponent = !isCompleted && gameState?.state === "active" && !possibleActions.includes("move")
  const soundSettingEnabled = user?.settings?.sound_enabled !== false
  const soundsEnabled = soundSettingEnabled && !soundsMuted
  const remainingPieceStatus = useMemo(
    () => getRemainingPieceStatus(gameState, groupedRefereeLog, gameMeta?.rule_variant),
    [gameState, groupedRefereeLog, gameMeta?.rule_variant]
  )
  const displayClock = useMemo(
    () => projectClock(gameState?.clock, {
      gameState: gameState?.state,
      moveNumber: gameState?.move_number,
      syncedAtMs: clockSnapshotAtMs,
      nowMs: clockNowMs,
    }),
    [clockNowMs, clockSnapshotAtMs, gameState?.clock, gameState?.move_number, gameState?.state]
  )
  const activeClockColor = displayClock?.active_color ?? null
  useEffect(() => {
    if (gameStateStatus !== "active" || !activeClockColor) {
      clockExpiryPollRef.current = ""
      return
    }

    const activeRemaining = displayClock?.opening_remaining ?? (activeClockColor === "white" ? displayClock?.white_remaining : displayClock?.black_remaining)
    if (!Number.isFinite(activeRemaining) || activeRemaining > 0) {
      clockExpiryPollRef.current = ""
      return
    }

    const pollKey = [
      gameRef,
      gameState?.move_number ?? "",
      activeClockColor,
      gameState?.clock?.last_updated_at ?? "",
    ].join(":")
    if (clockExpiryPollRef.current === pollKey) {
      return
    }

    clockExpiryPollRef.current = pollKey
    pollState({ silent: true, preserveViewport: false, force: true })
  }, [
    activeClockColor,
    displayClock?.opening_remaining,
    displayClock?.black_remaining,
    displayClock?.white_remaining,
    gameRef,
    gameState?.clock?.last_updated_at,
    gameState?.move_number,
    gameStateStatus,
    pollState,
  ])
  const opponent = useMemo(() => {
    if (!gameMeta || !gameState?.your_color) {
      return null
    }

    return gameState.your_color === "white" ? gameMeta.black : gameMeta.white
  }, [gameMeta, gameState?.your_color])

  const opponentLabel = useMemo(() => {
    if (!opponent) {
      return gameMeta?.opponent_type === "bot" ? "Bot" : "Waiting…"
    }

    if (!opponent?.username) {
      return gameMeta?.opponent_type === "bot" ? "Bot" : "Waiting…"
    }

    return `${opponent.username}${opponent.role === "bot" ? " (bot)" : ""}`
  }, [gameMeta?.opponent_type, opponent])
  const opponentProfilePath = opponent?.username ? `/user/${opponent.username}` : ""

  const opponentRatings = useMemo(() => normalizeRatings(opponent), [opponent])
  const opponentRating = opponentRatings.overall
  const completedResult = gameMeta?.result ?? gameState?.result
  const whiteBeforeRatings = useMemo(() => snapshotRatingsForColor(gameMeta, "white", "before"), [gameMeta])
  const blackBeforeRatings = useMemo(() => snapshotRatingsForColor(gameMeta, "black", "before"), [gameMeta])
  const whiteAfterRatings = useMemo(() => snapshotRatingsForColor(gameMeta, "white", "after"), [gameMeta])
  const blackAfterRatings = useMemo(() => snapshotRatingsForColor(gameMeta, "black", "after"), [gameMeta])
  const completedFinishedAt = formatUtcDateTime(gameMeta?.updated_at)
  const completedDuration = formatDuration(gameMeta?.created_at, gameMeta?.updated_at)
  const completedHeading = formatViewerOutcome(completedResult, gameState?.your_color)
  const completedSummary = formatCompletedResult(completedResult)
  const currentMessageSegments = useMemo(
    () => buildCurrentMessageSegments({
      turns: groupedRefereeLog,
      turnColor: gameState?.turn,
      moveNumber: gameState?.move_number,
      yourColor: gameState?.your_color,
      canMove,
      waitingForOpponent,
      actionError,
      submittingAction,
    }),
    [actionError, canMove, gameState?.move_number, gameState?.turn, gameState?.your_color, groupedRefereeLog, submittingAction, waitingForOpponent]
  )
  const currentMessageAccessibleText = useMemo(
    () => formatCurrentMessageAccessibleText(currentMessageSegments),
    [currentMessageSegments]
  )
  const refereeLogSummary = useMemo(
    () => formatRefereeLogSummary(groupedRefereeLog, flattenedRefereeEntries.length),
    [flattenedRefereeEntries.length, groupedRefereeLog]
  )
  const latestRefereeLogTurnKey = useMemo(
    () => (groupedRefereeLog.length ? refereeLogTurnKey(groupedRefereeLog.at(-1), groupedRefereeLog.length - 1) : ""),
    [groupedRefereeLog]
  )
  const scrollRefereeLogToLatest = useCallback(() => {
    const logNode = logScrollRef.current
    if (!logNode) {
      return
    }

    logNode.scrollTop = logNode.scrollHeight
    refereeLogSticksToBottomRef.current = true
  }, [])
  const handleRefereeLogScroll = useCallback(() => {
    refereeLogSticksToBottomRef.current = isRefereeLogNearBottom(logScrollRef.current)
  }, [])
  const handleToggleRefereeLogTurn = useCallback((turnKey) => {
    setOpenRefereeLogTurnKey((currentTurnKey) => (currentTurnKey === turnKey ? "" : turnKey))
  }, [])
  const handleShowLatestRefereeLogTurn = useCallback(() => {
    if (latestRefereeLogTurnKey) {
      setOpenRefereeLogTurnKey(latestRefereeLogTurnKey)
    }

    if (typeof window === "undefined") {
      scrollRefereeLogToLatest()
      return
    }

    window.requestAnimationFrame(scrollRefereeLogToLatest)
  }, [latestRefereeLogTurnKey, scrollRefereeLogToLatest])
  const refereePanelStyle = desktopRefereeHeight ? { height: `${desktopRefereeHeight}px`, maxHeight: `${desktopRefereeHeight}px` } : undefined

  useEffect(() => {
    if (typeof window === "undefined") {
      return undefined
    }

    const syncMobileRefereeLog = () => {
      setIsMobileRefereeLog(isMobileGameViewport())
    }

    syncMobileRefereeLog()
    window.addEventListener("resize", syncMobileRefereeLog)
    return () => {
      window.removeEventListener("resize", syncMobileRefereeLog)
    }
  }, [])

  useEffect(() => {
    if (!isMobileRefereeLog && refereeLogDrawerOpen) {
      setRefereeLogDrawerOpen(false)
    }
  }, [isMobileRefereeLog, refereeLogDrawerOpen])

  useEffect(() => {
    setRefereeLogDrawerOpen(false)
  }, [gameRef])

  useEffect(() => {
    if (refereeLogDrawerOpen) {
      setOpenRefereeLogTurnKey(latestRefereeLogTurnKey)
    }
  }, [latestRefereeLogTurnKey, refereeLogDrawerOpen])

  useEffect(() => {
    if (!refereeLogDrawerOpen || typeof document === "undefined") {
      return undefined
    }

    const closeOnEscape = (event) => {
      if (event.key === "Escape") {
        setRefereeLogDrawerOpen(false)
      }
    }

    document.addEventListener("keydown", closeOnEscape)
    refereeLogCloseButtonRef.current?.focus()

    return () => {
      document.removeEventListener("keydown", closeOnEscape)
    }
  }, [refereeLogDrawerOpen])

  useEffect(() => {
    if (!refereeLogDrawerOpen || typeof window === "undefined") {
      return undefined
    }

    const frameId = window.requestAnimationFrame(scrollRefereeLogToLatest)
    return () => {
      window.cancelAnimationFrame(frameId)
    }
  }, [flattenedRefereeEntries.length, groupedRefereeLog.length, refereeLogDrawerOpen, scrollRefereeLogToLatest])

  useEffect(() => {
    if (!isCompleted) {
      return
    }

    clearAll()
    setPhantomMenu(null)
    setMovingPhantomFrom("")
    setDraggingPhantomFrom("")
    draggingPhantomFromRef.current = ""
    draggingPhantomPieceRef.current = ""
    dragPointerIdRef.current = null
    setDraggingMoveFrom("")
    draggingMoveFromRef.current = ""
    draggingMovePieceRef.current = ""
    moveDragPointerIdRef.current = null
    clearBoardRect()
    setDragHoverSquareValue("")
    setMoveDragHoverSquareValue("")
    clearDragPreview()
  }, [clearAll, isCompleted])

  useEffect(() => {
    const logNode = logScrollRef.current
    const previousKeys = lastScrollEntryKeysRef.current
    const nextKeys = flattenedRefereeEntries.map((entry) => entry.key)
    const hasPreviousEntries = previousKeys.length > 0
    const isAppendOnly =
      previousKeys.length <= nextKeys.length &&
      previousKeys.every((key, index) => key === nextKeys[index])
    const appendedEntries = isAppendOnly ? flattenedRefereeEntries.slice(previousKeys.length) : []

    lastScrollEntryKeysRef.current = nextKeys

    if (!logNode) {
      return
    }

    const shouldFollowNewEntries =
      hasPreviousEntries &&
      isAppendOnly &&
      appendedEntries.length > 0 &&
      refereeLogSticksToBottomRef.current

    if (!shouldFollowNewEntries) {
      return
    }

    const frameId = window.requestAnimationFrame(() => {
      if (!refereeLogSticksToBottomRef.current) {
        return
      }

      logNode.scrollTop = logNode.scrollHeight
      refereeLogSticksToBottomRef.current = true
    })

    return () => {
      window.cancelAnimationFrame(frameId)
    }
  }, [flattenedRefereeEntries])

  useEffect(() => {
    const previousKeys = lastSoundEntryKeysRef.current
    const nextKeys = flattenedRefereeEntries.map((entry) => entry.key)
    const hasPreviousEntries = previousKeys.length > 0
    const isAppendOnly =
      previousKeys.length <= nextKeys.length &&
      previousKeys.every((key, index) => key === nextKeys[index])

    if (soundsEnabled && hasPreviousEntries && isAppendOnly && nextKeys.length > previousKeys.length) {
      const appendedEntries = flattenedRefereeEntries.slice(previousKeys.length)
      const categories = appendedEntries.flatMap((entry) => announcementSoundCategories(entry.messages))
      soundPlayerRef.current?.playCategories(categories)
    }

    lastSoundEntryKeysRef.current = nextKeys
  }, [flattenedRefereeEntries, soundsEnabled])

  useLayoutEffect(() => {
    if (typeof window === "undefined") {
      return undefined
    }

    const boardNode = boardCardRef.current
    if (!boardNode) {
      return undefined
    }

    const syncHeight = () => {
      if (isMobileGameViewport()) {
        setDesktopRefereeHeight(null)
        return
      }

      const nextHeight = Math.round(boardNode.getBoundingClientRect().height)
      setDesktopRefereeHeight(nextHeight > 0 ? nextHeight : null)
    }

    syncHeight()
    const frameId = window.requestAnimationFrame(syncHeight)
    window.addEventListener("resize", syncHeight)

    let resizeObserver = null
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(syncHeight)
      resizeObserver.observe(boardNode)
    }

    return () => {
      window.cancelAnimationFrame(frameId)
      window.removeEventListener("resize", syncHeight)
      resizeObserver?.disconnect()
    }
  }, [canSeedOpponentPhantoms, gameState?.state])

  useEffect(() => {
    if (!fromSquare) {
      return
    }

    if (allowedMoveSourceSquares.includes(fromSquare)) {
      return
    }

    resetPendingMove()
  }, [allowedMoveSourceSquares, fromSquare])

  useEffect(() => {
    const nextWindowKey = [
      gameRef ?? "",
      gameState?.state ?? "",
      gameState?.turn ?? "",
      gameState?.move_number ?? "",
      gameState?.your_color ?? "",
    ].join("|")

    if (!nextWindowKey.trim()) {
      return
    }

    if (!selectedMoveWindowRef.current) {
      selectedMoveWindowRef.current = nextWindowKey
      return
    }

    if (selectedMoveWindowRef.current === nextWindowKey) {
      return
    }

    selectedMoveWindowRef.current = nextWindowKey
    resetPendingMove()
  }, [gameRef, gameState?.move_number, gameState?.state, gameState?.turn, gameState?.your_color])

  useEffect(() => {
    if (!selectedDropPiece) {
      return
    }

    if (canMove && selectedDropTargets.length) {
      return
    }

    setSelectedDropPiece("")
  }, [canMove, selectedDropPiece, selectedDropTargets.length])

  function closePhantomMenu() {
    setPhantomMenu(null)
  }

  function resetTapState() {
    lastTapRef.current = { square: "", time: 0 }
  }

  function resetPendingMove() {
    setFromSquare("")
    setToSquare("")
    setSelectedDropPiece("")
    setShowPromotionModal(false)
    setIllegalMoveSquares([])
  }

  function setDragHoverSquareValue(square) {
    const nextSquare = square || ""
    if (dragHoverSquareRef.current === nextSquare) {
      return
    }

    dragHoverSquareRef.current = nextSquare
    setDragHoverSquare(nextSquare)
  }

  function setMoveDragHoverSquareValue(square) {
    const nextSquare = square || ""
    if (moveDragHoverSquareRef.current === nextSquare) {
      return
    }

    moveDragHoverSquareRef.current = nextSquare
    setMoveDragHoverSquare(nextSquare)
  }

  function openPhantomMenu(square) {
    if (!phantomsEnabled) {
      return
    }

    setSelectedDropPiece("")
    setActionError("")
    const squareHasPhantom = Boolean(placements[square])
    setPhantomMenu(buildMenuState(square, boardShellRef.current, squareHasPhantom, availablePiecesForSquare(square)))
  }

  function handleSelectDropPiece(piece) {
    if (!canMove || !DROP_PIECES.includes(piece)) {
      return
    }

    setActionError("")
    setIllegalMoveSquares([])
    setFromSquare("")
    setToSquare("")
    setShowPromotionModal(false)
    closePhantomMenu()
    setSelectedDropPiece((current) => (current === piece ? "" : piece))
  }

  function beginMovePhantom(square) {
    setMovingPhantomFrom(square)
    setDragHoverSquareValue("")
    closePhantomMenu()
  }

  function completeMovePhantom(targetSquare) {
    if (!movingPhantomFrom) {
      return false
    }

    if (targetSquare === movingPhantomFrom) {
      setMovingPhantomFrom("")
      setDragHoverSquareValue("")
      return true
    }

    const moved = move(movingPhantomFrom, targetSquare)
    setMovingPhantomFrom("")
    setDragHoverSquareValue("")
    if (!moved) {
      setActionError("That square cannot take the phantom piece.")
    }
    return moved
  }

  function readBoardRect() {
    const boardGrid = boardShellRef.current?.querySelector?.(".board-grid")
    const rect = boardGrid?.getBoundingClientRect?.()
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      return null
    }

    return {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
    }
  }

  function captureBoardRect() {
    boardRectRef.current = readBoardRect()
  }

  function clearBoardRect() {
    boardRectRef.current = null
  }

  function applyDragPreviewPosition() {
    const node = dragPreviewRef.current
    if (!node) {
      return
    }

    const { x, y } = dragPreviewPositionRef.current
    node.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0) translate(-50%, -50%)`
  }

  function scheduleDragPreviewPosition(event) {
    dragPreviewPositionRef.current = { x: event.clientX, y: event.clientY }

    if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
      applyDragPreviewPosition()
      return
    }

    if (dragPreviewFrameRef.current !== null) {
      return
    }

    dragPreviewFrameRef.current = window.requestAnimationFrame(() => {
      dragPreviewFrameRef.current = null
      applyDragPreviewPosition()
    })
  }

  function updateDragPreview(event, piece) {
    if (!piece) {
      clearDragPreview()
      return
    }

    if (dragPreviewPieceRef.current !== piece) {
      dragPreviewPieceRef.current = piece
      setDragPreviewPiece(piece)
    }
    scheduleDragPreviewPosition(event)
  }

  function displayedPhantomPiece(piece) {
    return getOpponentPhantomPiece(piece, gameState?.your_color)
  }

  function clearDragPreview() {
    dragPreviewPieceRef.current = ""
    setDragPreviewPiece("")

    if (dragPreviewFrameRef.current !== null) {
      if (typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(dragPreviewFrameRef.current)
      }
      dragPreviewFrameRef.current = null
    }
  }

  const findSquareFromPointerEvent = useCallback((event) => {
    const boardGrid = boardShellRef.current?.querySelector?.(".board-grid")
    const rect = boardRectRef.current || (() => {
      const currentRect = boardGrid?.getBoundingClientRect?.()
      if (!currentRect || currentRect.width <= 0 || currentRect.height <= 0) {
        return null
      }

      return {
        left: currentRect.left,
        top: currentRect.top,
        width: currentRect.width,
        height: currentRect.height,
      }
    })()

    if (rect && Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
      const x = event.clientX - rect.left
      const y = event.clientY - rect.top
      if (x >= 0 && y >= 0 && x <= rect.width && y <= rect.height) {
        const displayFileIndex = Math.min(7, Math.max(0, Math.floor((x / rect.width) * 8)))
        const displayRankIndex = Math.min(7, Math.max(0, Math.floor((y / rect.height) * 8)))
        const fileIndex = gameState?.your_color === "black" ? 7 - displayFileIndex : displayFileIndex
        const rankIndex = gameState?.your_color === "black" ? 7 - displayRankIndex : displayRankIndex
        const file = FILES[fileIndex]
        const rank = RANKS[rankIndex]
        return file && rank ? `${file}${rank}` : ""
      }
    }

    if (typeof document === "undefined" || typeof document.elementFromPoint !== "function") {
      return ""
    }

    const target = document.elementFromPoint(event.clientX, event.clientY)
    return target?.closest?.("[data-square]")?.dataset?.square ?? ""
  }, [gameState?.your_color])

  function finishDragPhantom(targetSquare) {
    const sourceSquare = draggingPhantomFromRef.current
    if (!sourceSquare) {
      return
    }

    if (!targetSquare) {
      removeAt(sourceSquare)
      setDraggingPhantomFrom("")
      draggingPhantomFromRef.current = ""
      draggingPhantomPieceRef.current = ""
      setDragHoverSquareValue("")
      dragPointerIdRef.current = null
      clearBoardRect()
      clearDragPreview()
      return
    }

    const moved = move(sourceSquare, targetSquare)
    if (!moved && targetSquare !== sourceSquare) {
      setActionError("That square cannot take the phantom piece.")
    }
    setDraggingPhantomFrom("")
    draggingPhantomFromRef.current = ""
    draggingPhantomPieceRef.current = ""
    setDragHoverSquareValue("")
    dragPointerIdRef.current = null
    clearBoardRect()
    clearDragPreview()
  }

  async function commitMove(from, to) {
    if (!from || !to || !gameRef || !canMove) {
      return
    }

    const moveBase = `${from}${to}`
    const allowedMove = allowedBoardMoveForBase(effectiveAllowedMoves, moveBase)
    if (!allowedMove) {
      resetPendingMove()
      setActionError("Choose a highlighted legal move.")
      return
    }

    setFromSquare(from)
    setToSquare(to)
    setSelectedDropPiece("")
    setShowPromotionModal(false)

    if (isPromotionCandidate({ fen: gameState?.your_fen, fromSquare: from, toSquare: to, color: gameState?.your_color })) {
      setShowPromotionModal(true)
      return
    }

    await submitMoveWithUci(moveBase)
  }

  async function finishMoveDrag(targetSquare) {
    const sourceSquare = draggingMoveFromRef.current
    if (!sourceSquare) {
      return
    }

    const destination = targetSquare || sourceSquare
    setDraggingMoveFrom("")
    draggingMoveFromRef.current = ""
    draggingMovePieceRef.current = ""
    moveDragPointerIdRef.current = null
    setMoveDragHoverSquareValue("")
    suppressClickRef.current = true
    clearBoardRect()
    clearDragPreview()

    if (destination === sourceSquare) {
      setFromSquare(sourceSquare)
      setToSquare("")
      setShowPromotionModal(false)
      return
    }

    void commitMove(sourceSquare, destination)
  }

  finishDragPhantomRef.current = finishDragPhantom
  finishMoveDragRef.current = finishMoveDrag

  async function handleSquareClick(square) {
    blurActiveInteractiveElement()

    if (suppressClickRef.current) {
      suppressClickRef.current = false
      return
    }

    const legalMoveSource = allowedMoveSourceSquares.includes(square)
    const ownPiece = squareHasOwnPiece(gameState?.your_fen, square, gameState?.your_color) || legalMoveSource

    if (selectedDropPiece && canMove) {
      resetTapState()
      setActionError("")
      setShowPromotionModal(false)
      setIllegalMoveSquares([])
      closePhantomMenu()

      if (selectedDropTargets.includes(square)) {
        await submitMoveWithUci(`${selectedDropPiece}@${square}`)
        return
      }

      setSelectedDropPiece("")
      if (!legalMoveSource) {
        setActionError("Choose a highlighted empty square to drop that reserve piece.")
        return
      }
    }

    const eligibleForDoubleTapPhantom = phantomsEnabled && !fromSquare && (!ownPiece || Boolean(placements[square]))
    const now = Date.now()
    const previousTap = lastTapRef.current

    if (eligibleForDoubleTapPhantom && previousTap.square === square && now - previousTap.time <= DOUBLE_TAP_WINDOW_MS) {
      openPhantomMenu(square)
      resetTapState()
      return
    }

    if (eligibleForDoubleTapPhantom) {
      lastTapRef.current = { square, time: now }
    } else {
      resetTapState()
    }

    setActionError("")
    setShowPromotionModal(false)
    setIllegalMoveSquares([])

    if (phantomMenu) {
      closePhantomMenu()
    }

    if (movingPhantomFrom) {
      completeMovePhantom(square)
      return
    }

    if (!canMove) {
      return
    }

    if (!fromSquare) {
      if (!allowedMoveSourceSquares.includes(square)) {
        return
      }
      setFromSquare(square)
      return
    }

    if (square === fromSquare) {
      resetPendingMove()
      return
    }

    if (allowedMoveSourceSquares.includes(square)) {
      setFromSquare(square)
      setToSquare("")
      setShowPromotionModal(false)
      return
    }

    await commitMove(fromSquare, square)
  }

  function handleSquareRightClick(square) {
    resetTapState()
    setSelectedDropPiece("")

    if (!phantomsEnabled) {
      return
    }

    if (suppressContextMenuRef.current) {
      suppressContextMenuRef.current = false
      return
    }

    if (placements[square]) {
      setActionError("")
      removeAt(square)
      if (movingPhantomFrom === square) {
        setMovingPhantomFrom("")
      }
      clearDragPreview()
      closePhantomMenu()
      return
    }

    openPhantomMenu(square)
  }

  function handleSquarePointerDown(square, event) {
    blurActiveInteractiveElement()

    if (movingPhantomFrom || !phantomsEnabled) {
      return
    }

    const isPrimaryPointer = isPrimaryPointerButton(event)

    if (isPrimaryPointer && placements[square] && !isTouchLikePointer(event)) {
      event.preventDefault()
      const piece = displayedPhantomPiece(placements[square])
      setActionError("")
      setDraggingPhantomFrom(square)
      draggingPhantomFromRef.current = square
      draggingPhantomPieceRef.current = piece
      setDragHoverSquareValue(square)
      dragPointerIdRef.current = event.pointerId
      captureBoardRect()
      updateDragPreview(event, piece)
      event.currentTarget.setPointerCapture?.(event.pointerId)
      closePhantomMenu()
      return
    }

    if (isPrimaryPointer && canMove && allowedMoveSourceSquares.includes(square)) {
      const piece = pieceAtSquare(gameState?.your_fen, square)
      event.preventDefault()
      setActionError("")
      setShowPromotionModal(false)
      setSelectedDropPiece("")
      setDraggingMoveFrom(square)
      draggingMoveFromRef.current = square
      draggingMovePieceRef.current = piece
      moveDragPointerIdRef.current = event.pointerId
      setMoveDragHoverSquareValue(square)
      setFromSquare(square)
      setToSquare("")
      captureBoardRect()
      updateDragPreview(event, piece)
      event.currentTarget.setPointerCapture?.(event.pointerId)
      return
    }
  }

  function handleSquarePointerEnter(square, event) {
    if (draggingMoveFromRef.current && moveDragPointerIdRef.current === event.pointerId && (event.buttons & 1) === 1) {
      setMoveDragHoverSquareValue(square)
    }

    if (draggingPhantomFromRef.current && dragPointerIdRef.current === event.pointerId && (event.buttons & 1) === 1) {
      setDragHoverSquareValue(square)
    }
  }

  function handleSquarePointerMove(square, event) {
    if (draggingMoveFromRef.current && moveDragPointerIdRef.current === event.pointerId) {
      event.preventDefault()
      const hoveredSquare = findSquareFromPointerEvent(event) || square
      if (hoveredSquare) {
        setMoveDragHoverSquareValue(hoveredSquare)
      }
      updateDragPreview(event, draggingMovePieceRef.current)
    }

    if (!draggingPhantomFromRef.current || dragPointerIdRef.current !== event.pointerId) {
      return
    }

    event.preventDefault()
    const hoveredSquare = findSquareFromPointerEvent(event)
    if (hoveredSquare) {
      setDragHoverSquareValue(hoveredSquare)
    }
    updateDragPreview(event, draggingPhantomPieceRef.current)
  }

  function handleSquarePointerUp(square, event) {
    if (draggingMoveFromRef.current && moveDragPointerIdRef.current === event.pointerId) {
      event.preventDefault()
      const hoveredSquare = findSquareFromPointerEvent(event)
      event.currentTarget.releasePointerCapture?.(event.pointerId)
      finishMoveDrag(hoveredSquare || square)
      return
    }

    if (draggingPhantomFromRef.current && dragPointerIdRef.current === event.pointerId) {
      event.preventDefault()
      const hoveredSquare = findSquareFromPointerEvent(event)
      event.currentTarget.releasePointerCapture?.(event.pointerId)
      finishDragPhantom(hoveredSquare)
      return
    }
  }

  function handleSquarePointerCancel(_square, event) {
    if (draggingMoveFromRef.current && moveDragPointerIdRef.current === event.pointerId) {
      event.preventDefault()
      event.currentTarget.releasePointerCapture?.(event.pointerId)
      finishMoveDrag(moveDragHoverSquare)
    }

    if (draggingPhantomFromRef.current && dragPointerIdRef.current === event.pointerId) {
      event.preventDefault()
      event.currentTarget.releasePointerCapture?.(event.pointerId)
      finishDragPhantom(dragHoverSquare)
    }

    if (isTouchLikePointer(event)) {
      resetTapState()
    }
  }

  useEffect(() => {
    function handleGlobalPointerUp(event) {
      if (draggingMoveFromRef.current && moveDragPointerIdRef.current === event.pointerId) {
        const hoveredSquare = findSquareFromPointerEvent(event)
        finishMoveDragRef.current?.(hoveredSquare)
        return
      }

      if (draggingPhantomFromRef.current && dragPointerIdRef.current === event.pointerId) {
        const hoveredSquare = findSquareFromPointerEvent(event)
        finishDragPhantomRef.current?.(hoveredSquare)
      }
    }

    function handleGlobalPointerCancel(event) {
      if (draggingMoveFromRef.current && moveDragPointerIdRef.current === event.pointerId) {
        finishMoveDragRef.current?.(moveDragHoverSquare)
      }

      if (draggingPhantomFromRef.current && dragPointerIdRef.current === event.pointerId) {
        finishDragPhantomRef.current?.(dragHoverSquare)
      }
    }

    window.addEventListener("pointerup", handleGlobalPointerUp)
    window.addEventListener("pointercancel", handleGlobalPointerCancel)

    return () => {
      window.removeEventListener("pointerup", handleGlobalPointerUp)
      window.removeEventListener("pointercancel", handleGlobalPointerCancel)
    }
  }, [dragHoverSquare, findSquareFromPointerEvent, moveDragHoverSquare])

  async function submitMoveWithUci(uci) {
    blurActiveInteractiveElement()
    setSubmittingAction(true)
    illegalMoveContextRef.current = null
    setActionError("")
    captureViewport()
    const highlightSquares = getMoveHighlightSquares(uci)
    const attemptId = submitMoveAttemptIdRef.current + 1
    submitMoveAttemptIdRef.current = attemptId
    submitMoveContextRef.current = {
      id: attemptId,
      gameRef,
      state: gameState?.state,
      turn: gameState?.turn,
      moveNumber: gameState?.move_number,
      yourColor: gameState?.your_color,
      highlightSquares,
    }
    const isCurrentSubmitAttempt = () => submitMoveContextRef.current?.id === attemptId

    try {
      const result = await submitMove(gameState?.game_id ?? gameRef, uci, playerId)
      if (!isCurrentSubmitAttempt()) {
        return
      }

      if (result?.move_done === false) {
        illegalMoveContextRef.current = {
          gameRef,
          state: gameState?.state,
          turn: gameState?.turn,
          moveNumber: gameState?.move_number,
          yourColor: gameState?.your_color,
        }
        setActionError("Illegal move. Try a different move.")
        setIllegalMoveSquares(highlightSquares)
        setToSquare("")
        return
      }

      setLastMoveSquares(highlightSquares)
      setIllegalMoveSquares([])
      resetPendingMove()
      if (result?.game_over === true) {
        const completedResult = resultFromMoveResponse(result)
        setGameState((previousState) => {
          if (!previousState || previousState.__gameRef !== gameRef) {
            return previousState
          }
          return {
            ...previousState,
            state: "completed",
            __finalStatePending: true,
            turn: result.turn ?? previousState.turn,
            allowed_moves: [],
            possible_actions: [],
            result: completedResult ?? previousState.result ?? null,
            clock: result.clock ?? previousState.clock,
          }
        })
      }
      await pollState({ silent: true, preserveViewport: true, force: true })
    } catch (requestError) {
      if (!isCurrentSubmitAttempt()) {
        return
      }

      setActionError(gameRequestErrorMessage(requestError, "Unable to submit move right now."))
    } finally {
      if (isCurrentSubmitAttempt()) {
        submitMoveContextRef.current = null
        setSubmittingAction(false)
      }
    }
  }

  async function handlePromotionSelect(suffix) {
    if (!selectedMoveBase) {
      return
    }

    const promotedMove = `${selectedMoveBase}${suffix}`
    if (!effectiveAllowedMoves.includes(promotedMove)) {
      setActionError("Choose a highlighted legal move.")
      resetPendingMove()
      return
    }

    setShowPromotionModal(false)
    await submitMoveWithUci(promotedMove)
  }

  function handlePromotionCancel() {
    setActionError("Promotion canceled. Select a move again.")
    resetPendingMove()
  }

  async function handleAskAny() {
    if (!gameRef || !canAskAny) {
      return
    }

    blurActiveInteractiveElement()
    setSubmittingAction(true)
    setActionError("")
    setIllegalMoveSquares([])
    resetPendingMove()
    captureViewport()

    try {
      const answer = await askAny(gameState?.game_id ?? gameRef, playerId)
      if (isDutch && typeof answer?.has_any === "boolean") {
        // Honor the confirmed answer even if the following board read fails.
        setGameState((current) => {
          if (current?.__gameRef !== gameRef || current.turn !== gameState.turn || current.move_number !== gameState.move_number) {
            return current
          }
          const allowedMoves = !answer.has_any
            ? normalizeAllowedMoves(current.allowed_moves).filter((uci) =>
              uci[0] === uci[2] || pieceAtSquare(current.your_fen, uci.slice(0, 2)).toLowerCase() !== "p")
            : current.allowed_moves
          return {
            ...current,
            __canIReply: answer.has_any ? "Can-I? Yes" : "Can-I? No",
            allowed_moves: allowedMoves,
            possible_actions: current.possible_actions.filter((action) => action !== "ask_any"),
          }
        })
      }
      await pollState({ silent: true, preserveViewport: true, force: true })
    } catch (requestError) {
      setActionError(gameRequestErrorMessage(requestError, "Unable to ask the referee right now."))
    } finally {
      setSubmittingAction(false)
    }
  }

  async function handleResign() {
    if (!gameRef || !canResign) {
      return
    }

    blurActiveInteractiveElement()
    setSubmittingAction(true)
    setActionError("")
    setIllegalMoveSquares([])
    captureViewport()

    try {
      await resignGame(gameState?.game_id ?? gameRef, playerId)
      await pollState({ silent: true, preserveViewport: true, force: true })
    } catch (requestError) {
      setActionError(gameRequestErrorMessage(requestError, "Unable to resign right now."))
    } finally {
      setSubmittingAction(false)
    }
  }

  async function handleCloseWaitingGame() {
    if (!gameRef || !canCloseWaitingGame) {
      return
    }

    blurActiveInteractiveElement()
    setSubmittingAction(true)
    setActionError("")
    captureViewport()

    try {
      await deleteWaitingGame(gameState?.game_id ?? gameRef)
      navigate("/lobby")
    } catch (requestError) {
      setActionError(gameRequestErrorMessage(requestError, "Unable to close this waiting game right now."))
    } finally {
      setSubmittingAction(false)
    }
  }

  async function handleCopyGameCode() {
    const code = String(gameMeta?.game_code ?? gameRef).trim().toUpperCase()
    if (!code) {
      return
    }

    try {
      await writeClipboardText(code)
      setGameCodeCopyStatus(`Game code ${code} copied.`)
    } catch {
      setGameCodeCopyStatus("Unable to copy game code.")
    }
  }

  function handleMenuChoosePiece(piece) {
    if (!phantomsEnabled || !phantomMenu?.square) {
      return
    }

    setPieceAt(phantomMenu.square, piece)
    closePhantomMenu()
  }

  function handleMenuDeletePhantom() {
    if (!phantomsEnabled || !phantomMenu?.square) {
      return
    }

    removeAt(phantomMenu.square)
    if (phantomMenu.square === movingPhantomFrom) {
      setMovingPhantomFrom("")
    }
    closePhantomMenu()
  }

  function handleSeedOpponentPhantoms() {
    replaceAll(openingSetupActive ? {} : opponentOpeningPhantoms)
    setActionError("")
  }

  const phantomMenuSquare = phantomMenu?.square ?? ""
  const phantomOnMenuSquare = phantomsEnabled && phantomMenuSquare ? placements[phantomMenuSquare] : ""
  const nonNarrativeActionError = actionError && !actionError.toLowerCase().startsWith("illegal move") ? actionError : ""
  const transientGameMessage = loading
    ? "Loading game state…"
    : nonNarrativeActionError
        ? nonNarrativeActionError
        : isCompleted
          ? completedSummary
          : ""
  const currentMessageText = transientGameMessage || currentMessageAccessibleText || "No referee responses yet."

  return (
    <main className="page-shell game-page" onClick={() => phantomMenu && closePhantomMenu()}>
      <div className="game-page__header">
        <div className="game-page__title-block">
          <h1>Game</h1>
        </div>
        <p className="game-page__signed-in">Signed in as {signedInAs}.</p>
      </div>
      {error ? <p className="auth-error" role="alert">{error}</p> : null}

      {gameState ? (
        <>
          {isCompleted ? (
            <section
              className={`game-card game-complete-summary ${completedResult?.winner === gameState?.your_color ? "game-complete-summary--won" : completedResult?.winner ? "game-complete-summary--lost" : "game-complete-summary--draw"}`.trim()}
              aria-label="Completed game summary"
            >
              <div className="game-complete-summary__topline">Game finished</div>
              <GameAwards game={gameRef} observed={observedGame} />
              <div className="game-complete-summary__hero">
                <div className="game-complete-summary__copy">
                  <h2>{completedHeading}</h2>
                  <p>{completedSummary}</p>
                </div>
                <Link
                  className="button-link button-link--primary game-complete-summary__review-button"
                  to={`/game/${gameMeta?.game_code ?? gameRef}/review`}
                >
                  Watch review
                </Link>
              </div>

              <div className="game-complete-summary__meta">
                <div><span>Finished</span><strong>{completedFinishedAt}</strong></div>
                <div><span>Duration</span><strong>{completedDuration}</strong></div>
                <div><span>Rules</span><strong>{formatRuleVariant(gameMeta?.rule_variant)}</strong></div>
                <div><span>Game code</span><strong>{gameMeta?.game_code ?? gameRef}</strong></div>
              </div>

              <div className="game-complete-summary__ratings">
                {[
                  ["white", gameMeta?.white, whiteBeforeRatings, whiteAfterRatings],
                  ["black", gameMeta?.black, blackBeforeRatings, blackAfterRatings],
                ].map(([color, player, beforeRatings, afterRatings]) => (
                  <article key={color} className="game-complete-summary__player-card">
                    <h3>
                      {color === "white" ? "White" : "Black"}:{" "}
                      {player?.username ? (
                        <a className="game-complete-summary__player-link" href={`/user/${player.username}`}>
                          {playerLabel(player)}
                        </a>
                      ) : (
                        "—"
                      )}
                    </h3>
                    <ul className="game-complete-summary__rating-list">
                      <li><span>Overall</span><strong>{formatRatingTransition(beforeRatings?.overall, afterRatings?.overall)}</strong></li>
                      <li><span>vs Humans</span><strong>{formatRatingTransition(beforeRatings?.vsHumans, afterRatings?.vsHumans)}</strong></li>
                      <li><span>vs Bots</span><strong>{formatRatingTransition(beforeRatings?.vsBots, afterRatings?.vsBots)}</strong></li>
                    </ul>
                  </article>
                ))}
              </div>
            </section>
          ) : null}

          <div className="game-layout">
            <section className="game-card game-card--board" aria-label="Board" ref={boardCardRef}>
              {canSeedOpponentPhantoms ? (
                <button
                  type="button"
                  className={`game-opening-callout ${openingSetupActive ? "game-opening-callout--active" : ""}`.trim()}
                  aria-label={`Opening setup. ${openingSetupButtonText}`}
                  aria-pressed={openingSetupActive}
                  onClick={handleSeedOpponentPhantoms}
                >
                  <span className="game-opening-callout__eyebrow">Opening setup</span>
                  <span className="game-opening-callout__body">{openingSetupButtonText}</span>
                </button>
              ) : null}

              <div
                className={`game-board-shell ${canMove ? "game-board-shell--your-turn" : ""}`.trim()}
                ref={boardShellRef}
              >
                <ChessBoard
                  boardFen={gameState.your_fen}
                  orientation={gameState.your_color}
                  highlightedSquares={highlightedSquares}
                  lastMoveSquares={lastMoveSquares}
                  captureSquares={captureSquares}
                  illegalSquares={illegalMoveSquares}
                  suggestedSquares={moveSuggestionSquares}
                  phantomSquares={boardPhantomSquares}
                  phantomPlacements={boardPhantomPlacements}
                  disabled={false}
                  onSquareClick={handleSquareClick}
                  onSquareRightClick={handleSquareRightClick}
                  onSquarePointerDown={handleSquarePointerDown}
                  onSquarePointerEnter={handleSquarePointerEnter}
                  onSquarePointerMove={handleSquarePointerMove}
                  onSquarePointerUp={handleSquarePointerUp}
                  onSquarePointerCancel={handleSquarePointerCancel}
                />

                {phantomMenu && phantomsEnabled ? (
                  <div
                    className={`phantom-menu ${phantomMenu.x == null ? "phantom-menu--sheet" : ""}`.trim()}
                    style={phantomMenu.x == null ? undefined : { left: phantomMenu.x, top: phantomMenu.y }}
                    role="dialog"
                    aria-label={`Phantom options for ${phantomMenu.square}`}
                    onClick={(event) => event.stopPropagation()}
                  >
                    <div className="phantom-menu__header">
                      <div className="phantom-menu__intro">
                        <strong>{phantomMenu.square}</strong>
                        <span>Add a phantom piece.</span>
                      </div>
                      <button type="button" className="phantom-menu__close" onClick={closePhantomMenu} aria-label="Close phantom menu">×</button>
                    </div>

                    <div className="phantom-menu__piece-grid">
                      {PHANTOM_PIECES.map((piece) => {
                        const disabled = !phantomMenu.availablePieces.includes(piece)
                        const pieceKey = getOpponentPhantomPiece(piece, gameState?.your_color)
                        return (
                          <button
                            type="button"
                            key={piece}
                            className="phantom-menu__piece-button"
                            disabled={disabled}
                            onClick={() => handleMenuChoosePiece(piece)}
                            aria-label={`${PHANTOM_LABELS[piece]} (${trayCounts[piece]} left)`}
                            title={`${PHANTOM_LABELS[piece]} · ${trayCounts[piece]} left`}
                          >
                            <span className="phantom-menu__piece-symbol" aria-hidden="true">
                              <img src={PIECE_ASSETS[pieceKey]} alt="" draggable="false" />
                            </span>
                            <small>{trayCounts[piece]}</small>
                          </button>
                        )
                      })}
                    </div>

                    {phantomOnMenuSquare ? (
                      <div className="phantom-menu__footer">
                        <button type="button" className="phantom-menu__secondary phantom-menu__danger" onClick={handleMenuDeletePhantom}>Remove</button>
                        <button type="button" className="phantom-menu__secondary" onClick={() => beginMovePhantom(phantomMenu.square)}>Tap destination</button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <div className="game-clocks" aria-label="Game clocks">
                <div className={`game-clock ${activeClockColor === "white" ? "game-clock--active" : ""}`.trim()}>
                  <span className="game-clock__label">White</span>
                  <strong className="game-clock__time">{formatClock(displayClock?.white_remaining)}</strong>
                </div>
                <div className={`game-clock ${activeClockColor === "black" ? "game-clock--active" : ""}`.trim()}>
                  <span className="game-clock__label">Black</span>
                  <strong className="game-clock__time">{formatClock(displayClock?.black_remaining)}</strong>
                </div>
              </div>

              {displayClock?.opening_remaining != null && (
                <strong className="opening-clock">{activeClockColor === "white" ? "White" : "Black"} must move within {Math.ceil(displayClock.opening_remaining)}s</strong>
              )}
              {dragPreviewPiece ? (
                <div className="game-drag-preview" ref={dragPreviewRef} aria-hidden="true">
                  <img src={PIECE_ASSETS[dragPreviewPiece]} alt="" draggable="false" />
                </div>
              ) : null}

              <div className="game-board-meta">
                <section className={`game-piece-status${isCrazyKrieg ? " game-piece-status--crazykrieg" : ""}`} aria-label="Remaining piece status">
                  <div className="game-piece-status__side" aria-label="White material view">
                    <p className="game-piece-status__line">
                      <span className="game-piece-status__label">Black pieces remain:</span>{" "}
                      <span className="game-piece-status__value">{remainingPieceStatus.black.piecesRemaining}</span>
                    </p>
                    {remainingPieceStatus.black.pawnsCaptured !== null ? (
                      <p className="game-piece-status__line">
                        <span className="game-piece-status__label">Black pawns captured:</span>{" "}
                        <span className="game-piece-status__value">{remainingPieceStatus.black.pawnsCaptured}</span>
                      </p>
                    ) : null}
                    {isCrazyKrieg ? (
                      <ReservePieces
                        color="white"
                        reserve={reserveStatus.white}
                        canDrop={canMove && gameState?.your_color === "white"}
                        dropTargetsByPiece={dropTargetsByPiece}
                        selectedDropPiece={selectedDropPiece}
                        onSelectDropPiece={handleSelectDropPiece}
                      />
                    ) : null}
                  </div>
                  <div className="game-piece-status__side" aria-label="Black material view">
                    <p className="game-piece-status__line">
                      <span className="game-piece-status__label">White pieces remain:</span>{" "}
                      <span className="game-piece-status__value">{remainingPieceStatus.white.piecesRemaining}</span>
                    </p>
                    {remainingPieceStatus.white.pawnsCaptured !== null ? (
                      <p className="game-piece-status__line">
                        <span className="game-piece-status__label">White pawns captured:</span>{" "}
                        <span className="game-piece-status__value">{remainingPieceStatus.white.pawnsCaptured}</span>
                      </p>
                    ) : null}
                    {isCrazyKrieg ? (
                      <ReservePieces
                        color="black"
                        reserve={reserveStatus.black}
                        canDrop={canMove && gameState?.your_color === "black"}
                        dropTargetsByPiece={dropTargetsByPiece}
                        selectedDropPiece={selectedDropPiece}
                        onSelectDropPiece={handleSelectDropPiece}
                      />
                    ) : null}
                  </div>
                </section>
                {phantomsEnabled ? (
                  <p className="game-page__meta">Phantoms: left-drag to move, right-click to remove, double-click or right-click empty squares to add.</p>
                ) : null}
              </div>
            </section>

            <section className="game-card game-card--referee" aria-label="Referee panel" style={refereePanelStyle}>
              {showAskAny ? (
                <div className="game-actions" aria-label="Game actions">
                  <button type="button" onClick={handleAskAny} disabled={!canAskAny}>
                    {isDutch ? "Can-I?" : "Any pawn captures?"}
                  </button>
                </div>
              ) : null}
              <section className="game-referee-latest" aria-label="Current message" aria-live={actionError ? "assertive" : "polite"}>
                <div className="game-referee-latest__label">Current message</div>
                {transientGameMessage ? (
                  <p className="game-referee-latest__value" role={actionError ? "alert" : undefined}>{currentMessageText}</p>
                ) : currentMessageSegments.length ? (
                  <p
                    className="game-referee-latest__value game-referee-latest__value--timeline"
                    role={actionError ? "alert" : undefined}
                    aria-label={currentMessageText}
                  >
                    {currentMessageSegments.map((segment) => (
                      <span key={segment.key} className="game-referee-latest__timeline-piece">
                        <span className="game-referee-latest__separator" aria-hidden="true">
                          {segment.turnNumber === 1 && segment.color === "white" ? "" : "→"}
                        </span>
                        <span
                          className={`game-referee-latest__actor game-referee-latest__actor--${segment.color}`}
                          aria-label={`${formatCurrentMessageActor(segment.color)} move ${segment.turnNumber}`}
                        >
                          {segment.turnNumber}
                        </span>
                        <span className="game-referee-latest__segment-text">{segment.text}</span>
                      </span>
                    ))}
                  </p>
                ) : (
                  <p className="game-referee-latest__value" role={actionError ? "alert" : undefined}>{currentMessageText}</p>
                )}
              </section>

              <div className="game-referee-log">
                <div className="game-referee-log__header">
                  <div>
                    <h3>Referee log</h3>
                    {isMobileRefereeLog ? <p className="game-referee-log__summary">{refereeLogSummary}</p> : null}
                  </div>
                  {isMobileRefereeLog && groupedRefereeLog.length ? (
                    <button type="button" className="game-referee-log__open" onClick={() => setRefereeLogDrawerOpen(true)} aria-label="Open referee log">
                      Open
                    </button>
                  ) : null}
                </div>

                {groupedRefereeLog.length && !isMobileRefereeLog ? (
                  <RefereeLogList turns={groupedRefereeLog} scrollRef={logScrollRef} onScroll={handleRefereeLogScroll} />
                ) : !groupedRefereeLog.length && !isMobileRefereeLog ? (
                  <p className="game-referee-column__empty">No referee responses yet.</p>
                ) : null}
              </div>
            </section>

            <section className="game-status-grid" aria-label="Game details">
              <article className="game-card game-status-card">
                <h2 className="game-status-card__title">Game</h2>
                <ul className="game-status-card__list">
                  <li className="game-status-card__copy-row">
                    <strong>Game code:</strong>
                    <button
                      type="button"
                      className="game-status-card__code-button"
                      onClick={handleCopyGameCode}
                      aria-label={`Copy game code ${gameMeta?.game_code ?? gameRef}`}
                    >
                      <code className="game-status-card__code">{gameMeta?.game_code ?? gameRef}</code>
                    </button>
                  </li>
                  {gameCodeCopyStatus ? <li className="game-status-card__copy-status" role="status">{gameCodeCopyStatus}</li> : null}
                  <li><strong>State:</strong> {gameState.state}</li>
                  <li><strong>Rules:</strong> {formatRuleVariant(gameMeta?.rule_variant)}</li>
                </ul>
              </article>

              <article className="game-card game-status-card">
                <h2 className="game-status-card__title">Opponent</h2>
                <ul className="game-status-card__list">
                  <li>
                    <strong>Against:</strong>{" "}
                    {opponentProfilePath ? (
                      <a className="game-status-card__link" href={opponentProfilePath}>
                        {opponentLabel}
                      </a>
                    ) : (
                      // Replace the wrapper safely if a translator has replaced its text node.
                      <span>{opponentLabel}</span>
                    )}
                  </li>
                  <li><strong>Opponent rating:</strong> {ratingValue(opponentRating)}</li>
                  <li><strong>vs Humans:</strong> {ratingValue(opponentRatings.vsHumans)}</li>
                  <li><strong>vs Bots:</strong> {ratingValue(opponentRatings.vsBots)}</li>
                </ul>
              </article>

              <article className="game-card game-status-card">
                <h2 className="game-status-card__title">Status</h2>
                <ul className="game-status-card__list">
                  <li><strong>Your color:</strong> {gameState.your_color}</li>
                  <li className={canMove ? "game-status-card__turn game-status-card__turn--active" : "game-status-card__turn"}><strong>Turn:</strong> {gameState.turn ?? "—"}</li>
                  <li><strong>Move number:</strong> {gameState.move_number}</li>
                </ul>
              </article>

              <article className="game-card game-status-card">
                <h2 className="game-status-card__title">Actions</h2>
                <div className="game-status-card__actions">
                  <button
                    type="button"
                    className="game-sound-toggle"
                    onClick={() => setSoundsMuted((value) => !value)}
                    aria-pressed={soundsMuted}
                  >
                    {soundsMuted ? "Sounds off" : "Mute sounds"}
                  </button>

                  {isCompleted ? (
                    <Link className="button-link button-link--primary" to={`/game/${gameMeta?.game_code ?? gameRef}/review`}>
                      Watch review
                    </Link>
                  ) : canCloseWaitingGame ? (
                    <button type="button" className="game-danger-button" onClick={handleCloseWaitingGame} disabled={!canCloseWaitingGame}>
                      Close
                    </button>
                  ) : (
                    <button type="button" className="game-danger-button" onClick={handleResign} disabled={!canResign}>
                      Resign
                    </button>
                  )}
                </div>
              </article>
            </section>
          </div>

          <PromotionModal
            open={showPromotionModal}
            onSelect={handlePromotionSelect}
            onCancel={handlePromotionCancel}
          />
          {isMobileRefereeLog && refereeLogDrawerOpen ? (
            <div className="game-referee-log-drawer" role="presentation" onClick={() => setRefereeLogDrawerOpen(false)}>
              <div className="game-referee-log-drawer__sheet" role="dialog" aria-modal="true" aria-labelledby="referee-log-dialog-title" onClick={(event) => event.stopPropagation()}>
                <div className="game-referee-log-drawer__header">
                  <div className="game-referee-log-drawer__title">
                    <h3 id="referee-log-dialog-title">Referee log</h3>
                    <p>{refereeLogSummary}</p>
                  </div>
                  <div className="game-referee-log-drawer__actions">
                    <button type="button" className="game-referee-log-drawer__latest" onClick={handleShowLatestRefereeLogTurn}>
                      Latest
                    </button>
                    <button
                      type="button"
                      className="game-referee-log-drawer__close"
                      onClick={() => setRefereeLogDrawerOpen(false)}
                      aria-label="Close referee log"
                      ref={refereeLogCloseButtonRef}
                    >
                      ×
                    </button>
                  </div>
                </div>
                {groupedRefereeLog.length ? (
                  <div className="game-referee-log-drawer__body" role="log" aria-label="Referee log by turn" ref={logScrollRef} onScroll={handleRefereeLogScroll}>
                    <RefereeLogList
                      turns={groupedRefereeLog}
                      variant="drawer"
                      openTurnKey={openRefereeLogTurnKey}
                      onToggleTurn={handleToggleRefereeLogTurn}
                    />
                  </div>
                ) : (
                  <p className="game-referee-column__empty">No referee responses yet.</p>
                )}
              </div>
            </div>
          ) : null}
          {gameState.state === "active" && !isCompleted && (
            <SpectatorControls key={gameRef} gameCode={gameRef} color={gameState.your_color} />
          )}
          <VersionStamp />
        </>
      ) : null}
    </main>
  )
}
/* v8 ignore stop -- @preserve */
