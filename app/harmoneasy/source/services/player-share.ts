import type { SurfaceState } from "control-surface/types"
import { surfaceShareURL, type PortableComponent } from "../components/graph/control-surface-share"
import { encodeAccessProfile, type AccessProfile } from "./access-profile"

export interface PlayerShareOptions {
	location: string
	profile: Partial<AccessProfile>
	surface?: SurfaceState
	components?: Map<string, PortableComponent>
	locked?: boolean
	view?: "pads" | "controls"
}

/** Compose the surface token with the original route, access profile and player settings. */
export function buildPlayerShareUrl(options: PlayerShareOptions): string {
	const url = new URL(options.location)
	const hash = new URLSearchParams(url.hash.slice(1))
	// Routed presets already describe their instruments; omit the redundant workspace bookmark.
	if (
		/\/(?:presets|preset|hardware|play|parts)\//.test(url.pathname) ||
		["preset", "setup", "mode", "inputs", "midi", "play"].some((key) =>
			url.searchParams.has(key)
		)
	)
		{hash.delete("harmoneasy-state")}
	if (options.view) {hash.set("player-view", options.view)}
	// An explicit flag also overrides a lock embedded in a parts path.
	url.searchParams.set("player", "1")
	url.searchParams.set("lock", options.locked ? "1" : "0")
	url.searchParams.set("access", encodeAccessProfile(options.profile))
	hash.delete("player")
	hash.delete("lock")
	hash.delete("access")
	// A PIN is set per device; it must never travel in a link or QR code.
	hash.delete("pin")
	if (options.surface) {
		const shared = new URL(
			surfaceShareURL(options.surface, options.components ?? new Map(), url.href)
		)
		hash.set("surface", new URLSearchParams(shared.hash.slice(1)).get("surface")!)
	}
	url.hash = hash.toString()
	return url.href
}

export const PLAYER_QR_MAX_LENGTH = 1800