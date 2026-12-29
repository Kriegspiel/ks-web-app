import {
  finalTimestampForGroup, formatElapsedBetween, formatPlySummary, formatTurnNumber, summarizePlyGroup,
} from "../utils/reviewLog"

export default function ReviewMoveRows({
  gameCreatedAt, moveRows, moveRowsRef, onSelectMove, selectedPlyGroup, renderPly, children,
}) {
  return (
    <ol className="review-page__move-rows" ref={moveRowsRef}>
      {moveRows.map((row) => (
        <li key={row.moveNumber} className="review-page__move-row">
          {(() => {
            const whiteCompletedAt = finalTimestampForGroup(row.white)
            const blackCompletedAt = finalTimestampForGroup(row.black)
            const rowStartedAt =
              finalTimestampForGroup(moveRows[row.moveNumber - 2]?.black) ??
              finalTimestampForGroup(moveRows[row.moveNumber - 2]?.white) ??
              gameCreatedAt
            const whiteElapsed = whiteCompletedAt ? formatElapsedBetween(rowStartedAt, whiteCompletedAt) : "—"
            const blackElapsed = blackCompletedAt ? formatElapsedBetween(whiteCompletedAt ?? rowStartedAt, blackCompletedAt) : "—"

            return (
              <div className="review-page__row-header">
                <span className="review-page__row-time review-page__row-time--white">{whiteElapsed}</span>
                <span className="review-page__move-number">
                  {renderPly && "Move "}{formatTurnNumber(row.white ?? row.black)}
                </span>
                <span className="review-page__row-time review-page__row-time--black">{blackElapsed}</span>
              </div>
            )
          })()}
          <div className="review-page__ply-grid">
            {["white", "black"].map((color) => {
              const move = row[color]
              if (!move) {
                return <div key={color} className="review-page__ply-card review-page__ply-card--empty" />
              }

              if (renderPly) return renderPly(move)
              const announcements = summarizePlyGroup(move)
              return (
                <button
                  key={color}
                  type="button"
                  className={`review-page__ply-card${selectedPlyGroup?.id === move.id ? " is-active" : ""}`}
                  data-ply-index={move.index}
                  aria-label={`${color === "white" ? "White" : "Black"} ${formatPlySummary(move)}`}
                  onClick={() => onSelectMove(move)}
                >
                  <span className="review-page__ply-color">{color === "white" ? "White" : "Black"}</span>
                  <ol className="review-page__announcement-list">
                    {announcements.map((announcement, index) => (
                      <li key={`${move.id}-${index}`} className="review-page__announcement-item">
                        <span className="review-page__announcement-badge">{index + 1}</span>
                        <span>{announcement}</span>
                      </li>
                    ))}
                  </ol>
                </button>
              )
            })}
          </div>
        </li>
      ))}
      {children}
    </ol>
  )
}
