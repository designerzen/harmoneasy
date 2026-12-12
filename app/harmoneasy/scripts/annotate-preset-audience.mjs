import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../presets")
const schoolAges = ["child", "teen", "adult"]
const olderAges = ["teen", "adult"]
const toddlerAges = ["young-child", "child"]

// Reviewed descriptions are deliberately separate from the mechanical device scan.
// Keys are filenames without .json; repeated names intentionally share a description.
const blurbs = {
	"answer-vocal": "Play a little tune that answers a singer.",
	arpeggios: "Hold a key and hear the notes dance one after another.",
	bass: "Make a deep, low tune for your song.",
	blank: "Choose your own sounds and build something new.",
	"call-response": "Take turns playing a tune for your friends to copy.",
	"chord-pulse": "Hold one key to make a bouncing group of notes.",
	classroom: "Make music together with your class.",
	"clean-lead": "Play short, clear notes that sound good together.",
	convert: "Move your song from one music app to another.",
	"daw-handoff": "Save your musical idea to finish in another music app.",
	"delayed-phrase": "Play a tune and hear it answer a little later.",
	"describe-readout": "Play a note and hear its name spoken out loud.",
	"describe-silently": "Play notes and read their names on the screen.",
	"dorian-colour": "Try a different set of notes and find a new mood.",
	"double-hit": "Tap once and hear each note twice.",
	"ensemble-any-song-gamepads":
		"Pick a song and play its parts with friends using pads or gamepads.",
	"ensemble-any-song": "Pick a song and give each friend a part to tap.",
	"first-notes": "Tap any key to make notes that sound good together.",
	"gamepad-music": "Try a tune on screen, then add a gamepad to play your way.",
	"group-bass": "Play the deep notes while your friends play along.",
	"group-chords": "Help your friends make a song with just one finger.",
	"hear-sevenths": "Press one key and discover a rich mix of notes.",
	"hear-triplets": "Hear notes bounce in groups of three.",
	"high-live": "Turn your tune into bright, high notes.",
	jam: "Make up a song with your friends.",
	live: "Play a tune and let the notes fit together.",
	"major-minor": "Hear how changing a few notes changes the mood.",
	"melody-hook": "Find a little tune you want to sing again.",
	"midi-chords": "Press one key to play a whole group of notes.",
	"midi-fifths": "Move your tune higher and hear how it changes.",
	"midi-to-score": "Turn your tune into music you can read.",
	"minor-arpeggio": "Hold one key and hear a gentle waterfall of notes.",
	"minor-song": "Make a soft, moody song with one finger.",
	"notation-touch": "See your notes and feel them buzz on a device that can vibrate.",
	offbeat: "Play short bursts of notes between the beats.",
	"one-finger": "Use one finger to play lots of notes together.",
	practice: "Try a few keys and make a gentle, moody tune.",
	"rapid-fill": "Tap a key to make a quick burst of notes.",
	"remix-bass": "Turn a tune you already have into a deep, low part.",
	"remix-fifths": "Move a song's notes higher to give it a new sound.",
	"remix-minor": "Give a tune you know a different mood.",
	"remix-plucks": "Make a busy tune into short, light notes.",
	remix: "Change a song you already have and make it your own.",
	"rolling-accompaniment": "Hold a key to add a rolling tune to your song.",
	"score-to-midi": "Bring written music into your music app.",
	"show-notation": "Watch the notes you play appear as written music.",
	"shuffle-ideas": "Tap a key and discover a surprise pattern of notes.",
	songwriting: "Try groups of notes and find the start of your own song.",
	"sparkle-hook": "Make a tiny tune with bright, sparkling notes.",
	"tracker-to-midi": "Take notes from an old computer tune and play with them.",
	"triplet-song": "Add a rolling tune that bounces in threes.",
	"vibrate-notes": "Play notes and feel them buzz on a device that can vibrate.",
	"wide-pattern": "Turn a little idea into a big, jumping tune.",
	"chord-arpeggiator": "Hold a key and hear a group of notes play one by one.",
	"connected-ornaments": "Join your notes with little musical curls.",
	"expressive-contour": "Make your tune grow louder as it climbs.",
	"falling-minor-arp": "Hold a key to hear soft notes tumble down.",
	"mirrored-melody": "Play a tune and hear its upside-down twin.",
	"release-octaves": "Let go of a key to hear a higher note answer.",
	"rotating-phrase": "Keep playing and hear your tune turn around.",
	"shuffled-chord-tones": "Hear the same group of notes in a new order each time.",
	"staccato-arp": "Hold a key to make a trail of short, bouncy notes.",
	"triplet-cascade": "Make a waterfall of notes that bounce in threes.",
	"two-note-shadow": "Play a note and hear a second note follow it.",
	"two-octave-pendulum": "Hear your tune swing between low and high notes.",
	"classic-chord": "Press one key to play a warm group of notes.",
	"classical-applied-dominant": "Hear a group of notes lead your song somewhere new.",
	"classical-applied-leading-tone": "Build a little musical puzzle that wants to move on.",
	"classical-ascending-five-six": "Hear groups of notes climb up like little steps.",
	"classical-authentic": "Make a musical ending that feels like coming home.",
	"classical-cadential-six-four": "Hold your breath, then hear your tune come home.",
	"classical-common-tone-diminished": "Keep one note still while the notes around it change.",
	"classical-common-tone-modulation": "Use a shared note to carry your song to a new place.",
	"classical-deceptive": "Make an ending that takes a surprise turn.",
	"classical-descending-fifths": "Follow a chain of notes that keeps moving down.",
	"classical-descending-thirds": "Hear your tune step down in gentle jumps.",
	"classical-dominant-chain": "Follow groups of notes that keep pulling each other along.",
	"classical-double-dominant": "Hear two musical stepping stones lead you home.",
	"classical-enharmonic-diminished": "Turn a mysterious group of notes towards a new home.",
	"classical-french-sixth": "Try a tense sound and hear where it wants to go.",
	"classical-full-fifths": "Travel around a circle of sounds, then come home.",
	"classical-german-sixth": "Make a big, tense sound turn into a gentle ending.",
	"classical-half-diminished": "Try an unsettled sound that wants an answer.",
	"classical-half": "Pause your song with a sound that asks for more.",
	"classical-italian-sixth": "Pull two notes apart, then bring the music home.",
	"classical-lament": "Make a sad tune with slowly falling low notes.",
	"classical-leading-tone": "Hear a tense group of notes find a resting place.",
	"classical-minor-plagal": "Give your ending a soft, wistful turn.",
	"classical-modal-mixture": "Borrow a few notes to give your tune a darker colour.",
	"classical-neapolitan-leading": "Take your tune on a surprising path back home.",
	"classical-neapolitan": "Add a surprising sound just before your tune comes home.",
	"classical-phrygian-half": "Hear low notes fall towards a waiting, unfinished sound.",
	"classical-picardy": "Give a moody tune a bright, sunny ending.",
	"classical-pivot": "Use one group of notes to move your tune to a new home.",
	"classical-plagal": "Make a soft ending that feels calm and settled.",
	"classical-predominant": "Try three groups of notes that make a complete ending.",
	"classical-tension-arch": "Make your song grow tense, then relax again.",
	"gentle-strummed-chords": "Press a key to hear a gentle sweep of strings.",
	"melodic-anticipation": "Let one note arrive early and wait for its friends.",
	"melodic-appoggiatura": "Lean on a surprising note, then let it settle.",
	"melodic-chromatic": "Join two notes with tiny musical steps.",
	"melodic-diatonic": "Fill the gaps in your tune with little steps.",
	"melodic-double-neighbour": "Let a note visit its neighbours before coming back.",
	"melodic-oblique": "Keep one note still while another moves around it.",
	"melodic-retardation": "Hold one note a little longer, then let it rise.",
	"melodic-suspension": "Hold one note a little longer, then let it fall.",
	"minor-chord-diary": "Make a moody tune with groups of notes.",
	"offbeat-chord-stabs": "Play short bursts of notes between the beats.",
	"open-fifth-bloom": "Hear a wide, open sound grow from one key.",
	"parallel-fifths": "Play a tune with a second tune moving beside it.",
	"roman-beat-stepper": "Let the beat move through groups of notes for you.",
	"roman-gesture-stepper": "Tap to move your song through a set of sounds.",
	"roman-pedal-stepper": "Use a pedal or tap a key to change groups of notes.",
	"seventh-heaven": "Press one key to hear a rich, colourful mix of notes.",
	"slow-chord-bloom": "Hold a key and let a warm group of notes slowly grow.",
	"smooth-chord-voices": "Hear groups of notes glide gently into each other.",
	"acid-house": "Make a squelchy dance tune over a steady beat.",
	afrobeat: "Play a bright tune over a busy, dancing beat.",
	"ambient-drift": "Let soft notes float and drift like clouds.",
	ambient: "Make soft, floating music with long echoes.",
	"bossa-nova": "Play a gentle tune over a swaying beat.",
	breakbeat: "Make a tune with a bouncy, broken-up drum beat.",
	cumbia: "Make a bright tune with a swaying dance beat.",
	"disco-keys": "Tap out a sparkling tune with a disco beat.",
	disco: "Play bright notes and dance along to the beat.",
	"drum-and-bass": "Make deep notes race along with fast drums.",
	"dub-stabs": "Play short notes and listen to their long echoes.",
	dub: "Play a slow, deep tune with lots of echoes.",
	dubstep: "Make big low sounds over a slow, heavy beat.",
	"live-set": "Mix three sounds and drums to make your own dance show.",
	electro: "Make a robot dance tune with a bouncing beat.",
	footwork: "Try a quick tune over fast, skipping drums.",
	funk: "Make short, bouncy notes dance with the drums.",
	jazz: "Play warm piano sounds over a swinging beat.",
	"percussion-ensemble": "Play different drum sounds with your friends.",
	salsa: "Play a bright piano tune with lively dancing drums.",
	samba: "Make a sunny tune over a busy carnival beat.",
	soul: "Play a warm, gentle tune with a steady beat.",
	"synth-punk": "Make a noisy, buzzy tune with driving drums.",
	"techno-pulse": "Tap a key and build a pulsing dance tune.",
	techno: "Make a pulsing dance tune with a strong drum beat.",
	trap: "Play deep notes with quick, rattling drums.",
	"uk-garage": "Make a tune over a skipping, shuffling dance beat.",
	strum: "Strum five notes on screen or use your Arcana controller.",
	dots: "Tap a coloured dot or press your switch to play string sounds.",
	regular: "Tap the little pads to play notes, drums and sounds.",
	xl: "Explore a big grid of pads full of notes, drums and sounds.",
	"pocket-ensemble": "Play a wireless keyboard or tap the screen to make a little band.",
	"kinetic-choir": "Move in front of a camera or tap keys to make soft singing sounds.",
	"neon-arcade": "Play your gamepad or tap keys to make a bright arcade tune.",
	"midnight-atlas": "Tap keys and explore a world of soft, glowing sounds.",
	aurora: "Wave over a Leap Motion sensor or tap keys to make glowing sounds.",
	prism: "Move your mouse or tap keys to make a shimmering tune.",
	"percussive-fireflies": "Clap into a microphone or tap keys to make bright little beats.",
	"voice-garden": "Sing into a microphone or tap keys to grow a gentle tune.",
	"signal-observatory": "Send notes from another app or tap keys to explore spacey sounds.",
	"polyrhythm-lab": "Tap colourful pads to mix different bouncy beats.",
	"modal-lanterns": "Try sets of notes and hear how their colours change.",
	"clockwork-orchard": "Plant notes in a row and hear your pattern play again and again.",
	guitar: "Sweep your finger across the strings to play a guitar.",
	harp: "Brush the strings to make a gentle harp song.",
	"glass-constellation": "Slide your finger around to make notes sparkle.",
	"a-minor-nocturne": "Tap keys to make a gentle tune for a quiet night.",
	"c-major-sketchbook": "Tap any key and start your own bright little tune.",
	"d-dorian-session": "Try a new set of notes and make a tune of your own.",
	"minimal-motion": "Make a tune with short, clear notes.",
	"pentatonic-shadow": "Explore five notes that sound good together.",
	"remote-playground": "Send musical messages between apps and play with the sounds.",
	"step-song": "Tap to play a song, or send messages from another app.",
	"bass-register": "Turn the notes you play into a deep, low tune.",
	"breathing-mod-wheel": "Move a sound wheel and hear your tune breathe.",
	"drum-map-octave": "Tap notes to hear drums and a second sound together.",
	"expressive-shadow": "Hear a second voice follow the shape of your tune.",
	"fifth-above": "Move your tune higher without changing its shape.",
	"four-channel-voices": "Send your notes to four different voices.",
	"keyboard-channel-split": "Split your keyboard notes between different sounds.",
	"low-minor-pulse": "Make a low, moody tune that keeps on bouncing.",
	"mod-wheel-to-expression": "Use a sound wheel to make your notes louder and softer.",
	"mono-high-priority": "Play several keys and let the highest note sing.",
	"orbiting-pitch-classes": "Hear your notes travel between low and high sounds.",
	"upper-octave-sparkle": "Turn your tune into tiny, bright, high notes.",
	"woven-register": "Weave a tune between low notes and high notes.",
	"chord-repeater": "Hold a key to hear groups of notes bounce along.",
	"double-tap": "Tap once and hear your note answer twice.",
	"falling-note-bounces": "Hear each note bounce lower and lower.",
	"held-euclidean-pulses": "Hold a key and hear a pattern of little musical pulses.",
	"late-answer": "Play a note and wait for its little answer.",
	"ratchet-fill": "Tap a key to send out a quick flutter of notes.",
	"soft-echo-trail": "Play a tune and hear a trail of soft echoes.",
	"sparse-drum-variation": "Tap keys to make a drum beat with little surprises.",
	"stepped-mod-wheel": "Move a sound wheel and hear your notes change in steps.",
	"three-five-weave": "Mix two different beats and hear them weave together.",
	"ensemble-never-gonna-keyboard": "Share a pop song with friends, one part for each person.",
	"ensemble-ode-gamepads": "Play a joyful song together using pads or gamepads.",
	"ensemble-ode-keyboard": "Give each friend a key and play a joyful song together.",
	"frere-jacques": "Tap one key at a time to play Frère Jacques.",
	"never-gonna-give-you-up": "Tap one key at a time to play a cheerful pop song.",
	"never-gonna-jam-everything":
		"Play along to a pop song on screen, keys, a gamepad or a music keyboard.",
	"ode-to-joy": "Tap one key at a time to play Ode to Joy.",
	"only-way-is-up": "Tap one key at a time to play a bright pop tune.",
	"twinkle-twinkle-little-star": "Tap one key at a time to play Twinkle, Twinkle, Little Star.",
	"chamber-cadence": "Play a little piano tune and watch its notes appear.",
	"emotion-composer": "Pick a feeling and let the computer make a tune.",
	"euclidean-lantern": "Hold a key to make little lights of sound dance in a pattern.",
	"prism-orbit": "Play bright notes that seem to float around you.",
	"probability-drum-room": "Tap out a drum beat and let little surprises join in.",
	"tape-bloom": "Hold a key and let warm, fuzzy sounds slowly grow.",
	"velvet-circuits": "Explore soft, wobbly sounds with a tap of your finger."
}

const featured = new Set([
	"activities/first-notes.json",
	"activities/one-finger.json",
	"activities/describe-readout.json",
	"songs/twinkle-twinkle-little-star.json",
	"songs/ensemble-ode-gamepads.json",
	"inputs/gamepad/neon-arcade.json",
	"inputs/microphone/voice-garden.json",
	"inputs/camera/kinetic-choir.json",
	"inputs/ble-midi/pocket-ensemble.json",
	"inputs/strum-strings/harp.json",
	"hardware/cosmo/dots.json",
	"hardware/stream-deck/regular.json"
])

const simple = new Set([
	"first-notes",
	"one-finger",
	"practice",
	"classic-chord",
	"c-major-sketchbook",
	"pentatonic-shadow",
	"describe-readout",
	"describe-silently",
	"show-notation",
	"notation-touch",
	"vibrate-notes",
	"dots",
	"regular",
	"xl",
	"strum",
	"pocket-ensemble",
	"kinetic-choir",
	"neon-arcade",
	"midnight-atlas",
	"aurora",
	"prism",
	"percussive-fireflies",
	"voice-garden",
	"glass-constellation",
	"guitar",
	"harp",
	"double-hit",
	"double-tap",
	"soft-echo-trail",
	"slow-chord-bloom",
	"tape-bloom",
	"velvet-circuits",
	"ambient-drift",
	"group-chords",
	"call-response"
])

// Simple presets a young child cannot use unaided (reading notation, extra hardware).
const notYoung = new Set([
	"describe-silently",
	"show-notation",
	"notation-touch",
	"regular",
	"xl",
	"strum",
	"pocket-ensemble",
	"aurora"
])

// Nursery songs that older teens and adults will find too babyish.
const youngOnly = new Set(["twinkle-twinkle-little-star", "frere-jacques"])

// Personal tools and sensing devices one person uses at a time; two people cannot easily share them.
const soloNames =
	/^(remix|convert$|daw-handoff$|score-to-midi$|tracker-to-midi$|midi-to-score$|signal-observatory$|remote-playground$|describe-|vibrate-notes$|notation-touch$)/
const soloDevices = new Set([
	"microphone",
	"camera",
	"phone-motion",
	"switch",
	"stream-deck",
	"vibration"
])

const deviceTypes = {
	keyboard: "computer-keyboard",
	webmidi: "midi",
	midi: "midi",
	"native-midi": "midi",
	"midi2-native": "midi",
	"arcana-strum": "midi",
	"ble-midi": "bluetooth-midi",
	"gamepad-music": "gamepad",
	gamepad: "gamepad",
	"microphone-trigger": "microphone",
	"microphone-pitch": "microphone",
	"microphone-formant": "microphone",
	"dvs-control-vinyl": "microphone",
	microphone: "microphone",
	essentia: "microphone",
	formant: "microphone",
	dvs: "microphone",
	"camera-gestures": "camera",
	"stream-deck": "stream-deck",
	"device-motion": "phone-motion",
	"cosmo-dots": "switch"
}

function files(directory) {
	return readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
		entry.isDirectory()
			? files(join(directory, entry.name))
			: entry.name.endsWith(".json")
				? [join(directory, entry.name)]
				: []
	)
}

function annotate(page, path) {
	const name = path
		.split("/")
		.at(-1)
		.replace(/\.json$/, "")
	const devices = new Set()
	let screen = false
	for (const { direction, definition } of page.workspace.devices) {
		if (direction === "output") {
			if (definition.type === "vibrator") {devices.add("vibration")}
			continue
		}
		if (definition.factory === "keyboard-input") {screen = true}
		const type = definition.type
		if (deviceTypes[type]) {devices.add(deviceTypes[type])}
		if (
			[
				"pads",
				"step-sequencer",
				"scale-explorer",
				"xy-pitch-controller",
				"strum-strings",
				"music-mouse",
				"composer",
				"stream-deck",
				"cosmo-dots",
				"arcana-strum"
			].includes(type)
		)
			{screen = true}
		if (type === "cosmo-dots" || type === "stream-deck") {devices.add("computer-keyboard")}
		if (type === "channel-trigger") {
			screen = true // Every channel trigger also has a playable surface pad.
			if (definition.options?.key) {devices.add("computer-keyboard")}
			if (definition.options?.gamepadIndex >= 0) {devices.add("gamepad")}
		}
	}
	// An Ensemble creates these inputs dynamically when its song is loaded.
	if (name.startsWith("ensemble-any-song")) {
		screen = true
		devices.add(name.endsWith("gamepads") ? "gamepad" : "computer-keyboard")
	}
	// Hardware that has an on-screen fallback stays optional; without one the device is required.
	const requires = []
	const worksWith = []
	for (const device of devices) {
		if (
			(!screen && device !== "vibration") ||
			(device === "vibration" && name === "vibrate-notes")
		)
			{requires.push(device)}
		else {worksWith.push(device)}
	}
	if (!screen && !requires.length)
		{throw new Error(`${path} has no on-screen way to play and no required device`)}
	const group = /^(ensemble-|classroom$|call-response$|group-|jam$|percussion-ensemble$)/.test(
		name
	)
	const difficulty =
		name.startsWith("classical-") ||
		name.startsWith("melodic-") ||
		name.startsWith("roman-") ||
		path.startsWith("protocol/") ||
		[
			"four-channel-voices",
			"keyboard-channel-split",
			"mod-wheel-to-expression",
			"breathing-mod-wheel",
			"stepped-mod-wheel",
			"blank",
			"convert",
			"daw-handoff",
			"score-to-midi",
			"tracker-to-midi",
			"signal-observatory",
			"live-set"
		].includes(name)
			? 3
			: simple.has(name) || path.startsWith("songs/")
				? 1
				: 2
	const access = new Set()
	const shareable =
		!soloNames.test(name) &&
		!path.startsWith("protocol/") &&
		![...devices].some((device) => soloDevices.has(device))
	const ages = youngOnly.has(name)
		? toddlerAges
		: difficulty === 3
			? olderAges
			: difficulty === 1 && !notYoung.has(name)
				? undefined // Suits every age, so it is not narrowed.
				: schoolAges
	const outputs = page.workspace.devices
		.filter((d) => d.direction === "output")
		.map((d) => d.definition.type)
	if (
		outputs.includes("notation") ||
		outputs.includes("describe") ||
		outputs.includes("vibrator")
	) {
		access.add("deaf")
		access.add("hard-of-hearing")
	}
	if (outputs.includes("speech-synthesis") || outputs.includes("describe")) {
		access.add("low-vision")
		access.add("blind")
	}
	if (
		name === "dots" ||
		name === "one-finger" ||
		(path.startsWith("songs/") &&
			!name.startsWith("ensemble-") &&
			name !== "never-gonna-jam-everything")
	) {
		access.add("one-switch")
		access.add("limited-reach")
	}
	if (
		difficulty === 1 &&
		[
			"first-notes",
			"one-finger",
			"dots",
			"c-major-sketchbook",
			"pentatonic-shadow",
			"twinkle-twinkle-little-star",
			"frere-jacques"
		].includes(name)
	)
		{access.add("cognitive")}
	const blurb =
		path === "inputs/strum-strings/bass.json"
			? "Sweep your finger across the strings to play deep bass notes."
			: blurbs[name]
	if (!blurb || blurb.length > 80) {throw new Error(`Missing or long blurb: ${path}`)}
	const channelCount = page.workspace.devices.filter(
		(d) => d.definition.type === "channel-trigger"
	).length
	return {
		requires,
		worksWith,
		players: {
			min: group ? 2 : 1,
			max: group
				? Math.max(
						2,
						channelCount || (name === "classroom" || name === "call-response" ? 30 : 8)
					)
				: shareable
					? 2 // Two people can share one screen or keyboard.
					: 1
		},
		...(ages ? { ages } : {}),
		access: [...access],
		difficulty,
		blurb,
		...(featured.has(path) ? { featured: true } : {})
	}
}

function insertAudience(text, audience) {
	// Replace only this member when rerunning; leave every existing byte intact.
	const catalogue = /^(\s*)"catalogue": \{/m.exec(text)
	if (!catalogue) {throw new Error("Published preset has no catalogue")}
	const newline = text.includes("\r\n") ? "\r\n" : "\n"
	const indent = catalogue[1].replace(/[\r\n]/g, "")
	const unit = indent.includes("\t") ? "\t" : " ".repeat(indent.length || 2)
	const memberIndent = indent + unit
	const serialized = JSON.stringify(audience, null, unit)
		.split("\n")
		.map((line, index) => (index ? memberIndent + line : line))
		.join(newline)
	const member = `${memberIndent}"audience": ${serialized}`
	const start = catalogue.index + catalogue[0].length
	const existing = new RegExp(`${newline}${memberIndent}"audience": \\{`).exec(text.slice(start))
	if (existing) {
		const from = start + existing.index
		let depth = 0
		let quoted = false
		let escaped = false
		const brace = text.indexOf("{", from)
		for (let index = brace; index < text.length; index++) {
			const char = text[index]
			if (escaped) {
				escaped = false
				continue
			}
			if (char === "\\" && quoted) {
				escaped = true
				continue
			}
			if (char === '"') {quoted = !quoted}
			if (!quoted && char === "{") {depth++}
			if (!quoted && char === "}" && --depth === 0)
				{return text.slice(0, from) + newline + member + text.slice(index + 1)}
		}
		throw new Error("Unclosed audience")
	}
	return text.slice(0, start) + newline + member + "," + text.slice(start)
}

const counts = {
	presets: 0,
	requires: {},
	worksWith: {},
	ages: {},
	players: {},
	difficulty: {},
	featured: []
}
for (const file of files(root)) {
	const path = relative(root, file).replaceAll("\\", "/")
	const text = readFileSync(file, "utf8")
	const page = JSON.parse(text)
	if (page.format !== "harmoneasy-preset") {continue}
	const audience = annotate(page, path)
	writeFileSync(file, insertAudience(text, audience))
	counts.presets++
	for (const key of ["requires", "worksWith"])
		{for (const value of audience[key]) {counts[key][value] = (counts[key][value] ?? 0) + 1}}
	for (const age of audience.ages ?? ["(all four)"])
		{counts.ages[age] = (counts.ages[age] ?? 0) + 1}
	const players = `${audience.players.min}-${audience.players.max}`
	counts.players[players] = (counts.players[players] ?? 0) + 1
	counts.difficulty[audience.difficulty] = (counts.difficulty[audience.difficulty] ?? 0) + 1
	if (audience.featured) {counts.featured.push(path)}
}
console.log(JSON.stringify(counts, null, 2))