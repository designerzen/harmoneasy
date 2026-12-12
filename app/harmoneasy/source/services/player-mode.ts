export const EVENT_PLAYER_UNLOCKED = "player-unlocked"
export const UNLOCK_HOLD_MS = 3000

export interface PlayerMode {
	player: boolean
	locked: boolean
	pin?: string
	view?: "pads" | "controls"
}

/** Query overrides fragment, which overrides /parts/v1/ key/value pairs. PINs stay in fragments. */
export function parsePlayerMode(location: string): PlayerMode {
	const url = new URL(location)
	const hash = new URLSearchParams(url.hash.slice(1))
	const path = new URLSearchParams()
	const route = url.searchParams.get("parts-route") ?? url.pathname
	const parts = ("/" + route).split("/parts/v1/")[1]?.split("/") ?? []
	for (let index = 0; index + 1 < parts.length; index += 2) {
		try {
			path.set(parts[index], decodeURIComponent(parts[index + 1]))
		} catch {
			/* Invalid routes are reported by the preset loader. */
		}
	}
	const value = (key: string) => url.searchParams.get(key) ?? hash.get(key) ?? path.get(key)
	const locked = value("lock") === "1"
	const pin = hash.get("pin")
	const view = hash.get("player-view")
	return {
		player: value("player") === "1" || locked,
		locked,
		...(pin && /^\d{4}$/.test(pin) ? { pin } : {}),
		...(view === "pads" || view === "controls" ? { view } : {})
	}
}

const PIN_STORAGE_KEY = "harmoneasy-player-pin"
const PIN_PATTERN = /^\d{4}$/
interface StoredPin {
	salt: string
	hash: string
}
// Used when storage is blocked, so a PIN still lasts for the session.
let memoryPin: StoredPin | undefined
let adopting: Promise<unknown> = Promise.resolve()

const hex = (bytes: ArrayBuffer) =>
	Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("")
async function hashPin(pin: string, salt: string): Promise<string> {
	return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:${pin}`)))
}
function readStoredPin(): StoredPin | undefined {
	try {
		const saved = JSON.parse(localStorage.getItem(PIN_STORAGE_KEY) ?? "null")
		if (typeof saved?.salt === "string" && typeof saved?.hash === "string") {return saved}
	} catch {
		/* Blocked or corrupt storage falls back to the in-memory PIN. */
	}
	return memoryPin
}
/** The PIN lives only on this device, as a salted hash, and is never part of a link. */
export async function setDevicePin(pin: string): Promise<boolean> {
	if (!PIN_PATTERN.test(pin)) {return false}
	const salt = hex(crypto.getRandomValues(new Uint8Array(16)).buffer)
	const stored = { salt, hash: await hashPin(pin, salt) }
	memoryPin = stored
	try {
		localStorage.setItem(PIN_STORAGE_KEY, JSON.stringify(stored))
	} catch {
		/* The in-memory copy still protects this session. */
	}
	return true
}
export function clearDevicePin() {
	memoryPin = undefined
	try {
		localStorage.removeItem(PIN_STORAGE_KEY)
	} catch {
		/* Nothing stored when storage is blocked. */
	}
}
/** A #pin in the address bar is moved to device storage and removed from the URL. */
export function adoptUrlPin(): Promise<unknown> {
	const url = new URL(window.location.href)
	const hash = new URLSearchParams(url.hash.slice(1))
	const pin = hash.get("pin")
	if (pin === null) {return adopting}
	hash.delete("pin")
	url.hash = hash.toString()
	window.history.replaceState(window.history.state, "", url)
	adopting = setDevicePin(pin)
	return adopting
}

let unlocked = false
export const playerMode = (): PlayerMode & { hasPin: boolean } => {
	const mode = parsePlayerMode(window.location.href)
	return {
		...mode,
		locked: mode.locked && !unlocked,
		hasPin: Boolean(mode.pin) || Boolean(readStoredPin())
	}
}
export async function unlockPlayer(pin?: string): Promise<boolean> {
	await adopting
	const stored = readStoredPin()
	if (stored && (!pin || (await hashPin(pin, stored.salt)) !== stored.hash)) {return false}
	unlocked = true
	document.documentElement.dataset.playerLocked = "false"
	document.dispatchEvent(new Event(EVENT_PLAYER_UNLOCKED))
	return true
}

const PLAYER_KEYS = ["player", "lock", "pin", "player-view"]
/** The same page and preset route without player, lock or PIN settings, for editing. */
export function editorUrl(location: string): string {
	const url = new URL(location)
	for (const key of PLAYER_KEYS) {url.searchParams.delete(key)}
	const hash = new URLSearchParams(url.hash.slice(1))
	for (const key of PLAYER_KEYS) {hash.delete(key)}
	url.hash = hash.toString()
	const marker = "/parts/v1/"
	const at = url.pathname.indexOf(marker)
	if (at >= 0) {
		const parts = url.pathname.slice(at + marker.length).split("/")
		const kept: string[] = []
		for (let index = 0; index < parts.length; index += 2) {
			if (!PLAYER_KEYS.includes(parts[index]) && parts[index])
				{kept.push(parts[index], parts[index + 1] ?? "")}
		}
		url.pathname =
			url.pathname.slice(0, at) + (kept.length ? marker + kept.join("/") + "/" : "/")
	}
	return url.href
}

/** A cancelled or interrupted hold never contributes time to the next attempt. */
export function createUnlockHold(now: () => number = () => performance.now()) {
	let started: number | undefined
	return {
		start() {
			started ??= now()
		},
		cancel() {
			started = undefined
		},
		progress() {
			return started === undefined
				? 0
				: Math.min(1, Math.max(0, now() - started) / UNLOCK_HOLD_MS)
		},
		complete() {
			const complete = started !== undefined && now() - started >= UNLOCK_HOLD_MS
			started = undefined
			return complete
		}
	}
}