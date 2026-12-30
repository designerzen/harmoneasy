/** A link relative to the site base, or absolute when it starts with a scheme. */
type GuideLink = [label: string, href: string]

interface HardwareEntry {
	id: string
	name: string
	summary: string
	capabilities: string[]
	needs: string
	links?: GuideLink[]
}

interface HardwareSection {
	id: string
	title: string
	intro: string
	entries: HardwareEntry[]
}

const preset = (label: string, path: string): GuideLink => [label, `presets/${path}/`]

export const HARDWARE_SECTIONS: HardwareSection[] = [
	{
		id: "built-in",
		title: "Already on your device",
		intro: "Nothing to buy. Every setup can be played this way.",
		entries: [
			{
				id: "touch",
				name: "Touchscreen, mouse or trackpad",
				summary: "Tap, drag and strum on screen.",
				capabilities: [
					"Onscreen piano keys and eight numbered pads for notes, chords, drums or samples",
					"Strum Strings: strum, pluck and mute harp, guitar or bass strings",
					"Sound wheel, note dial, note slider, XY pitch pad and pitch-bend grid",
					"Music Mouse: move left and right for pitch, up and down for register, always in key",
					"Control surfaces: large controls (44 px minimum) that fill the screen in player mode"
				],
				needs: "Any modern browser.",
				links: [
					preset("Glass Constellation", "inputs/touch/glass-constellation"),
					preset("Harp strings", "inputs/strum-strings/harp"),
					preset("Prism (mouse)", "inputs/magic-mouse/prism")
				]
			},
			{
				id: "computer-keyboard",
				name: "Computer keyboard",
				summary: "Your QWERTY keys become an instrument.",
				capabilities: [
					"Chromatic notes from Q; the harmoniser keeps them in key",
					"Four modes: notes and shortcuts, notes only, shortcuts only, or custom bindings",
					"Enter plays and stops, Space taps tempo, arrows change tempo or bend pitch",
					"Number keys trigger pads, so keyboard-emulating devices work too"
				],
				needs: "Any modern browser. Keep the Harmoneasy window focused.",
				links: [preset("Midnight Atlas", "inputs/keyboard/midnight-atlas")]
			}
		]
	},
	{
		id: "music",
		title: "Music hardware",
		intro: "Plug in and play. Devices are found when connected and come back when replugged.",
		entries: [
			{
				id: "midi",
				name: "USB MIDI keyboards, pads and controllers",
				summary: "Any class-compliant MIDI device.",
				capabilities: [
					"Notes with velocity, controllers, pitch bend, pressure and program changes",
					"Newly connected devices are offered to the setup you are playing",
					"Over 250 devices from 43 makers are recognised by name, with a panel diagram, named controls, modes, a ready-made control surface and setup guides",
					"MIDI learn: move a knob to bind it to any on-screen control"
				],
				needs: "Chrome, Edge, Firefox or Opera (Web MIDI). On Safari, use the desktop app.",
				links: [["MIDI device catalog", "midi-devices.html"]]
			},
			{
				id: "bluetooth-midi",
				name: "Bluetooth MIDI",
				summary: "Wireless keyboards and controllers, no cable.",
				capabilities: [
					"Pairs from the browser and plays like a USB device",
					"Also sends MIDI out to Bluetooth synths"
				],
				needs: "Chrome or Edge on desktop or Android (Web Bluetooth), or the desktop app.",
				links: [preset("Pocket Ensemble", "inputs/ble-midi/pocket-ensemble")]
			},
			{
				id: "native-midi",
				name: "Native MIDI and MIDI 2.0",
				summary: "Direct operating-system MIDI for studios and newer instruments.",
				capabilities: [
					"Windows MIDI Services, CoreMIDI (macOS) and ALSA (Linux)",
					"MIDI 2.0 input and output with per-note controllers and 16-bit resolution",
					"Works with devices that browsers cannot reach"
				],
				needs: "The Harmoneasy desktop app."
			},
			{
				id: "stream-deck",
				name: "Elgato Stream Deck",
				summary: "Regular or MK.2 (15 keys) and XL (32 keys).",
				capabilities: [
					"One profile: a Home menu plus Pads, Drums, Chords, Notes and Samples",
					"Keys 1–9 trigger the selected bank; edit any pad's label, key and notes",
					"Octave and root controls; Home silences held notes",
					"Every key is mirrored on screen with held-key lights"
				],
				needs: "Windows with the Stream Deck app and the free Harmoneasy profile.",
				links: [
					["Stream Deck setup", "stream-deck.html"],
					preset("Regular setup", "hardware/stream-deck/regular"),
					preset("XL setup", "hardware/stream-deck/xl")
				]
			},
			{
				id: "cosmo",
				name: "Cosmo Dots",
				summary: "Eight triggers set up for Cosmo.",
				capabilities: [
					"Eight configurable triggers, each a note, chord, drum or sample",
					"Mirrored on screen, so they can also be tapped"
				],
				needs: "Any modern browser.",
				links: [preset("Cosmo Dots setup", "hardware/cosmo/dots")]
			},
			{
				id: "access-instruments",
				name: "Adaptive instruments",
				summary: "Instruments designed for disabled players.",
				capabilities: [
					"Arcana Strum: adaptive guitar with a strum handle and five-key or three-key playing",
					"Soundbeam 1, 2, 5 and 6, and Desktop Soundbeam: play by moving through ultrasonic beams",
					"Skoog 2.0: a soft cube with five squeezable faces",
					"Skwitch: a single-button accessory"
				],
				needs: "MIDI support as above. Some devices reach the computer through their own app.",
				links: [
					preset("Arcana Strum setup", "hardware/arcana/strum"),
					["Device details", "midi-devices.html"]
				]
			}
		]
	},
	{
		id: "movement",
		title: "Movement and gesture",
		intro: "Play with hands, arms or the whole body.",
		entries: [
			{
				id: "gamepad",
				name: "Game controllers",
				summary: "Xbox, PlayStation, Switch Pro and other standard controllers.",
				capabilities: [
					"Chord mode: the D-pad picks the root and face buttons play major, minor and seventh chords",
					"Melodic mode: the right stick picks pitch and register; face buttons play scale notes",
					"Drum mode: face buttons play drums, sticks shape the mix",
					"Arpeggiator mode: up, down, up-down or random patterns at stick-controlled speed",
					"Rumbles in time with the music (Chrome and Edge)"
				],
				needs: "Any modern browser. Press a button once so the browser can see the controller.",
				links: [preset("Neon Arcade", "inputs/gamepad/neon-arcade")]
			},
			{
				id: "phone-motion",
				name: "Phone or tablet motion",
				summary: "Tilt, strike or turn the device itself.",
				capabilities: [
					"Tilt: roll to walk a scale, tilt towards you to play louder",
					"Strike: swing like a drumstick; the direction chooses kick, snare or hi-hat",
					"Compass: turn on the spot, and each direction plays a chord in the key",
					"Controls: movement and shakes move sliders and press pads on a control surface"
				],
				needs: "A phone or tablet with motion sensors. iPhone and iPad ask for permission."
			},
			{
				id: "camera",
				name: "Camera hand tracking",
				summary: "Play in the air in front of any webcam.",
				capabilities: [
					"Pinch to play; hand position chooses the pitch",
					"Adjustable pinch sensitivity for smaller or less precise movements"
				],
				needs: "A camera, camera permission and a model download.",
				links: [preset("Kinetic Choir", "inputs/camera/kinetic-choir")]
			},
			{
				id: "leap-motion",
				name: "Leap Motion",
				summary: "Precise 3D hand tracking.",
				capabilities: [
					"Theremin glides, scales, chords, arpeggios and strums over 2D and 3D surfaces",
					"Falls back to the camera or a pointer when no Leap Motion is connected"
				],
				needs: "A Leap Motion controller with its tracking software running.",
				links: [preset("Aurora", "inputs/leap-motion/aurora")]
			}
		]
	},
	{
		id: "sound-in",
		title: "Sound in",
		intro: "Voices, claps and instruments become music the app can follow.",
		entries: [
			{
				id: "microphone",
				name: "Microphone",
				summary: "Built-in or USB microphones.",
				capabilities: [
					"Triggers: claps and taps play notes, with an adjustable threshold",
					"Melody: hum or sing one note at a time with low latency",
					"Pitch: hear several notes at once using machine learning",
					"Chords: follow the chords played and estimate the key",
					"Timbre: tone and loudness move controls",
					"Tempo: follow the tempo of live music"
				],
				needs: "Microphone permission. Headphones stop the app hearing itself.",
				links: [
					preset("Voice Garden", "inputs/microphone/voice-garden"),
					preset("Percussive Fireflies", "inputs/microphone/percussive-fireflies")
				]
			},
			{
				id: "dvs",
				name: "DJ control vinyl",
				summary: "Serato control vinyl or CD through a line input.",
				capabilities: [
					"Tempo and play or stop follow the record",
					"Direction is detected with a stereo signal; playing backwards holds the clock",
					"Absolute track position is not read"
				],
				needs: "A Serato v2 control signal and an audio interface line input."
			}
		]
	},
	{
		id: "access",
		title: "Switches and big buttons",
		intro: "Full play with one or two switches.",
		entries: [
			{
				id: "switch",
				name: "Accessibility switches",
				summary: "Any switch or interface that sends Space, Enter or arrow keys.",
				capabilities: [
					"One-switch auto scan at 1.5, 1.0 or 0.6 seconds per pad",
					"Two-switch step and select: one switch moves, the other plays",
					"Notes stop after a set time or latch on and off",
					"Spoken or tone cues as the scan moves; dwell to play by hovering",
					"Player mode hides everything except the music, with a three-second hold to unlock"
				],
				needs: "Any modern browser. Open the Pads view of the focus stage."
			}
		]
	},
	{
		id: "out",
		title: "Sound and feedback out",
		intro: "Hear it, feel it or send it on.",
		entries: [
			{
				id: "speakers",
				name: "Speakers and headphones",
				summary: "Built-in synths, samplers, drum kits and effects.",
				capabilities: ["Low-latency audio with a mixer and per-instrument volume"],
				needs: "Any modern browser. Sound starts after the first tap or key press."
			},
			{
				id: "midi-out",
				name: "MIDI out",
				summary: "Drive hardware synths or music software.",
				capabilities: [
					"Send harmonised notes and controllers over USB, Bluetooth, native MIDI or MIDI 2.0",
					"Choose a channel per instrument"
				],
				needs: "The same browser support as MIDI in."
			},
			{
				id: "vibration",
				name: "Vibration",
				summary: "Feel the beat or the notes.",
				capabilities: [
					"Phones and game controllers vibrate when notes in a chosen range play",
					"Useful for players who are deaf or hard of hearing"
				],
				needs: "Android phones, or a controller with rumble in Chrome or Edge. iPhones do not vibrate."
			}
		]
	},
	{
		id: "sync",
		title: "Sync and remote control",
		intro: "Play in time with other gear and control the app from elsewhere.",
		entries: [
			{
				id: "clock",
				name: "MIDI clock",
				summary: "Follow the tempo of a drum machine, sequencer or music software.",
				capabilities: [
					"Followed automatically as soon as a connected device plays",
					"Start, stop, continue and song position"
				],
				needs: "A MIDI connection, as above."
			},
			{
				id: "osc",
				name: "OSC",
				summary: "Open Sound Control from music software and creative-coding tools.",
				capabilities: [
					"Receive and send notes and controllers through an OSC WebSocket bridge",
					"A music app's transport can drive the tempo"
				],
				needs: "An OSC-to-WebSocket bridge.",
				links: [preset("Signal Observatory", "inputs/osc/signal-observatory")]
			},
			{
				id: "room",
				name: "Other phones, tablets and computers",
				summary: "Join devices in a shared room.",
				capabilities: [
					"Invite with a link or QR code; everyone plays to the same tempo",
					"Start the same setup on every device",
					"Each person plays with whatever hardware their own device has"
				],
				needs: "Every device online. Open Shared room in the app."
			},
			{
				id: "remote",
				name: "Remote control window",
				summary: "A control panel beside the app, for a helper or another program.",
				capabilities: [
					"Play notes and drums, move controllers, run the transport and load presets",
					"Press, switch or set every control the app offers"
				],
				needs: "The same computer. Open Remote in the app.",
				links: [["Remote control", "protocol-remote.html"]]
			}
		]
	}
]

const escape = (text: string) => text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`)

const href = (base: string, target: string) =>
	/^[a-z]+:/i.test(target) ? target : `${base}${target}`

/** Every supported kind of hardware, what it can do and what it needs. */
export function createHardwareGuide(base = import.meta.env.BASE_URL) {
	const element = document.createElement("main")
	element.className = "hardware-guide"
	const card = (entry: HardwareEntry) => `
		<article class="hardware-card" id="${entry.id}" aria-labelledby="${entry.id}-title">
			<h3 id="${entry.id}-title">${escape(entry.name)}</h3>
			<p class="hardware-summary">${escape(entry.summary)}</p>
			<ul>${entry.capabilities.map((line) => `<li>${escape(line)}</li>`).join("")}</ul>
			<p class="hardware-needs"><strong>Needs</strong> ${escape(entry.needs)}</p>
			${
				entry.links?.length
					? `<p class="hardware-links">${entry.links
							.map(
								([label, target]) =>
									`<a href="${href(base, target)}">${escape(label)}</a>`
							)
							.join("")}</p>`
					: ""
			}
		</article>`
	element.innerHTML = `
		<header class="hardware-header"><a href="${base}" class="hardware-brand">Harmoneasy</a></header>
		<section class="hardware-intro" aria-labelledby="hardware-title">
			<h1 id="hardware-title">Supported hardware</h1>
			<p>Play with what you have. Every setup also works on screen, so no device is ever required.</p>
		</section>
		<nav class="hardware-nav" aria-label="Hardware types">${HARDWARE_SECTIONS.map(
			(section) => `<a href="#${section.id}">${escape(section.title)}</a>`
		).join("")}</nav>
		${HARDWARE_SECTIONS.map(
			(section) => `
		<section class="hardware-section" id="${section.id}" aria-labelledby="${section.id}-heading">
			<div class="hardware-section-heading"><h2 id="${section.id}-heading">${escape(section.title)}</h2><p>${escape(section.intro)}</p></div>
			<div class="hardware-grid">${section.entries.map(card).join("")}</div>
		</section>`
		).join("")}
		<footer class="hardware-footer"><p>Not listed? Anything that sends MIDI or acts as a keyboard will work. <a href="${base}">Open Harmoneasy</a></p></footer>`
	return element
}