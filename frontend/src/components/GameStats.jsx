import { Link } from "react-router"
import { playerLabel, ratingValue } from "../utils/gameSummary"
import { formatRuleVariant } from "../utils/rules"
import CopyCode from "./CopyCode"

function StatList({ rows }) {
  return (
    <ul className="review-page__rating-list">
      {rows.map(([label, value]) => (
        <li key={label}><span>{label}</span><strong>{value}</strong></li>
      ))}
    </ul>
  )
}

function RatingList({ ratings }) {
  return <StatList rows={[
    ["Overall", ratingValue(ratings.overall)],
    ["vs Humans", ratingValue(ratings.vsHumans)],
    ["vs Bots", ratingValue(ratings.vsBots)],
  ]} />
}

export function PlayerStats({ color, player, ratings, atGame }) {
  return (
    <article className="review-page__stats-card" data-color={color}>
      <h3>
        {color === "white" ? "White" : "Black"}:{" "}
        {player?.username ? (
          <Link className="review-page__player-link" to={`/user/${encodeURIComponent(player.username)}`}>
            {playerLabel(player)}
          </Link>
        ) : "—"}
      </h3>
      {atGame ? (
        <div className="review-page__rating-columns">
          <div><h4>At game</h4><RatingList ratings={atGame} /></div>
          <div><h4>Now</h4><RatingList ratings={ratings} /></div>
        </div>
      ) : <RatingList ratings={ratings} />}
    </article>
  )
}

export default function GameStats({ code, ruleVariant, details, children }) {
  return (
    <section className="review-page__stats" aria-labelledby="review-stats-heading">
      <h2 id="review-stats-heading">Game stats</h2>
      <div className="review-page__stats-grid">
        {children}
        <article className="review-page__stats-card review-page__stats-card--meta">
          <h3>Game details</h3>
          <StatList rows={[
            ["Game code", <CopyCode key="code" code={code} />],
            ["Rules", formatRuleVariant(ruleVariant)],
            ...details,
          ]} />
        </article>
      </div>
    </section>
  )
}
