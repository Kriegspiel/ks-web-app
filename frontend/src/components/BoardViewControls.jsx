export default function BoardViewControls({ perspective, setPerspective, boardOrientation, setBoardOrientation, label }) {
  return (
    <div className="review-page__board-toolbar" aria-label={label + " view controls"}>
      <div className="review-page__toolbar-line">
        <div className="review-page__toolbar-group">
          <span className="review-page__toolbar-label">View</span>
          <div className="review-page__segmented-control" role="tablist" aria-label={label + " perspective"}>
            {[
              ["referee", "Referee"],
              ["white", "White"],
              ["black", "Black"],
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={perspective === value}
                className={`review-page__segmented-pill${perspective === value ? " is-active" : ""}`}
                onClick={() => setPerspective(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="review-page__toolbar-group">
          <span className="review-page__toolbar-label">Bottom</span>
          <div className="review-page__segmented-control" role="tablist" aria-label="Board orientation">
            {[
              ["white", "White", "White bottom"],
              ["black", "Black", "Black bottom"],
            ].map(([value, label, ariaLabel]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-label={ariaLabel}
                aria-selected={boardOrientation === value}
                className={`review-page__segmented-pill${boardOrientation === value ? " is-active" : ""}`}
                onClick={() => setBoardOrientation(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
