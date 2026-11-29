export const RULESET_LABELS = Object.freeze({
  berkeley: "Berkeley",
  berkeley_any: "Berkeley + Any",
  cincinnati: "Cincinnati",
  wild16: "Wild 16",
  rand: "RAND",
  english: "English",
  dutch: "Dutch / Can-I",
  crazykrieg: "CrazyKrieg",
})

export const RULESET_OPTIONS = [
  { value: "berkeley", label: RULESET_LABELS.berkeley },
  { value: "berkeley_any", label: RULESET_LABELS.berkeley_any },
  { value: "cincinnati", label: RULESET_LABELS.cincinnati },
  { value: "wild16", label: RULESET_LABELS.wild16 },
  { value: "rand", label: RULESET_LABELS.rand },
  { value: "english", label: RULESET_LABELS.english },
  { value: "dutch", label: RULESET_LABELS.dutch },
  { value: "crazykrieg", label: RULESET_LABELS.crazykrieg },
]

export const DEFAULT_BOT_RULE_VARIANTS = ["berkeley", "berkeley_any"]

export function formatRuleVariant(value) {
  if (typeof value !== "string") {
    return "—"
  }

  const normalized = value.trim()
  if (!normalized) {
    return "—"
  }

  return RULESET_LABELS[normalized] ?? "—"
}

export function formatNextTurnPawnAnnouncement(answer) {
  if (answer?.can_i_notice === "white") return "White can capture with a pawn"
  if (answer?.can_i_notice === "black") return "Black can capture with a pawn"
  const pawnTrySquares = Array.isArray(answer?.next_turn_pawn_try_squares)
    ? answer.next_turn_pawn_try_squares
      .filter((square) => typeof square === "string" && /^[a-h][1-8]$/i.test(square.trim()))
      .map((square) => square.trim().toUpperCase())
    : null
  if (pawnTrySquares) {
    if (!pawnTrySquares.length) {
      return "No pawn captures"
    }
    return pawnTrySquares.length === 1 ? `Pawn try from ${pawnTrySquares[0]}` : `Pawn tries from ${pawnTrySquares.join(", ")}`
  }

  const pawnTries = answer?.next_turn_pawn_tries
  if (typeof pawnTries === "number" && Number.isInteger(pawnTries)) {
    if (pawnTries <= 0) {
      return "No pawn captures"
    }
    return pawnTries === 1 ? "1 pawn try" : `${pawnTries} pawn tries`
  }

  if (answer?.next_turn_has_pawn_capture === true) {
    return "Has pawn capture"
  }
  if (answer?.next_turn_has_pawn_capture === false) {
    return "No pawn captures"
  }

  return ""
}
