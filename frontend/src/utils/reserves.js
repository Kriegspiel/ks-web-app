export const DROP_PIECE_LABELS = {
  P: "Pawn",
  N: "Knight",
  B: "Bishop",
  R: "Rook",
  Q: "Queen",
}
export const DROP_PIECES = Object.keys(DROP_PIECE_LABELS)

export function normalizeDropMove(uci) {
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

export function emptyReserveSummary() {
  return { pawns: 0, knights: 0, bishops: 0, rooks: 0, queens: 0 }
}

export function reserveKeyForPiece(piece) {
  return {
    P: "pawns",
    N: "knights",
    B: "bishops",
    R: "rooks",
    Q: "queens",
  }[String(piece ?? "").trim().toUpperCase()] ?? ""
}

export function reservePieceFromAnnouncement(value) {
  const normalized = String(value ?? "").trim().toUpperCase()
  return {
    PAWN: "P",
    KNIGHT: "N",
    BISHOP: "B",
    ROOK: "R",
    QUEEN: "Q",
  }[normalized] ?? ""
}

export function reserveCountForPiece(reserve, piece) {
  const key = reserveKeyForPiece(piece)
  return key ? reserve?.[key] ?? 0 : 0
}

export function reserveAssetKey(piece, color) {
  return color === "black" ? piece.toLowerCase() : piece
}
