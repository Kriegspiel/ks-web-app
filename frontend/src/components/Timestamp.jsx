import { memo } from "react"
import { useTooltip } from "../hooks/useTooltip"
import { timestampParts, utcDate } from "../utils/dateTime"

function TimeWithTooltip({ iso, utc, local, detail = "UTC" }) {
  const { show, hide, description, tooltip } = useTooltip(detail, local ? 280 : 56, !local)
  return <>
    <time className="timestamp" dateTime={iso} tabIndex={0} aria-describedby={description}
      onPointerEnter={show} onPointerLeave={hide} onFocus={show} onBlur={hide} onClick={show}>
      {utc}{local && <span> {local}</span>}
    </time>
    {tooltip}
  </>
}

export default memo(function Timestamp({ value, zone, fallback = "—", dateOnly }) {
  const parts = value != null && timestampParts(dateOnly ? utcDate(value) : value, zone)
  if (!parts) return fallback
  if (!dateOnly && !parts.local) return <time dateTime={parts.iso}>{parts.utc}</time>
  return <TimeWithTooltip {...parts} />
})
