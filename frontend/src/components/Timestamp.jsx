import { memo } from "react"
import { Link } from "react-router"
import { useTooltip } from "../hooks/useTooltip"
import { timestampParts, utcDate } from "../utils/dateTime"

function TimeWithTooltip({ iso, utc, local, detail = "UTC", dateLink }) {
  const { show, hide, description, tooltip } = useTooltip(detail, local ? 280 : 56, !local)
  const events = { "aria-describedby": description, onPointerEnter: show, onPointerLeave: hide, onFocus: show, onBlur: hide }
  return <>
    {dateLink ? <Link to={dateLink.to} aria-label={utc + " UTC, " + dateLink.label} {...events}>
      <time className="timestamp" dateTime={iso}>{utc}</time>
    </Link> : <time className="timestamp" dateTime={iso} tabIndex={0} {...events} onClick={show}>
      {utc}{local && <span> {local}</span>}
    </time>}
    {tooltip}
  </>
}

export default memo(function Timestamp({ value, zone, fallback = "—", dateOnly, dateLink }) {
  const parts = value != null && timestampParts(dateOnly ? utcDate(value) : value, zone)
  if (!parts) return fallback
  if (!dateOnly && !parts.local) return <time dateTime={parts.iso}>{parts.utc}</time>
  return <TimeWithTooltip {...parts} dateLink={dateOnly && dateLink} />
})
