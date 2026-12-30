export function viewerZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    return ""
  }
}

const calendar = /^\d{4}-\d{2}-\d{2}$/
const pad = n => String(n).padStart(2, "0")

// Mongo timestamps from older endpoints without an explicit offset are UTC.
function instant(value) {
  return new Date(typeof value === "string" && /T\d\d:\d\d(:\d\d(\.\d+)?)?$/.test(value) ? value + "Z" : value)
}

export function utcDate(value) {
  return value && instant(value).toJSON()?.slice(0, 10)
}

function localParts(date, zone) {
  const fields = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(date)
  const p = Object.fromEntries(fields.map(item => [item.type, item.value]))
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`
}

function offset(date, local) {
  return Math.round((Date.parse(local + "Z") - date.getTime()) / 60000)
}

export function cityName(zone) {
  return zone.split("/").at(-1).replaceAll("_", " ")
}

export function timestampParts(value, zone = viewerZone()) {
  if (calendar.test(value)) return { iso: value, utc: value }
  const date = instant(value)
  if (!Number.isFinite(date.getTime())) return null
  const iso = date.toISOString()
  const utc = iso.slice(0, 19).replace("T", " ") + " UTC"
  if (!zone) return { iso, utc }
  const wall = localParts(date, zone)
  const minutes = offset(date, wall)
  const sign = minutes < 0 ? "−" : "+"
  const label = pad(Math.floor(Math.abs(minutes) / 60)) + ":" + pad(Math.abs(minutes) % 60)
  const local = wall.replace("T", " ") + " " + cityName(zone)
  return { iso, utc, local, detail: zone + " (UTC" + sign + label + ")" }
}

export function localInput(value, zone) {
  return localParts(new Date(value), zone).slice(0, 16)
}

export function scheduleChoices(local, zone) {
  if (!local) return []
  const wall = Date.parse(local + ":00Z")
  const offsets = new Set([-1, 0, 1].map(day => {
    const date = new Date(wall + day * 86400000)
    return offset(date, localParts(date, zone))
  }))
  return [...offsets].map(minutes => new Date(wall - minutes * 60000).toISOString())
    .filter(iso => localInput(iso, zone) === local).sort()
}
