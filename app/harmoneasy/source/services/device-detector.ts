import {
	EVENT_DEVICE_CHANGE,
	EVENT_GAMEPAD_CONNECTED,
	EVENT_GAMEPAD_DISCONNECTED,
	EVENT_MIDIMESSAGE,
	EVENT_STATE_CHANGE
} from "audiobus/events/event-constants"
import {
	loadMidiProfilesForPorts,
	matchMidiDeviceProfile,
	MIDI_DEVICE_PROFILES,
	onMidiDeviceProfilesChanged
} from "audiobus/hardware/midi-devices/device-profiles"
import {
	controlMessage,
	type MidiDeviceProfile,
	type MidiGuiNode
} from "audiobus/hardware/midi-devices/device-profile-schema"
import { noteNumberToName } from "audiobus/conversion/note-to-name"
import type { WizardInput } from "./setup-designer"

export type DetectedDeviceKind = "midi" | "gamepad" | "camera" | "microphone"

export interface DetectedDevice {
	id: string
	kind: DetectedDeviceKind
	name: string
	/**
	 * The wizard input this device plays through. MIDI and gamepads can also be chosen by
	 * using them; cameras and microphones are only listed, so they count as present.
	 */
	input?: WizardInput
	/** Deliberate presses, knob turns or stick moves heard so far, capped at the threshold. */
	activity: number
	/** The name the browser reports, when a device profile gives a friendlier one. */
	port?: string
	/** What a profiled MIDI device can do, from the midi-devices library. */
	profile?: DetectedMidiProfile
	/** The most recent key, knob, button or stick the player used, in words. */
	lastAction?: string
	/** Counts every action, so a display can flash once per action. */
	actions: number
}

export interface DetectedMidiProfile {
	id: string
	/** The library's product and maker names, shown to confirm the match. */
	name: string
	manufacturer: string
	description: string
	/** The profile icon, or its panel artwork when it has no icon. */
	icon?: string
	abilities: string[]
	/** Hardware control groups such as "Faders" or "Transport". */
	controls: string[]
}

/** More than two deliberate inputs from one device count as the player choosing it. */
export const DEVICE_ACTIVITY_THRESHOLD = 3
const AXIS_DEADZONE = 0.5

interface DetectorOptions {
	onChange: (devices: readonly DetectedDevice[]) => void
	onActive: (device: DetectedDevice) => void
	threshold?: number
	requestFrame?: (callback: () => void) => number
	cancelFrame?: (handle: number) => void
}

const titleCase = (text: string) =>
	text === text.toUpperCase() ? text.charAt(0) + text.slice(1).toLowerCase() : text

/** Names a MIDI port from its midi-devices profile, falling back to what the browser reports. */
export function describeMidiPort(port: {
	id?: string
	name?: string | null
	manufacturer?: string | null
}): Pick<DetectedDevice, "name" | "port" | "profile"> {
	const portName = port.name?.trim() || ""
	const maker = port.manufacturer?.trim() || ""
	const fallback =
		(maker && !portName.toLowerCase().startsWith(maker.toLowerCase())
			? `${maker} ${portName}`
			: portName
		).trim() || "MIDI device"
	const profileId = matchMidiDeviceProfile({
		id: port.id,
		name: portName,
		manufacturer: maker || undefined
	})
	const profile = profileId ? MIDI_DEVICE_PROFILES[profileId] : undefined
	if (!profile) {
		return { name: fallback }
	}
	const name = profile.name.startsWith(profile.manufacturer)
		? profile.name
		: [profile.manufacturer, profile.name].filter(Boolean).join(" ")
	return {
		name,
		port: portName && portName !== name ? portName : undefined,
		profile: {
			id: profile.id,
			name: profile.name,
			manufacturer: profile.manufacturer,
			description: profile.description,
			icon: profile.icon ?? artwork(profile.gui),
			abilities: [...profile.abilities],
			controls: [
				...new Set(
					profile.hardwareControls.map((control) =>
						titleCase(control.split(":")[0].trim())
					)
				)
			]
		}
	}
}

function artwork(node: MidiGuiNode): string | undefined {
	if (node.type === "image" && node.src) {
		return node.src
	}
	for (const child of node.children ?? []) {
		const src = artwork(child)
		if (src) {
			return src
		}
	}
}

const MIDI_MESSAGE_TYPES: Record<
	number,
	"note" | "cc" | "programChange" | "channelPressure" | "pitchBend"
> = {
	0x90: "note",
	0xb0: "cc",
	0xc0: "programChange",
	0xd0: "channelPressure",
	0xe0: "pitchBend"
}

/**
 * Says in words what a MIDI message did, naming the key, pad or knob from the
 * device's midi-devices profile when it lists that control.
 */
export function describeMidiMessage(
	data: ArrayLike<number>,
	profile?: MidiDeviceProfile
): string | undefined {
	const status = data[0] & 0xf0
	const channel = (data[0] & 0x0f) + 1
	const type = MIDI_MESSAGE_TYPES[status]
	if (data[0] >= 0xf0 || (status === 0x90 && !data[2])) {
		return
	}
	const number = type === "note" || type === "cc" ? data[1] : undefined
	const control = profile?.controls.find((item) =>
		(item.messages ?? [controlMessage(item)]).some(
			(message) =>
				message.type === type &&
				(message.number === undefined || message.number === number) &&
				(message.channel === undefined || message.channel === channel)
		)
	)
	const label = control?.label
	const action =
		status === 0x90
			? `${label ? `${label} · ` : ""}Note ${noteNumberToName(data[1])}, velocity ${data[2]}`
			: status === 0xb0
				? `${label ?? `Control ${data[1]}`} → ${data[2]}${label ? ` (CC ${data[1]})` : ""}`
				: status === 0xe0
					? `${label ?? "Pitch bend"} → ${((data[2] << 7) | data[1]) - 8192}`
					: status === 0xc0
						? `${label ?? "Program"} ${data[1] + 1}`
						: status === 0xd0
							? `${label ?? "Pressure"} → ${data[1]}`
							: status === 0xa0
								? `Key pressure ${noteNumberToName(data[1])} → ${data[2]}`
								: undefined
	return action && `${action} · channel ${channel}`
}

const STICKS = ["Left stick", "Left stick", "Right stick", "Right stick"]
/** Names gamepad buttons and sticks by their standard-layout position. */
export function describeGamepadAction(buttons: number[], axes: number[]) {
	return [
		...buttons.map((index) => `Button ${index + 1}`),
		...axes.map((index) => STICKS[index] ?? `Axis ${index + 1}`)
	]
		.filter((name, index, all) => all.indexOf(name) === index)
		.join(" + ")
}

const gamepadName = (id: string) => id.replace(/\s*\(.*\)\s*$/, "").trim() || "Game controller"

/**
 * Lists the controllers, music keyboards, cameras and microphones available to
 * this browser and watches MIDI and gamepad devices for activity, so that a
 * player can choose a device by pressing its keys or moving its sticks.
 */
export function createDeviceDetector(options: DetectorOptions) {
	const threshold = options.threshold ?? DEVICE_ACTIVITY_THRESHOLD
	const requestFrame =
		options.requestFrame ?? ((callback: () => void) => requestAnimationFrame(callback))
	const cancelFrame = options.cancelFrame ?? ((handle: number) => cancelAnimationFrame(handle))
	const devices = new Map<string, DetectedDevice>()
	const midiListeners = new Map<MIDIInput, (event: Event) => void>()
	const padStates = new Map<number, { buttons: boolean[]; axes: boolean[] }>()
	let midiAccess: MIDIAccess | undefined
	let frame: number | undefined
	let stopped = false

	const emit = () => {
		if (!stopped) {
			options.onChange([...devices.values()])
		}
	}
	const remove = (predicate: (device: DetectedDevice) => boolean) => {
		let changed = false
		for (const [id, device] of devices) {
			if (predicate(device)) {
				devices.delete(id)
				changed = true
			}
		}
		return changed
	}
	const add = (device: Omit<DetectedDevice, "activity" | "actions">) => {
		if (devices.has(device.id)) {
			return false
		}
		devices.set(device.id, { ...device, activity: 0, actions: 0 })
		return true
	}
	// Every action is shown; only the first few count towards choosing the device.
	const register = (id: string, action: string | undefined, count = 1) => {
		const device = devices.get(id)
		if (stopped || !device) {
			return
		}
		device.lastAction = action ?? device.lastAction
		device.actions++
		const choosing = device.activity < threshold
		device.activity = Math.min(threshold, device.activity + count)
		emit()
		if (choosing && device.activity >= threshold) {
			options.onActive(device)
		}
	}

	// MIDI: count channel messages, ignore clock, active sensing and note-offs.
	const syncMidi = () => {
		if (!midiAccess || stopped) {
			return
		}
		const present = new Set<string>()
		let changed = false
		midiAccess.inputs.forEach((input) => {
			if (input.state === "disconnected") {
				return
			}
			const id = `midi:${input.id}`
			present.add(id)
			const described = describeMidiPort(input)
			const existing = devices.get(id)
			if (existing) {
				// A profile may arrive after the port was first listed.
				if (existing.profile?.id !== described.profile?.id) {
					Object.assign(existing, { port: undefined, profile: undefined }, described)
					changed = true
				}
			} else {
				changed = add({ id, kind: "midi", input: "midi", ...described }) || changed
			}
			if (!midiListeners.has(input)) {
				const listener = (event: Event) => {
					const data = (event as MIDIMessageEvent).data
					if (!data?.length) {
						return
					}
					const status = data[0] & 0xf0
					const noteOff = status === 0x80 || (status === 0x90 && (data[2] ?? 0) === 0)
					if (data[0] < 0xf0 && !noteOff) {
						const profileId = devices.get(id)?.profile?.id
						register(
							id,
							describeMidiMessage(
								data,
								profileId ? MIDI_DEVICE_PROFILES[profileId] : undefined
							)
						)
					}
				}
				input.addEventListener(EVENT_MIDIMESSAGE, listener)
				midiListeners.set(input, listener)
			}
		})
		for (const [input, listener] of midiListeners) {
			if (!present.has(`midi:${input.id}`)) {
				input.removeEventListener(EVENT_MIDIMESSAGE, listener)
				midiListeners.delete(input)
			}
		}
		changed = remove((device) => device.kind === "midi" && !present.has(device.id)) || changed
		if (changed) {
			emit()
		}
	}
	// Fetch midi-devices profiles for the connected ports; matches refresh the list.
	const loadProfiles = () => {
		if (!midiAccess || stopped) {
			return
		}
		const ports: { id: string; name?: string; manufacturer?: string }[] = []
		midiAccess.inputs.forEach((input) =>
			ports.push({
				id: input.id,
				name: input.name ?? undefined,
				manufacturer: input.manufacturer ?? undefined
			})
		)
		void loadMidiProfilesForPorts(ports).catch(() => {
			// Profiles are optional: unprofiled devices keep their port names.
		})
	}
	const stopProfiles = onMidiDeviceProfilesChanged(syncMidi)
	const onMidiStateChange = () => {
		syncMidi()
		loadProfiles()
	}
	if (typeof navigator.requestMIDIAccess === "function") {
		navigator
			.requestMIDIAccess({ sysex: false })
			.then((access) => {
				if (stopped) {
					return
				}
				midiAccess = access
				access.addEventListener(EVENT_STATE_CHANGE, onMidiStateChange)
				onMidiStateChange()
			})
			.catch(() => {
				// MIDI permission refused or unsupported: other devices still work.
			})
	}

	// Gamepads: browsers reveal a pad after its first button press, then we poll.
	const pads = () => [...(navigator.getGamepads?.() ?? [])].filter((pad): pad is Gamepad => !!pad)
	const syncPads = () => {
		const list = pads()
		let changed = false
		for (const pad of list) {
			changed =
				add({
					id: `gamepad:${pad.index}`,
					kind: "gamepad",
					name: gamepadName(pad.id),
					input: "gamepad"
				}) || changed
		}
		const present = new Set(list.map((pad) => `gamepad:${pad.index}`))
		changed =
			remove((device) => device.kind === "gamepad" && !present.has(device.id)) || changed
		for (const index of padStates.keys()) {
			if (!present.has(`gamepad:${index}`)) {
				padStates.delete(index)
			}
		}
		if (changed) {
			emit()
		}
		return list
	}
	const poll = () => {
		frame = undefined
		if (stopped) {
			return
		}
		for (const pad of syncPads()) {
			const buttons = pad.buttons.map((button) => button.pressed)
			const axes = pad.axes.map((value) => Math.abs(value) > AXIS_DEADZONE)
			const previous = padStates.get(pad.index)
			padStates.set(pad.index, { buttons, axes })
			if (!previous) {
				// A pad that appears with a button down was revealed by that press.
				const held = buttons.flatMap((pressed, index) => (pressed ? [index] : []))
				if (held.length) {
					register(`gamepad:${pad.index}`, describeGamepadAction(held, []))
				}
				continue
			}
			const pressed = buttons.flatMap((down, index) =>
				down && !previous.buttons[index] ? [index] : []
			)
			const moved = axes.flatMap((tilted, index) =>
				tilted && !previous.axes[index] ? [index] : []
			)
			if (pressed.length + moved.length) {
				register(
					`gamepad:${pad.index}`,
					describeGamepadAction(pressed, moved),
					pressed.length + moved.length
				)
			}
		}
		frame = requestFrame(poll)
	}
	const onPadChange = () => syncPads()
	window.addEventListener(EVENT_GAMEPAD_CONNECTED, onPadChange)
	window.addEventListener(EVENT_GAMEPAD_DISCONNECTED, onPadChange)
	if (typeof navigator.getGamepads === "function") {
		frame = requestFrame(poll)
	}

	// Cameras and microphones: list what is plugged in; using them needs permission.
	const media = navigator.mediaDevices
	const syncMedia = async () => {
		let list: MediaDeviceInfo[]
		try {
			list = (await media?.enumerateDevices?.()) ?? []
		} catch {
			return
		}
		if (stopped) {
			return
		}
		const counts = { camera: 0, microphone: 0 }
		const present = new Set<string>()
		let changed = false
		for (const info of list) {
			const kind =
				info.kind === "videoinput"
					? "camera"
					: info.kind === "audioinput"
						? "microphone"
						: undefined
			// Chrome lists the system default and communications device twice.
			if (!kind || ["default", "communications"].includes(info.deviceId)) {
				continue
			}
			counts[kind]++
			const id = `${kind}:${info.deviceId || counts[kind]}`
			present.add(id)
			const fallback = kind === "camera" ? "Camera" : "Microphone"
			changed =
				add({
					id,
					kind,
					name:
						info.label || (counts[kind] > 1 ? `${fallback} ${counts[kind]}` : fallback),
					input: kind === "camera" ? "camera-gestures" : "microphone-pitch"
				}) || changed
		}
		changed =
			remove(
				(device) =>
					(device.kind === "camera" || device.kind === "microphone") &&
					!present.has(device.id)
			) || changed
		if (changed) {
			emit()
		}
	}
	const onMediaChange = () => void syncMedia()
	media?.addEventListener?.(EVENT_DEVICE_CHANGE, onMediaChange)
	void syncMedia()

	return {
		devices: () => [...devices.values()],
		stop: () => {
			if (stopped) {
				return
			}
			stopped = true
			if (frame !== undefined) {
				cancelFrame(frame)
			}
			window.removeEventListener(EVENT_GAMEPAD_CONNECTED, onPadChange)
			window.removeEventListener(EVENT_GAMEPAD_DISCONNECTED, onPadChange)
			media?.removeEventListener?.(EVENT_DEVICE_CHANGE, onMediaChange)
			midiAccess?.removeEventListener(EVENT_STATE_CHANGE, onMidiStateChange)
			stopProfiles()
			for (const [input, listener] of midiListeners) {
				input.removeEventListener(EVENT_MIDIMESSAGE, listener)
			}
			midiListeners.clear()
		}
	}
}