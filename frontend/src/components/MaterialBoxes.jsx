import { PIECE_ASSETS } from "./chessboard"
import { DROP_PIECES, DROP_PIECE_LABELS, reserveAssetKey, reserveCountForPiece } from "../utils/reserves"

const colors = { white: "White", black: "Black" }

// Each player's box pairs the opposing material with that player's own reserve.
export default function MaterialBoxes({ material, renderReserve, label = "Remaining piece status", detailed = false }) {
  return (
    <section className={`game-piece-status${renderReserve ? " game-piece-status--crazykrieg" : ""}`} aria-label={label}>
      {["white", "black"].map(color => {
        const opponent = color === "white" ? "black" : "white"
        const side = material[opponent]
        const rows = [
          ["pieces remain", side.piecesRemaining],
          ["pieces captured", detailed ? side.piecesCaptured : null],
          ["pawns remain", detailed ? side.pawnsRemaining : null],
          ["pawns captured", side.pawnsCaptured],
        ]
        return (
          <div key={color} className="game-piece-status__side" aria-label={`${colors[color]} material view`}>
            {rows.map(([name, count]) => count != null && (
              <p key={name} className="game-piece-status__line">
                <span className="game-piece-status__label">{colors[opponent]} {name}:</span>{" "}
                <span className="game-piece-status__value">{count}</span>
              </p>
            ))}
            {renderReserve?.(color)}
          </div>
        )
      })}
    </section>
  )
}

export function ReservePieces({ color, reserve, pieces = PIECE_ASSETS, canDrop, dropTargetsByPiece, selectedDropPiece, onSelectDropPiece }) {
  const hasReserve = DROP_PIECES.some(piece => reserveCountForPiece(reserve, piece) > 0)
  const heading = colors[color] + " reserve"
  return (
    <div className="game-piece-status__reserve">
      <span className="game-piece-status__label">{heading}:</span>
      <div className="game-reserve-pieces" aria-label={heading}>
        {DROP_PIECES.map(piece => {
          const count = reserveCountForPiece(reserve, piece)
          const label = `${DROP_PIECE_LABELS[piece]} reserve piece (${count})`
          const title = `${DROP_PIECE_LABELS[piece]} · ${count}`
          const content = (
            <>
              <img src={pieces[reserveAssetKey(piece, color)]} alt="" draggable="false" />
              <span>{count}</span>
            </>
          )
          if (!onSelectDropPiece) {
            return <div key={piece} className="game-reserve-piece" aria-label={label} title={title}>{content}</div>
          }

          const targets = Array.isArray(dropTargetsByPiece?.[piece]) ? dropTargetsByPiece[piece] : []
          const selected = canDrop && selectedDropPiece === piece
          return (
            <button
              type="button"
              key={piece}
              className={`game-reserve-piece ${selected ? "game-reserve-piece--selected" : ""}`.trim()}
              disabled={!canDrop || count <= 0 || !targets.length}
              onClick={() => onSelectDropPiece(piece)}
              aria-pressed={selected}
              aria-label={targets.length ? `${label}. ${targets.length} legal drop ${targets.length === 1 ? "square" : "squares"}.` : label}
              title={targets.length ? `${title} · ${targets.length} drops` : title}
            >
              {content}
            </button>
          )
        })}
      </div>
      {!hasReserve && <span className="game-piece-status__empty">empty</span>}
    </div>
  )
}
