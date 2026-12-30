import { useState } from "react"
import { useNavigate } from "react-router"
import { viewerBotAccessTier, botAvailableForViewer, isCatalogHiddenBot } from "../botCatalog"
import { useAuth } from "../hooks/useAuth"
import { formatRuleVariant, RULESET_OPTIONS, DEFAULT_BOT_RULE_VARIANTS } from "../utils/rules"
import Timestamp from "../components/Timestamp"
import { viewerZone, cityName, localInput, scheduleChoices } from "../utils/dateTime"
import { tournamentRequest } from "../services/tournaments"

const initial = {
  rule_variant: "berkeley_any", minutes: 5, duration: 60, participants: "humans", name: "",
  private: false, official: false, roster: [], start: null,
}

export default function TournamentForm({ bots, event = initial, onSave }) {
  const { user } = useAuth()
  const navigate = useNavigate()
  const zone = viewerZone() || "UTC"
  const [rule, setRule] = useState(event.rule_variant)
  const [participants, setParticipants] = useState(event.participants)
  const [minutes, setMinutes] = useState(event.minutes)
  const [duration, setDuration] = useState(event.duration)
  const [scheduled, setScheduled] = useState(Boolean(event.start))
  const [wall, setWall] = useState(() => event.start ? localInput(event.start, zone) : "")
  const [choice, setChoice] = useState(event.start)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const instants = scheduleChoices(wall, zone)
  const start = instants.length === 1 ? instants[0] : choice
  const available = bots.filter(bot => (bot.supported_rule_variants ?? DEFAULT_BOT_RULE_VARIANTS).includes(rule) && !isCatalogHiddenBot(bot)
    && botAvailableForViewer(bot, viewerBotAccessTier(user)))
  const selected = new Set(event.roster.map(bot => bot.id))
  const missing = event.roster.filter(bot => !available.some(item => item.bot_id === bot.id))

  async function save(e) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const body = {
      name: data.get("name"), format: "arena", rule_variant: rule, minutes, duration,
      participants, private: data.get("visibility") === "private", bot_ids: data.getAll("bot"),
      official: data.has("official"), start: scheduled ? start : null,
    }
    setBusy(true)
    try {
      const result = event.id
        ? await tournamentRequest(`tournaments/${event.code}/${event.id}`, { method: "PATCH", body })
        : await tournamentRequest("tournaments", { method: "POST", body })
      if (onSave) onSave(result)
      else navigate("/tournaments/" + result.code)
    } catch (failure) {
      setError(failure.message)
      setBusy(false)
    }
  }

  return <form className="tournament-form" onSubmit={save}>
    <label>Format<select name="format"><option>Arena</option></select></label>
    <label>Tournament ruleset<select value={rule} onChange={e => setRule(e.target.value)}>
      {RULESET_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select></label>
    <label className="wide">Name (optional)<input name="name" maxLength={60} defaultValue={event.name}
      placeholder={`${formatRuleVariant(rule)} ${minutes}+10 Arena`} /></label>
    <label>Time control<select value={minutes} onChange={e => setMinutes(Number(e.target.value))}>
      {[5, 15, 25].map(n => <option value={n} key={n}>{n}+10</option>)}
    </select></label>
    <label>Duration<select value={duration} onChange={e => setDuration(Number(e.target.value))}>
      {[30, 60, 120, 180].map(n => <option value={n} key={n}>{n} minutes</option>)}
    </select></label>
    <label>Participants<select value={participants} onChange={e => setParticipants(e.target.value)}>
      <option value="humans">Humans only</option><option value="mixed">Humans and bots</option>
      {user?.role === "admin" && <option value="bots">Bots only</option>}
    </select></label>
    <label>Visibility<select name="visibility" defaultValue={event.private ? "private" : "public"}>
      <option value="public">Public</option><option value="private">Private invitation</option>
    </select></label>
    {user?.role === "admin" && <label className="wide option"><input type="checkbox" name="official"
      defaultChecked={event.official} /> Platform event</label>}
    {participants !== "humans" && <fieldset className="wide">
      <legend>Choose compatible bots</legend>
      {available.map(bot => <label className="option" key={bot.bot_id}>
        <input type="checkbox" name="bot" value={bot.bot_id} defaultChecked={selected.has(bot.bot_id)} />
        {bot.username}
      </label>)}
      {missing.map(bot => <label className="option" key={bot.id}>
        <input type="checkbox" name="bot" value={bot.id} defaultChecked />{bot.username} (recheck at start)
      </label>)}
      {!available.length && <p>No compatible bots available right now.</p>}
    </fieldset>}
    <label className="wide">Start<select value={scheduled ? "scheduled" : "now"} onChange={e => setScheduled(e.target.value === "scheduled")}>
      <option value="now">Start now</option><option value="scheduled">Schedule within 30 days</option>
    </select></label>
    {scheduled && <>
      <label className="wide">Local start ({cityName(zone)})<input type="datetime-local" required value={wall} onChange={e => {
        setWall(e.target.value)
        setChoice(null)
      }} /></label>
      {wall && !instants.length && <p className="wide" role="alert">This local time does not exist. Choose another time.</p>}
      {instants.length > 1 && <fieldset className="wide">
        <legend>Which occurrence?</legend>
        {instants.map(iso => <label className="option" key={iso}>
          <input type="radio" name="occurrence" required checked={choice === iso} onChange={() => setChoice(iso)} />
          <Timestamp value={iso} zone={zone} />
        </label>)}
      </fieldset>}
      {start && <div className="wide arena-times">
        <span>Starts <Timestamp value={start} zone={zone} /></span>
        <span>Ends <Timestamp value={new Date(Date.parse(start) + duration * 60000)} zone={zone} /></span>
      </div>}
    </>}
    {error && <p className="wide auth-error" role="alert">{error}</p>}
    <button className="wide" type="submit" disabled={busy || (scheduled && !start)}>{event.id ? "Save changes" : "Create Arena"}</button>
  </form>
}
