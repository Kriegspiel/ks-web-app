export async function spectatorRequest(path, payload, signal) {
  const response = await fetch(`/api/game/${path}`, {
    method: payload ? "POST" : "GET",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
    signal,
  })
  if (!response.ok) throw new Error("Spectator access could not be verified.")
  return response.json()
}
