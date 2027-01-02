import { deviceDefinition } from "audiobus/io/device-definition"
import { getInputDefinition } from "audiobus/io/input-definitions"
import { getOutputDefinition } from "audiobus/io/output-definitions"
import { getTransformerDefinition } from "audiobus/io/transformer-definitions"
import type { DeviceAttribution } from "audiobus/io/device-classification"
import { deviceDescription, deviceIcon, elementDescription, elementIcon } from "./element-icons"
import { NODE_DIAGRAMS, type DiagramId } from "./node-info-diagrams"

export type NodeInfoKind = "input" | "transformer" | "output" | "effect" | "instrument"

export interface NodeInfoEntry {
	id: string
	name: string
	kind: NodeInfoKind
	kindLabel: string
	category?: string
	icon?: string
	summary: string
	details: string
	signalFlow: string
	diagram?: string
	tip?: string
	attribution?: DeviceAttribution
}

interface GuideDetails {
	details: string
	signalFlow?: string
	diagram: DiagramId
	tip?: string
}

const TRANSFORMER_GUIDES: Record<string, GuideDetails> = {
	harmoniser: {
		details:
			"Snaps every incoming pitch to the nearest degree of your chosen key and scale, or filters out non-scale notes so any gesture stays in tune.",
		diagram: "scale-snap",
		tip: "Place early in a chain before Chordifier or Arpeggiator so downstream harmony stays locked to the key."
	},
	"scale-explorer": {
		details:
			"Maps incoming notes onto any twelve-tone pitch-class set, mode, transposition, or inversion—ideal for exploring modal and post-tonal colours.",
		diagram: "scale-snap",
		tip: "Switch modes live to shift the mood of a repeating sequence without changing your input notes."
	},
	arpeggiator: {
		details:
			"Breaks held chords into rhythmic single-note patterns (up, down, bounce, random) synced to the shared transport clock.",
		diagram: "arpeggio",
		tip: "Pair with Latch / Hold to keep patterns flowing hands-free while you tweak synth controls."
	},
	chordifier: {
		details:
			"Turns each single note you play into a full triad, seventh, or extended chord following the active harmony or chosen voicing.",
		diagram: "chord-stack",
		tip: "Follow with Strummer or Voice Leader to make generated chords sound more natural and smooth."
	},
	"chord-bloom": {
		details:
			"Gradually adds harmonic intervals to notes as you hold them, swelling a single pitch into a lush sustained chord.",
		diagram: "chord-stack",
		tip: "Works best with pad or string instruments that have a slow attack."
	},
	"interval-stack": {
		details:
			"Layers up to eight custom semitone offsets above or below every incoming note for parallel fifths, octaves, or cluster voicings.",
		diagram: "chord-stack"
	},
	quantise: {
		details:
			"Aligns incoming note timing to the nearest rhythmic subdivision on the shared clock for tight, locked-in phrasing.",
		diagram: "quantise-grid",
		tip: "Use a looser strength or follow with Groove to keep a human feel."
	},
	groove: {
		details:
			"Shifts note timing using swing, triplet shuffle, or curved groove templates so straight playing gains rhythmic pocket.",
		diagram: "quantise-grid"
	},
	Swinger: {
		details:
			"Delays off-beat subdivisions to turn straight eighth or sixteenth notes into a swung feel.",
		diagram: "quantise-grid"
	},
	slop: {
		details:
			"Adds subtle random micro-timing offsets to each key press so mechanical sequences feel live and unquantised.",
		diagram: "quantise-grid"
	},
	"note-delay": {
		details:
			"Holds incoming notes back by a chosen musical or millisecond offset to create canons, call-and-response layers, or offset grooves.",
		diagram: "echo-notes"
	},
	"note-repeater": {
		details:
			"Re-triggers each played note a set number of times at a rhythmic interval, turning single hits into ratchets or pulsing ostinatos.",
		diagram: "echo-notes"
	},
	"note-reverb": {
		details:
			"Generates MIDI-level echoes that repeat at set intervals with progressively softer velocities—like a reverb made of notes.",
		diagram: "echo-notes",
		tip: "Try feeding Note Reverb into a marimba, harp, or plucked synth for cascading note trails."
	},
	"note-bouncer": {
		details:
			"Creates accelerating, bouncing note repeats that gradually get faster and quieter until they settle, like a dropped ball.",
		diagram: "echo-notes"
	},
	transposer: {
		details:
			"Shifts every incoming note up or down by semitones or octaves without changing the rhythm or velocity.",
		diagram: "pitch-shift"
	},
	microtonality: {
		details:
			"Subdivides standard semitones into microtonal intervals using pitch bend or MPE so you can play non-12-TET tunings.",
		diagram: "pitch-shift"
	},
	"pitch-mirror": {
		details:
			"Flips melodic intervals upside down around a chosen pivot note: upward leaps become downward leaps of the same size.",
		diagram: "pitch-mirror"
	},
	"register-orbit": {
		details:
			"Folds incoming pitch classes into a moving octave window that orbits up and down, keeping melodies within a shifting register.",
		diagram: "pitch-mirror"
	},
	strummer: {
		details:
			"Spreads simultaneous chord notes slightly apart in time as guitar-style downstrokes, upstrokes, or alternating strums.",
		diagram: "strum-sweep",
		tip: "Place right after Chordifier to turn one-finger chords into realistic strums."
	},
	harp: {
		details:
			"Sweeps held chords across multiple octaves in a fast glissando, like running your hand across harp strings.",
		diagram: "strum-sweep"
	},
	"velocity-shaper": {
		details:
			"Remaps how hard or soft notes hit using curves, min/max limits, fixed velocity, or gentle random variation.",
		diagram: "velocity-curve"
	},
	"contour-dynamics": {
		details:
			"Automatically shapes note velocity based on melodic direction—accenting upward leaps, softening repeats, or highlighting peaks.",
		diagram: "velocity-curve"
	},
	"euclidean-gate": {
		details:
			"Pulses held notes using evenly distributed Euclidean rhythms with adjustable step count, pulses, rotation, and accents.",
		diagram: "rhythm-pattern"
	},
	"rhythm-weave": {
		details:
			"Interlocks two independent gesture-counting cycles to selectively pass and accent notes as you play.",
		diagram: "rhythm-pattern"
	},
	"chord-pattern": {
		details:
			"Replays whatever chord you hold using selectable rhythmic patterns synced to the transport.",
		diagram: "rhythm-pattern"
	},
	"topographic-drums": {
		details:
			"Morphs kick, snare, and hi-hat drum patterns smoothly across an X/Y rhythmic map whenever a note is held.",
		diagram: "rhythm-pattern",
		tip: "Route into Drum Kit and automate X/Y with a control surface for live break variations."
	},
	"bernoulli-gate": {
		details:
			"Flips a weighted coin on every incoming note or chord to route it to either channel A or channel B.",
		diagram: "split-route",
		tip: "Combine with per-output channel filters to alternate notes between two different synths."
	},
	"note-router": {
		details:
			"Splits incoming notes across two MIDI channels based on a keyboard split point or velocity threshold.",
		diagram: "split-route"
	},
	"channel-allocator": {
		details:
			"Distributes simultaneous polyphonic notes across a pool of MIDI channels, placing one voice per channel.",
		diagram: "split-route"
	},
	channeler: {
		details:
			"Reassigns incoming notes to a specific MIDI channel so downstream instruments or hardware only hear their target part.",
		diagram: "split-route"
	},
	latch: {
		details:
			"Keeps notes sustaining after you lift your fingers, either toggling individual notes or replacing the held chord on the next press.",
		diagram: "gate-duration"
	},
	legato: {
		details:
			"Extends each melody note smoothly until the next note arrives, with controllable overlap and maximum hold time.",
		diagram: "gate-duration"
	},
	"note-shortener": {
		details:
			"Cuts note durations short after a fixed time for crisp staccato articulation regardless of how long you hold a key.",
		diagram: "gate-duration"
	},
	"release-trigger": {
		details:
			"Fires a short note when a key is released instead of (or in addition to) when it is pressed—useful for mechanical key-off sounds or double-time rhythms.",
		diagram: "gate-duration"
	},
	"kill-old": {
		details:
			"Automatically ends stale or stuck notes that have been held longer than a maximum duration.",
		diagram: "gate-duration"
	},
	vibrator: {
		details:
			"Modulates note pitch gently up and down while notes are held for expressive string or vocal vibrato.",
		diagram: "modulation-wave"
	},
	"cc-animator": {
		details:
			"Generates tempo-synced LFO waveforms on any MIDI CC number while notes are held to animate filters, pan, or synth timbre.",
		diagram: "modulation-wave"
	},
	"cc-stepper": {
		details:
			"Quantises smooth MIDI controller sweeps into discrete steps and optionally locks updates to a rhythmic grid.",
		diagram: "modulation-wave"
	},
	"cc-mapper": {
		details:
			"Reassigns, scales, inverts, duplicates, or filters MIDI Control Change messages between inputs and instruments.",
		diagram: "modulation-wave"
	},
	filter: {
		details:
			"Passes only notes that match your pitch range, velocity window, or channel criteria and blocks everything else.",
		diagram: "filter-gate"
	},
	"polyphony-limiter": {
		details:
			"Caps the maximum number of simultaneous notes and chooses which voice to steal (oldest, lowest, highest, quietest) when full.",
		diagram: "filter-gate"
	},
	"probability-gate": {
		details:
			"Randomly thins out incoming notes based on a repeatable seeded probability while always delivering clean note-offs.",
		diagram: "filter-gate"
	},
	"voice-leader": {
		details:
			"Re-voices incoming chords by choosing octaves and inversions that minimise pitch jumps between consecutive chords.",
		diagram: "voice-lead"
	},
	"progression-stepper": {
		details:
			"Steps through Roman-numeral or named chord progressions on each beat, key press, or pedal tap.",
		diagram: "voice-lead"
	},
	"harmonic-bridge": {
		details:
			"Connects the chords you play with classical harmonic preparations, sequences, and smooth modulations.",
		diagram: "voice-lead"
	},
	"cadence-weaver": {
		details:
			"Approaches destination chords using authentic, plagal, deceptive, half, or Phrygian cadential formulas.",
		diagram: "voice-lead"
	},
	"key-traveller": {
		details:
			"Moves smoothly between distant tonal centres using pivot chords, common tones, and diminished-seventh reinterpretations.",
		diagram: "voice-lead"
	},
	"tension-arc": {
		details:
			"Guides phrases through building harmonic tension (mild, predominant, chromatic) and satisfying resolution.",
		diagram: "voice-lead"
	},
	"melodic-mediator": {
		details:
			"Bridges gaps between notes and chord voices with passing tones, neighbour tones, suspensions, and anticipations.",
		diagram: "voice-lead"
	},
	"chord-track": {
		details:
			"Maps your playing onto the workspace's shared chord progression as melody notes, bass roots, or full chords.",
		diagram: "voice-lead"
	},
	"improv-partner": {
		details:
			"Listens to your motifs and automatically plays a musical response whenever you leave a gap in your phrasing.",
		diagram: "ai-answer",
		tip: "Play a short 2–4 note phrase, then pause for a beat to hear it answer back."
	},
	magenta: {
		details:
			"Uses an on-device Magenta neural network to generate melodic lines conditioned on what you play and the active harmony.",
		diagram: "ai-answer"
	},
	"browser-ai": {
		details:
			"Turns plain-English descriptions of harmonies into a custom live note mapping using built-in browser AI.",
		diagram: "ai-answer"
	},
	"random-sampler": {
		details:
			"Marbles-inspired generator that produces random gates and in-scale pitches around held notes, with a Déjà vu control to lock into repeating loops.",
		diagram: "rhythm-pattern"
	},
	"melody-shadow": {
		details:
			"Remembers pitches you played earlier and replays them in time with the rhythm and releases of your current playing.",
		diagram: "ai-answer"
	},
	"phrase-recombiner": {
		details:
			"Records a short phrase and lets you rotate, mirror, or shuffle its pitches, rhythms, and velocities live.",
		diagram: "ai-answer"
	},
	ornamenter: {
		details:
			"Embellishes incoming notes with classical and folk ornaments including grace notes, flams, mordents, and trills.",
		diagram: "echo-notes"
	},
	randomiser: {
		details:
			"Introduces controlled random variations to pitch, velocity, or timing so repeated phrases stay lively.",
		diagram: "velocity-curve"
	},
	"midi-transformer": {
		details:
			"All-in-one MIDI utility to transpose notes, filter specific message types, and inspect a live rolling MIDI event log.",
		diagram: "midi-lanes"
	},
	"note-mapper": {
		details:
			"Remaps individual MIDI notes to other pitches (great for drum kits), layers multiple notes, or converts keys into CC messages.",
		diagram: "midi-lanes"
	},
	"mpe-encoder": {
		details:
			"Converts MIDI 2.0 per-note expression or polyphonic aftertouch into MPE by assigning each note its own member channel.",
		diagram: "midi-lanes"
	},
	"mpe-decoder": {
		details:
			"Combines MPE member channels back onto a single channel as MIDI 2.0 per-note expression or standard MIDI 1.0.",
		diagram: "midi-lanes"
	},
	"midi-protocol": {
		details:
			"Translates between MIDI 1.0 and MIDI 2.0 UMP packet formats for compatible native hardware and software outputs.",
		diagram: "midi-lanes"
	},
	ensemble: {
		details:
			"Coordinates a multi-part MIDI song with shared timing so each player or input triggers their assigned instrument part.",
		diagram: "midi-lanes"
	},
	"midi-file-player": {
		details:
			"Streams notes from a loaded MIDI file through the transformer chain in sync with the workspace transport.",
		diagram: "in-sequencer"
	}
}

const EFFECT_GUIDES: Record<string, GuideDetails> = {
	delay: {
		details:
			"Repeats incoming audio at a set delay time; each repeat feeds back through a tone filter so echoes gradually soften and darken.",
		signalFlow: "Audio → Audio",
		diagram: "fx-delay",
		tip: "Raise Feedback for longer trails, and lower Tone for warm, dub-like echoes."
	},
	"ping-pong-delay": {
		details:
			"Bounces delayed echoes alternately between the left and right stereo channels for wide, rhythmic depth.",
		signalFlow: "Audio → Stereo Audio",
		diagram: "fx-ping-pong"
	},
	"dub-delay": {
		details:
			"Models a dark analog tape echo whose pitch smoothly bends and swoops whenever you adjust the delay time.",
		signalFlow: "Audio → Audio",
		diagram: "fx-delay",
		tip: "Sweep Time while Feedback is high for classic dub pitch-bend trails."
	},
	reverb: {
		details:
			"Places your sound inside a virtual acoustic room with adjustable pre-delay, decay length, and high-frequency damping.",
		signalFlow: "Audio → Audio",
		diagram: "fx-reverb"
	},
	"snare-reverb": {
		details:
			"Adds a tight, bright studio room reflection with a low-cut filter so drums gain punch and space without muddying the bass.",
		signalFlow: "Audio → Audio",
		diagram: "fx-reverb"
	},
	"impulse-response": {
		details:
			"Convolves incoming audio with real acoustic impulse responses—cathedrals, springs, rooms, or guitar speaker cabinets.",
		signalFlow: "Audio → Audio",
		diagram: "fx-reverb"
	},
	filter: {
		details:
			"Shapes tone by boosting or attenuating frequencies around a cutoff point using low-pass, high-pass, band-pass, notch, or shelf curves.",
		signalFlow: "Audio → Audio",
		diagram: "fx-filter",
		tip: "Turn up Resonance (Q) and sweep Frequency for classic synthesizer filter sweeps."
	},
	"auto-filter": {
		details:
			"Sweeps a resonant filter continuously with a built-in LFO for rhythmic wah, wobble, and pulsing synth textures.",
		signalFlow: "Audio → Audio",
		diagram: "fx-filter"
	},
	eq: {
		details:
			"Three-band equaliser with a low shelf, sweepable parametric mid band, and high shelf for balancing tone in a mix.",
		signalFlow: "Audio → Audio",
		diagram: "fx-eq"
	},
	compressor: {
		details:
			"Reduces loud peaks above the threshold by the chosen ratio, evening out dynamics and adding punch with makeup gain.",
		signalFlow: "Audio → Audio",
		diagram: "fx-dynamics"
	},
	limiter: {
		details:
			"Catches sudden volume spikes above the threshold and holds the output firmly beneath a ceiling to prevent clipping.",
		signalFlow: "Audio → Audio",
		diagram: "fx-dynamics",
		tip: "Place at the end of an audio chain to keep levels safe and consistent."
	},
	"drum-bus": {
		details:
			"Combines aggressive compression into a brickwall limiter to glue kicks, snares, and percussion into a cohesive punchy kit.",
		signalFlow: "Audio → Audio",
		diagram: "fx-dynamics"
	},
	distortion: {
		details:
			"Adds harmonic grit using selectable soft overdrive, hard clipping, asymmetric fuzz, or wave folding, followed by a tone filter.",
		signalFlow: "Audio → Audio",
		diagram: "fx-distortion"
	},
	saturator: {
		details:
			"Applies warm, asymmetric tube-style saturation that enriches audio with musical even-order harmonics.",
		signalFlow: "Audio → Audio",
		diagram: "fx-distortion"
	},
	bitcrusher: {
		details:
			"Reduces audio bit depth into coarse digital steps for vintage sampler crunch and chiptune-style lo-fi grit.",
		signalFlow: "Audio → Audio",
		diagram: "fx-bitcrusher"
	},
	chorus: {
		details:
			"Blends subtly detuned, delayed stereo copies with the dry signal so mono synths and guitars sound wide and lush.",
		signalFlow: "Audio → Stereo Audio",
		diagram: "fx-modulation"
	},
	flanger: {
		details:
			"Mixes a very short LFO-swept delay with feedback to produce dramatic comb-filtered jet-plane whooshes.",
		signalFlow: "Audio → Audio",
		diagram: "fx-modulation"
	},
	phaser: {
		details:
			"Sweeps six all-pass filter stages with an LFO to carve moving notches through the spectrum for a swirling, psychedelic shimmer.",
		signalFlow: "Audio → Audio",
		diagram: "fx-modulation"
	},
	vibrato: {
		details:
			"Continuously varies a short delay line to bend the audio's pitch up and down like tape wobble or vibrato.",
		signalFlow: "Audio → Audio",
		diagram: "fx-modulation"
	},
	tremolo: {
		details: "Modulates audio volume up and down rhythmically using a selectable LFO waveform.",
		signalFlow: "Audio → Audio",
		diagram: "fx-amp-pan"
	},
	"auto-pan": {
		details:
			"Continuously sweeps the audio signal back and forth between the left and right speakers.",
		signalFlow: "Audio → Stereo Audio",
		diagram: "fx-amp-pan"
	},
	"ring-modulator": {
		details:
			"Multiplies incoming audio by an internal carrier oscillator, replacing original harmonics with metallic, bell-like sum and difference tones.",
		signalFlow: "Audio → Audio",
		diagram: "fx-ring-mod"
	},
	"stereo-width": {
		details:
			"Controls mid/side balance from pure mono (0) through normal stereo (1) up to extra-wide stereo expansion (2).",
		signalFlow: "Audio → Stereo Audio",
		diagram: "fx-amp-pan"
	},
	utility: {
		details:
			"Essential gain staging tool with clean dB level trim, stereo pan, and phase polarity inversion.",
		signalFlow: "Audio → Audio",
		diagram: "fx-amp-pan"
	},
	expression: {
		details:
			"Macro performance effect: moving one control simultaneously darkens a low-pass filter, adds compression, and swells echo and reverb.",
		signalFlow: "Audio → Audio",
		diagram: "fx-macro",
		tip: "Connect this to a Control Surface slider or camera/motion input for dramatic one-gesture swells."
	},
	"channel-strip": {
		details:
			"Combines gain, echo, stereo pan, compression, expression macro, and output trim into a single compact mixing strip.",
		signalFlow: "Audio → Stereo Audio",
		diagram: "fx-macro"
	}
}

const INPUT_GUIDES: Record<string, GuideDetails> = {
	"onscreen-keyboard": {
		details:
			"Play notes directly with mouse, touch, or pointer on a multi-octave virtual piano—no external hardware needed.",
		signalFlow: "Click / Touch → Notes",
		diagram: "in-keys"
	},
	keyboard: {
		details:
			"Turns your computer's QWERTY keys into a playable musical keyboard with octave shifting.",
		signalFlow: "QWERTY → Notes",
		diagram: "in-keys"
	},
	pads: {
		details:
			"Eight configurable trigger pads that can fire individual notes, full chords, drum hits, or audio samples.",
		signalFlow: "Pads → Notes / Chords",
		diagram: "in-keys"
	},
	"stream-deck": {
		details:
			"Connects an Elgato Stream Deck so physical keys trigger notes, chords, drums, and samples mirrored on screen.",
		signalFlow: "Stream Deck → Notes",
		diagram: "in-keys"
	},
	"step-sequencer": {
		details:
			"Program a repeating 16-step melody or drum pattern that plays automatically in time with the shared transport clock.",
		signalFlow: "Clock → Pattern Notes",
		diagram: "in-sequencer",
		tip: "Press Play on the transport bar to start the sequence, then toggle steps live."
	},
	composer: {
		details:
			"Autonomously generates and evolves musical themes based on mood, emotion, and energy controls synced to the transport.",
		signalFlow: "Clock → Composed Notes",
		diagram: "in-sequencer"
	},
	"scale-explorer": {
		details:
			"Audition and explore any twelve-tone pitch set, mode, and all 223 pitch-class sets directly into your chain.",
		signalFlow: "Set Selection → Notes",
		diagram: "scale-snap"
	},
	"camera-gestures": {
		details:
			"Uses your webcam and hand-tracking to play notes by pinching and moving your hand in space.",
		signalFlow: "Camera Hand → Notes + CC",
		diagram: "in-gesture"
	},
	"leap-motion": {
		details:
			"Turns 3D hand position (via Leap Motion, webcam, or pointer) into expressive theremin glides, scales, chords, and strums.",
		signalFlow: "3D Motion → Notes + CC",
		diagram: "in-gesture"
	},
	"music-mouse": {
		details:
			"Move your pointer across a 2D harmonic grid inspired by Laurie Spiegel's classic instrument—one axis plays melody while the other voices accompanying harmony.",
		signalFlow: "Pointer X/Y → Melody + Harmony",
		diagram: "in-gesture"
	},
	"device-motion": {
		details:
			"Uses a phone or tablet's accelerometer and gyroscope so tilting, turning, and tapping generate notes and expression.",
		signalFlow: "Tilt / Strike → Notes + CC",
		diagram: "in-gesture"
	},
	"microphone-melody": {
		details:
			"Tracks single-note singing, humming, or acoustic instruments from your microphone with low latency and converts them to MIDI notes.",
		signalFlow: "Mic Audio → Melody Notes",
		diagram: "in-mic"
	},
	"song-chords": {
		details:
			"Recognises the chords of an audio file with ChordMini's model, on your device, and plays them on the song's beats at the project tempo.",
		signalFlow: "Audio File → Chords",
		diagram: "in-midi"
	},
	"microphone-chords": {
		details:
			"Listens to acoustic instruments or backing tracks via microphone to detect chords and estimate the active key.",
		signalFlow: "Mic Audio → Chords / Key",
		diagram: "in-mic"
	},
	"microphone-timbre": {
		details:
			"Extracts brightness, loudness, and tonal colour from your microphone and maps them to live MIDI controllers.",
		signalFlow: "Mic Audio → MIDI CC",
		diagram: "in-mic"
	},
	"microphone-pitch": {
		details:
			"Runs Spotify's Basic Pitch neural network to detect polyphonic notes and chords from live microphone audio.",
		signalFlow: "Mic Audio → Poly Notes",
		diagram: "in-mic"
	},
	"microphone-trigger": {
		details:
			"Fires MIDI notes whenever microphone volume crosses an adjustable threshold—great for claps, taps, or acoustic percussion.",
		signalFlow: "Mic Peaks → Trigger Notes",
		diagram: "in-mic"
	},
	"prompt-ai": {
		details:
			"Describe a melody, bassline, chord progression, or drum groove in plain language and generate playable notes locally in your browser.",
		signalFlow: "Prompt → Generated Notes",
		diagram: "in-ai"
	},
	"prompt-ai-speech": {
		details:
			"Speak a musical idea aloud and let built-in AI turn it into playable MIDI phrases.",
		signalFlow: "Voice Prompt → Notes",
		diagram: "in-ai"
	}
}

const OUTPUT_GUIDES: Record<string, GuideDetails> = {
	describe: {
		details:
			"Analyses incoming notes in real time and names intervals, chords, extensions, and inversions in clear musical language (with screen-reader support).",
		signalFlow: "Notes → Text / Speech",
		diagram: "out-visual"
	},
	notation: {
		details:
			"Renders incoming notes onto a live musical staff so players and learners can see pitches as standard notation.",
		signalFlow: "Notes → Musical Staff",
		diagram: "out-visual"
	},
	"note-monitor": {
		details:
			"Displays a scrolling piano roll and readout of transformed pitches, MIDI channels, velocities, and durations.",
		signalFlow: "Notes → Piano Roll",
		diagram: "out-visual"
	},
	"fretboard-guide": {
		details:
			"Shows live guitar fretboards, chord tablature, and piano fingerings matched to the session key and played notes.",
		signalFlow: "Notes → Fingering Guide",
		diagram: "out-visual"
	},
	"spectrum-analyser": {
		details:
			"Displays a real-time FFT frequency spectrum and waveform oscilloscope of the audio passing through the chain.",
		signalFlow: "Audio → Spectrum",
		diagram: "out-visual"
	},
	"song-tree": {
		details:
			"Grows an interactive generative tree whose branches, leaves, and colour respond to notes, chords, velocity, and the beat.",
		signalFlow: "Notes → Generative Visual",
		diagram: "out-visual"
	},
	butterchurn: {
		details:
			"Renders psychedelic WebGL MilkDrop visualisations that pulse and morph in sync with your chain's audio.",
		signalFlow: "Audio → WebGL Visual",
		diagram: "out-visual"
	},
	ferrofluid: {
		details:
			"Simulates real Cowley-Rosensweig ferrofluid physics inside a backlit glass vessel, reacting to the 8-band FFT spectrum, notes, and multi-touch poking or magnetic pulling.",
		signalFlow: "Audio & Touch → Ferrofluid Physics",
		diagram: "out-visual"
	},
	recorder: {
		details:
			"Captures the workspace's master audio output so you can audition your latest take and export it as a WAV file.",
		signalFlow: "Master Audio → WAV",
		diagram: "out-record"
	},
	"event-recorder": {
		details:
			"Records this chain's musical note and controller events so you can loop them back or export a reusable event loop.",
		signalFlow: "Notes → Event Loop",
		diagram: "out-record"
	},
	metronome: {
		details:
			"Produces crisp audible click accents locked to the transport clock so you can stay in time while playing.",
		signalFlow: "Clock → Audio Clicks",
		diagram: "out-utility"
	},
	"audio-click": {
		details:
			"Plays custom percussive click samples on each bar and beat from the built-in asset library.",
		signalFlow: "Clock → Sample Clicks",
		diagram: "out-utility"
	},
	vibrator: {
		details:
			"Triggers tactile vibration pulses on supported phones, tablets, or controllers whenever notes land in range.",
		signalFlow: "Notes → Haptic Pulse",
		diagram: "out-utility"
	}
}

function transformerFallbackDiagram(subtype?: string, category?: string): DiagramId {
	const key = (subtype || category || "").toLowerCase()
	if (key.includes("harmony")) {
		return "voice-lead"
	}
	if (key.includes("pitch") || key.includes("tuning")) {
		return "scale-snap"
	}
	if (key.includes("timing")) {
		return "quantise-grid"
	}
	if (key.includes("pattern")) {
		return "rhythm-pattern"
	}
	if (key.includes("duration")) {
		return "gate-duration"
	}
	if (key.includes("routing") || key.includes("midi")) {
		return "split-route"
	}
	if (key.includes("modulation")) {
		return "modulation-wave"
	}
	if (key.includes("range")) {
		return "filter-gate"
	}
	return "ai-answer"
}

function inputFallbackGuide(type?: string, subtype?: string): GuideDetails {
	if (subtype === "ai") {
		return {
			details:
				"Generates musical phrases in your browser and sends them as live notes into this chain.",
			signalFlow: "AI Model → Notes",
			diagram: "in-ai"
		}
	}
	if (type === "audio" || subtype === "pitch" || subtype === "formant" || subtype === "trigger") {
		return {
			details:
				"Listens to live audio from your microphone and translates it into musical notes or control messages for the chain.",
			signalFlow: "Audio → Notes / CC",
			diagram: "in-mic"
		}
	}
	if (type === "sync" || subtype === "clock" || subtype === "vinyl") {
		return {
			details:
				"Synchronises timing, tempo, or harmonic context from an external clock or session source.",
			signalFlow: "External Sync → Chain",
			diagram: "in-clock"
		}
	}
	if (subtype === "sequencer") {
		return {
			details:
				"Generates timed note patterns synced to the shared transport clock and feeds them into your transformers and outputs.",
			signalFlow: "Clock → Notes",
			diagram: "in-sequencer"
		}
	}
	if (subtype === "gesture" || subtype === "pointer" || subtype === "gamepad") {
		return {
			details:
				"Translates physical controller, pointer, or motion gestures into expressive notes and continuous control values.",
			signalFlow: "Gesture → Notes + CC",
			diagram: "in-gesture"
		}
	}
	if (type === "midi") {
		return {
			details:
				"Receives live notes, chords, and controller messages from external MIDI hardware or software into this chain.",
			signalFlow: "External MIDI → Notes",
			diagram: "in-midi"
		}
	}
	return {
		details:
			"Sends played notes and control events into this chain's transformers and connected instruments.",
		signalFlow: "Input → Notes",
		diagram: "in-keys"
	}
}

function outputFallbackGuide(kind: NodeInfoKind, type?: string, subtype?: string): GuideDetails {
	if (kind === "effect" || subtype === "effect") {
		return {
			details:
				"Processes incoming audio from an instrument or upstream effect and sends the shaped sound onward to the speaker or next effect.",
			signalFlow: "Audio → Audio",
			diagram: "fx-filter"
		}
	}
	if (type === "visual" || subtype === "visualiser" || subtype === "notation") {
		return {
			details:
				"Displays incoming notes or audio as live visual feedback without altering the sound of the chain.",
			signalFlow: "Chain → Visual",
			diagram: "out-visual"
		}
	}
	if (type === "midi") {
		return {
			details:
				"Sends the chain's transformed MIDI notes and controller messages out to external hardware, DAWs, or network bridges.",
			signalFlow: "Notes → External MIDI",
			diagram: "out-midi"
		}
	}
	if (subtype === "utility" || subtype === "metronome" || type === "debug" || type === "haptic") {
		return {
			details:
				"Responds to chain events or clock pulses to provide timing cues, diagnostics, recording, or haptic feedback.",
			signalFlow: "Chain → Utility",
			diagram: "out-utility"
		}
	}
	return {
		details:
			"Synthesises or plays back audio in response to incoming notes. Connect its audio output to effects or the Speaker node.",
		signalFlow: "Notes → Audio",
		diagram: "out-synth"
	}
}

export function resolveTransformerInfo(
	id: string,
	name: string,
	fallbackDescription?: string
): NodeInfoEntry {
	const definition = getTransformerDefinition(id)
	const summary =
		fallbackDescription?.trim() ||
		elementDescription("transformer", id, name, fallbackDescription)
	const guide =
		TRANSFORMER_GUIDES[id] ??
		(id.includes("vae") || id.includes("rnn") || id.includes("continuation")
			? {
					details:
						"Captures a phrase you play and answers with an on-device AI musical variation or continuation aligned to the next bar boundary.",
					diagram: "ai-answer" as DiagramId,
					tip: "Play a short phrase while the transport is running, then listen on the next bar."
				}
			: {
					details: summary,
					diagram: transformerFallbackDiagram(definition?.subtype, definition?.category)
				})

	return {
		id,
		name,
		kind: "transformer",
		kindLabel: definition?.category ? `Transformer · ${definition.category}` : "Transformer",
		category: definition?.category,
		icon: elementIcon("transformer", id),
		summary,
		details: guide.details,
		signalFlow: guide.signalFlow ?? "Notes → Notes",
		diagram: NODE_DIAGRAMS[guide.diagram],
		tip: guide.tip,
		attribution: definition?.attribution
	}
}

export function resolveDeviceInfo(
	device: { name: string; description?: string; audioInput?: unknown },
	direction: "input" | "output"
): NodeInfoEntry {
	let type = ""
	let factory = ""
	try {
		const def = deviceDefinition(device)
		type = def.type ?? ""
		factory = def.factory ?? ""
	} catch {
		// Devices created outside a factory have no definition.
	}

	const inputDef = direction === "input" ? getInputDefinition(type) : undefined
	const outputDef = direction === "output" ? getOutputDefinition(type) : undefined
	const definition = inputDef ?? outputDef

	const isEffect =
		direction === "output" &&
		(Boolean(device.audioInput) ||
			type.startsWith("effect:") ||
			type === "impulse-response" ||
			outputDef?.subtype === "effect")

	const isInstrument =
		direction === "output" &&
		!isEffect &&
		(outputDef?.subtype === "instrument" ||
			factory === "instrument" ||
			factory === "polyphonic")

	const kind: NodeInfoKind =
		direction === "input"
			? "input"
			: isEffect
				? "effect"
				: isInstrument
					? "instrument"
					: "output"

	const baseLabel =
		kind === "input"
			? "Input"
			: kind === "effect"
				? "Effect"
				: kind === "instrument"
					? "Instrument"
					: "Output"

	const category = definition?.category
	const kindLabel =
		category && category.toLowerCase() !== `${baseLabel.toLowerCase()}s`
			? `${baseLabel} · ${category}`
			: baseLabel

	const summary = deviceDescription(device, direction)

	let guide: GuideDetails
	if (kind === "effect") {
		const effectKey = type.startsWith("effect:") ? type.slice("effect:".length) : type
		guide =
			EFFECT_GUIDES[effectKey] ?? outputFallbackGuide("effect", definition?.type, "effect")
	} else if (kind === "input") {
		guide = INPUT_GUIDES[type] ?? inputFallbackGuide(definition?.type, definition?.subtype)
	} else {
		guide =
			OUTPUT_GUIDES[type] ?? outputFallbackGuide(kind, definition?.type, definition?.subtype)
	}

	return {
		id: type || device.name,
		name: device.name,
		kind,
		kindLabel,
		category,
		icon: deviceIcon(device, direction),
		summary,
		details: guide.details,
		signalFlow: guide.signalFlow ?? (kind === "input" ? "Input → Notes" : "Notes → Output"),
		diagram: NODE_DIAGRAMS[guide.diagram],
		tip: guide.tip,
		attribution: definition?.attribution
	}
}