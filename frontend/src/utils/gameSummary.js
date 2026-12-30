export function formatCompletedResult(result, winnerName) {
  if (!result || typeof result !== "object") {
    return "Result unavailable"
  }

  const color = String(result.winner)
  const name = winnerName || color.charAt(0).toUpperCase() + color.slice(1)
  const winner = result.winner ? `${name} wins` : "Draw"
  const reason = formatResultReason(result.reason)
  return reason ? `${winner} by ${reason}` : winner
}

export function playerLabel(player) {
  if (!player?.username) {
    return "—"
  }
  return player.role === "bot" ? `${player.username} (bot)` : player.username
}

export function formatDuration(startValue, endValue) {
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

export function formatResultReason(value) {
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

export function normalizeRatings(source) {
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

export function ratingValue(value) {
  return Number.isFinite(value) ? String(value) : "—"
}

export function ratingNumber(value) {
  if (value == null) {
    return null
  }

  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

export function snapshotRatingsForColor(game, color, phase = "review") {
  const current = normalizeRatings(game?.[color])
  const empty = { overall: null, vsHumans: null, vsBots: null }
  const snapshot = game?.rating_snapshot
  if (!snapshot || typeof snapshot !== "object") {
    return phase === "after" ? current : empty
  }

  // Review's “At game” column must not substitute today's rating for a missing historical value.
  const fallback = phase === "review" ? empty : current
  const key = `${color}_${phase === "review" ? "before" : phase}`
  const overall = ratingNumber(snapshot.overall?.[key])
  const specific = ratingNumber(snapshot.specific?.[key])
  const track = snapshot[`${color}_track`]
  return {
    overall: overall ?? fallback.overall,
    vsHumans: track === "vs_humans" ? specific ?? fallback.vsHumans : current.vsHumans,
    vsBots: track === "vs_bots" ? specific ?? fallback.vsBots : current.vsBots,
  }
}
