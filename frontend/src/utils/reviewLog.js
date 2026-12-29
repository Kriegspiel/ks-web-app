import { overlaysForPlyGroup } from "./replayOverlays"
import { formatNextTurnPawnAnnouncement } from "./rules"

const STARTING_FENS = {
  referee: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
  white: "8/8/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1",
  black: "rnbqkbnr/pppppppp/8/8/8/8/8/8 w - - 0 1",
}

const ANNOUNCEMENT_TEXT = {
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

export function formatAnnouncement(code, ruleVariant) {
  if (ruleVariant === "dutch" && code === "CHECK_KNIGHT") return "Knight check"
  if (typeof code !== "string" || code.trim().length === 0) {
    return ""
  }

  return ANNOUNCEMENT_TEXT[code] ?? code
}

export function isCaptureAnnouncement(code) {
  const normalized = String(code ?? "").trim().toUpperCase()
  return normalized === "CAPTURE_DONE" || normalized === "3"
}

export function formatCaptureAnnouncement(answer) {
  const main = formatAnnouncement(answer?.main)
  const captureSquare = typeof answer?.capture_square === "string" ? answer.capture_square.trim().toUpperCase() : ""
  if (main !== "Capture") {
    return main
  }

  if (answer?.with_can_i && captureSquare) return `Capture with Can-I at ${captureSquare}`
  if (answer?.en_passant_announced === true) {
    return captureSquare ? `En passant capture at ${captureSquare}` : "En passant capture"
  }

  const capturedPiece = typeof answer?.captured_piece_announcement === "string" ? answer.captured_piece_announcement.trim().toUpperCase() : ""
  const captureLabels = {
    PAWN: "Pawn",
    PIECE: "Piece",
    KNIGHT: "Knight",
    BISHOP: "Bishop",
    ROOK: "Rook",
    QUEEN: "Queen",
  }
  const captureLabel = captureLabels[capturedPiece] ? `${captureLabels[capturedPiece]} captured` : "Capture"

  if (captureSquare) {
    return `${captureLabel} at ${captureSquare}`
  }

  return captureLabel
}

export function moveAnnouncements(move, ruleVariant) {
  if (!move) {
    return []
  }

  const questionType = String(move.question_type ?? "COMMON").toUpperCase()
  const normalizedUci = typeof move.uci === "string" ? move.uci.trim().toLowerCase() : ""
  if (String(move?.answer?.main ?? "").toUpperCase() === "NONSENSE") {
    return []
  }

  if (ruleVariant === "dutch" && questionType === "ASK_ANY") {
    if (move.answer?.main === "HAS_ANY") return ["Can-I? Yes"]
    if (move.answer?.main === "NO_ANY") return ["Can-I? No"]
  }
  const main = formatCaptureAnnouncement(move?.answer)
  const special = formatAnnouncement(move?.answer?.special, ruleVariant)
  const checks = String(move?.answer?.special ?? "").toUpperCase() === "CHECK_DOUBLE"
    && Array.isArray(move?.answer?.checks)
    ? move.answer.checks.map((check) => formatAnnouncement(check, ruleVariant))
    : []
  const drop = move.answer?.dropped_piece_announcement
  const dropLabel = drop && drop[0] + drop.slice(1).toLowerCase() + " dropped"
  const promotion = move.answer?.promotion_announced && "Promotion"
  const items = [...new Set([main, special, ...checks, dropLabel, promotion].filter(Boolean))]

  if (questionType !== "ASK_ANY" && normalizedUci) {
    const combined = items.length ? [`[${normalizedUci}]`, items.join(" · ")].join(" ") : `[${normalizedUci}]`
    return [combined]
  }

  return items
}

export function moveTurnStartAnnouncement(move) {
  if (!move?.move_done) {
    return ""
  }

  return formatNextTurnPawnAnnouncement(move?.answer)
}

export function groupAnnouncements(group) {
  if (!group) {
    return []
  }

  return [
    ...(group.turnStartAnnouncements ?? []),
    ...group.moves.flatMap((move) => moveAnnouncements(move, group.ruleVariant)),
  ]
}

export function formatPlySummary(group) {
  if (!group) {
    return ""
  }

  return groupAnnouncements(group).join(" · ")
}

export function buildPlyGroups(moves, ruleVariant) {
  const groups = []
  let pendingTurnStartAnnouncement = ""

  for (const move of moves) {
    const color = move?.color === "black" ? "black" : "white"
    const previous = groups[groups.length - 1]

    if (previous && previous.color === color) {
      previous.moves.push(move)
      previous.lastPly = move?.ply ?? previous.lastPly
      const nextTurnAnnouncement = moveTurnStartAnnouncement(move)
      if (nextTurnAnnouncement) {
        pendingTurnStartAnnouncement = nextTurnAnnouncement
      }
      continue
    }

    groups.push({
      ruleVariant,
      id: `${color}-${move?.ply ?? groups.length + 1}`,
      color,
      moves: [move],
      turnStartAnnouncements: pendingTurnStartAnnouncement ? [pendingTurnStartAnnouncement] : [],
      firstPly: move?.ply ?? 0,
      lastPly: move?.ply ?? 0,
    })
    pendingTurnStartAnnouncement = ""

    const nextTurnAnnouncement = moveTurnStartAnnouncement(move)
    if (nextTurnAnnouncement) {
      pendingTurnStartAnnouncement = nextTurnAnnouncement
    }
  }

  return groups.map((group, index) => ({
    ...group,
    index,
    turnNumber: Math.floor(index / 2) + 1,
  }))
}

export function buildMoveRows(moves, ruleVariant) {
  const groups = buildPlyGroups(moves, ruleVariant)
  const rows = []

  for (let index = 0; index < groups.length; index += 2) {
    const first = groups[index]
    const second = groups[index + 1] ?? null
    const row = {
      /* v8 ignore next -- @preserve first is always present while iterating inside groups.length. */
      moveNumber: first?.turnNumber ?? rows.length + 1,
      white: null,
      black: null,
    }

    if (first?.color === "white") {
      row.white = first
      row.black = second?.color === "black" ? second : null
    } else {
      row.black = first
      row.white = second?.color === "white" ? second : null
    }

    rows.push(row)
  }

  return rows
}

export function finalTimestampForGroup(group) {
  if (!group || !Array.isArray(group.moves) || group.moves.length === 0) {
    return null
  }

  const final = new Date(group.moves[group.moves.length - 1]?.timestamp ?? "")
  if (Number.isNaN(final.getTime())) {
    return null
  }

  return final
}

export function formatElapsedBetween(startValue, endValue) {
  const start = new Date(startValue ?? "")
  const end = new Date(endValue ?? "")
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    return "—"
  }

  let seconds = Math.floor((end.getTime() - start.getTime()) / 1000)
  const minutes = Math.floor(seconds / 60)
  seconds -= minutes * 60
  if (minutes > 0) {
    return `${minutes}m ${seconds}s`
  }
  return `${seconds}s`
}

export function fenForPerspective(replayFen, perspective) {
  if (!replayFen || typeof replayFen !== "object") {
    return ""
  }

  if (perspective === "referee") {
    return replayFen.full ?? ""
  }

  return replayFen[perspective] ?? ""
}

export function formatPerspectiveLabel(group) {
  if (!group) {
    return "Start"
  }

  return `${group.turnNumber}${group.color === "black" ? "B" : "W"}`
}

export function formatTurnNumber(group) {
  if (!group) {
    return "0"
  }
  return String(group.turnNumber)
}

export function fenForPly(moves, ply, perspective) {
  if (ply <= 0) {
    return STARTING_FENS[perspective]
  }

  const entry = moves[ply - 1]
  const replayFen = entry?.replay_fen
  const visibleFen = fenForPerspective(replayFen, perspective)
  if (visibleFen) {
    return visibleFen
  }

  return STARTING_FENS[perspective]
}

export function previousFullFenForPlyGroup(moves, group) {
  const firstMove = group?.moves?.[0]
  const firstIndex = moves.indexOf(firstMove)
  /* v8 ignore next -- @preserve selected ply groups are built from the moves array; fallback protects handcrafted groups. */
  const startIndex = firstIndex >= 0 ? firstIndex - 1 : Number(group?.firstPly ?? 1) - 2

  for (let index = startIndex; index >= 0; index -= 1) {
    const fullFen = fenForPerspective(moves[index]?.replay_fen, "referee")
    if (fullFen) {
      return fullFen
    }
  }

  return STARTING_FENS.referee
}

export function summarizePlyGroup(group) {
  if (!group) {
    return []
  }

  return groupAnnouncements(group)
}

export function reviewOverlays(group, previousBoardFen, perspective) {
  const overlay = overlaysForPlyGroup(group, previousBoardFen)
  if (perspective !== "referee" && group && perspective !== group.color) {
    return { arrows: [], badges: [], captureSquares: overlay.captureSquares }
  }
  return overlay
}
