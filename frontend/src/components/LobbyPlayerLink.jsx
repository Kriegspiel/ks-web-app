import { Link } from "react-router"

export default function LobbyPlayerLink({ username, role, botUsernames }) {
  const name = String(username || "").trim()
  if (!name) return "Unknown"

  const isBot = role === "bot" || botUsernames.has(name.toLowerCase())
  return (
    <Link className="lobby-player-link" to={`/user/${encodeURIComponent(name)}`}>
      {name}{isBot && " (bot)"}
    </Link>
  )
}
