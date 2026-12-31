import { moveAnnouncements } from "../utils/reviewLog"

// A live turn can be explored one attempt at a time. The final turn is a static list.
export default function WatchTurn({ group, selected, select }) {
  const color = group.color === "white" ? "White" : "Black"
  const active = selected >= group.firstPly && selected <= group.lastPly
  let attempt = 0
  return (
    <div className={select ? `review-page__ply-card watch-turn${active ? " is-active" : ""}` : "watch-last-turn"}>
      {select ? (
        <button type="button" className="review-page__ply-color" aria-label={`Move ${group.turnNumber}, ${color}`}
          onClick={() => select(group.lastPly)}>{color}</button>
      ) : <h2>Move {group.turnNumber} · {color}</h2>}
      {group.turnStartAnnouncements.map(text => <span key={text} className="watch-hint">{text}</span>)}
      <ol className="review-page__announcement-list">
        {group.moves.map(move => {
          const question = move.question_type === "ASK_ANY"
          const number = question ? "?" : ++attempt
          const message = moveAnnouncements(move, group.ruleVariant).join(" · ")
          const label = question ? "Pawn question" : `Attempt ${number}`
          const content = <><span className="review-page__announcement-badge">{number}</span><span>{message}</span></>
          return select ? (
            <li key={move.ply}>
              <button type="button" className="review-page__announcement-item"
                aria-current={selected === move.ply ? "step" : undefined}
                aria-label={`Move ${group.turnNumber}, ${color}, ${label}, ${message}`}
                onClick={() => select(move.ply)}>{content}</button>
            </li>
          ) : (
            <li key={move.ply} className="review-page__announcement-item" data-played={move.move_done}>{content}</li>
          )
        })}
      </ol>
    </div>
  )
}
