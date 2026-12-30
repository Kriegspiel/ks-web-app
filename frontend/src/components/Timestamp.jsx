import { memo } from "react"
import { useTooltip } from "../hooks/useTooltip"
import { timestampParts } from "../utils/dateTime"

function LocalTime({ iso, utc, local, detail }) {
  const { show, hide, description, tooltip } = useTooltip(detail, 280)
  return <>
    <time className="timestamp" dateTime={iso} tabIndex={0} aria-describedby={description}
      onPointerEnter={show} onPointerLeave={hide} onFocus={show} onBlur={hide} onClick={show}>
      {utc} <span>{local}</span>
    </time>
    {tooltip}
  </>
}

export default memo(function Timestamp({ value, zone, fallback = "—" }) {
  const parts = value != null && timestampParts(value, zone)
  if (!parts) return fallback
  if (!parts.local) return <time dateTime={parts.iso}>{parts.utc}</time>
  return <LocalTime {...parts} />
})
