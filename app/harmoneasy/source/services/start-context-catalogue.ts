import { DEFAULT_PRESET_LIBRARY, GENRE_BPM } from "./factory-preset-data"
import { presetVoice, setupSurfaces } from "./preset-instruments"
import { publishedPreset, publishedPresetSetup } from "./preset-files"
import type { PresetAudience } from "./preset-audience"
import type { PresetSetup } from "audiobus/io/preset-library"
import type { DeviceDefinition } from "audiobus/io/device-definition"
import {
	DESCRIBE,
	NOTATION,
	SPEECH_SYNTHESIS,
	VIBRATOR,
	DRUM_ACCOMPANIMENT,
	MOOG,
	TB303,
	webclapOutputId
} from "../../../../packages/audiobus/io/outputs/output-types"

interface StartContext {
	id: string
	name: string
	category: string
	description: string
	next: string
	presets: string[]
	outputs?: DeviceDefinition[]
	audience?: PresetAudience
}

export const START_CONTEXTS: StartContext[] = [
	{
		id: "describe-readout",
		name: "Describe and read out",
		category: "Accessibility",
		description:
			"Describe notes and chords in text and read them aloud, without an instrument sound.",
		next: "Play a note or chord to see its description and hear the readout.",
		presets: [],
		outputs: [
			{ factory: "output", type: DESCRIBE },
			{ factory: "output", type: SPEECH_SYNTHESIS }
		]
	},
	{
		id: "show-notation",
		name: "Show notation",
		category: "Accessibility",
		description: "Follow your notes on a musical staff without audio.",
		next: "Play or import notes to see them as notation.",
		presets: [],
		outputs: [{ factory: "output", type: NOTATION }]
	},
	{
		id: "vibrate-notes",
		name: "Vibrate on notes",
		category: "Accessibility",
		description:
			"Feel notes through vibration on a supported phone or game controller, without audio.",
		next: "Use a device with vibration support or connect a haptic gamepad, then play notes.",
		presets: [],
		outputs: [{ factory: "output", type: VIBRATOR }]
	},
	{
		id: "describe-silently",
		name: "Describe chords in text",
		category: "Accessibility",
		description:
			"Show note names, chord names and inversions in text, with screen reader announcements.",
		next: "Play notes together to explore their chord description without instrument audio.",
		presets: [],
		outputs: [{ factory: "output", type: DESCRIBE }]
	},
	{
		id: "notation-touch",
		name: "See and feel notes",
		category: "Accessibility",
		description: "Combine musical notation with tactile feedback, without audio.",
		next: "Play notes on a device or gamepad with vibration support and follow the staff.",
		presets: [],
		outputs: [
			{ factory: "output", type: NOTATION },
			{ factory: "output", type: VIBRATOR }
		]
	},
	{
		id: "classroom",
		name: "Synchronise a classroom",
		category: "Together",
		description:
			"Help a classroom improvise together: everyone plays in C major and can share a clock.",
		next: "After starting, use Shared room to connect browsers to a shared clock, then connect each learner’s controller.",
		presets: ["c-major-sketchbook"]
	},
	{
		id: "convert",
		name: "Convert a format",
		category: "Files",
		description: "Move a piece between music programs without changing its notes or rhythm.",
		next: "After starting, import MIDI, MusicXML, DawProject or a tracker file. Play it through the chain to capture its notes, then choose a format in Export.",
		presets: []
	},
	{
		id: "remix",
		name: "Remix an existing piece",
		category: "Files",
		description: "Turn the notes in an existing piece into moving C major chord patterns.",
		next: "After starting, import your piece, play the chain and capture a take to export.",
		presets: ["chord-arpeggiator"]
	},
	{
		id: "live",
		name: "Harmonize live",
		category: "Live playing",
		description: "Play one note and hear a whole chord. Your notes fit C major as you play.",
		next: "Connect a MIDI input or use the onscreen keyboard. Change the key and scale in the chain.",
		presets: ["classic-chord"]
	},
	{
		id: "jam",
		name: "Jam with friends",
		category: "Together",
		description: "Improvise with friends in D Dorian, a minor sound with a brighter sixth.",
		next: "Use Shared room after starting to share timing with the other players.",
		presets: ["d-dorian-session"]
	},
	{
		id: "songwriting",
		name: "Sketch a chord progression",
		category: "Writing",
		description: "Write a richer accompaniment with four-note chords, using just one finger.",
		next: "Play a progression, record a take and export it to your music software.",
		presets: ["seventh-heaven"]
	},
	{
		id: "bass",
		name: "Build a bass line",
		category: "Writing",
		description: "Turn a few notes into a short, low A minor TB-303 bass part.",
		next: "Play notes on your keyboard and shape the TB-303 cutoff, resonance and accent to suit the groove.",
		presets: ["low-minor-pulse"]
	},
	{
		id: "arpeggios",
		name: "Explore arpeggios",
		category: "Live playing",
		description: "Hear a single note unfold into a crisp ascending chord pattern.",
		next: "Hold notes to explore patterns and adjust the chain’s arpeggiator settings.",
		presets: ["staccato-arp"]
	},
	{
		id: "practice",
		name: "Practise in a minor key",
		category: "Learning",
		description: "Explore a reflective melody while your notes stay in A minor.",
		next: "Use a keyboard to play; inspect the chain to change the scale as you learn.",
		presets: ["a-minor-nocturne"]
	},
	{
		id: "acid-house",
		name: "Write acid house",
		category: "Genres",
		description: "Play resonant TB-303 acid bass over a morphing TR-808 Chicago house groove.",
		next: "Play single notes around A3 at 120–130 BPM. Sculpt the TB-303 cutoff, resonance and accent while morphing the latched TR-808 drum map.",
		presets: ["acid-house"],
		outputs: [
			{ factory: "output", type: TB303 },
			{
				factory: "output",
				type: "effect:saturator",
				options: { mix: 0.3, drive: 5, level: -2 }
			},
			{
				factory: "output",
				type: "effect:delay",
				options: { mix: 0.14, time: 0.357, feedback: 0.25, tone: 3500 }
			}
		]
	},
	{
		id: "techno",
		name: "Write techno",
		category: "Genres",
		description:
			"Sketch a driving Moog bass motif over a morphing TR-808 Detroit techno groove.",
		next: "Play a repeating sixteenth-note rhythm around A3, shape the Moog filter, and morph the latched TR-808 Detroit drum pattern.",
		presets: ["techno-pulse"],
		outputs: [
			{ factory: "output", type: MOOG },
			{
				factory: "output",
				type: "effect:saturator",
				options: { mix: 0.3, drive: 4, level: -2 }
			},
			{
				factory: "output",
				type: "effect:reverb",
				options: { mix: 0.08, decay: 0.6, preDelay: 12, brightness: 5500 }
			}
		]
	},
	{
		id: "acid-techno",
		name: "Write acid techno",
		category: "Genres",
		description:
			"Drive a Phrygian TB-303 acid line with polymetric accents over an overdriven TR-808 warehouse beat.",
		next: "Hold one or two notes around A3 at 135–145 BPM. Push TB-303 resonance, distortion and env mod while morphing the Rhythm-Weave accents and latched TR-808 warehouse kit.",
		presets: ["techno-pulse"],
		outputs: [
			{ factory: "output", type: TB303 },
			{
				factory: "output",
				type: "effect:saturator",
				options: { mix: 0.45, drive: 8, level: -3 }
			},
			{
				factory: "output",
				type: "effect:delay",
				options: { mix: 0.2, time: 0.326, feedback: 0.38, tone: 2800 }
			}
		]
	},
	{
		id: "dub",
		name: "Write dub",
		category: "Genres",
		description: "Play short minor organ chord stabs on the offbeat.",
		next: "Play on quarter-note beats to hear organ stabs an eighth note later. Shape the tone with the organ drawbars.",
		presets: ["dub-stabs"],
		outputs: [
			{ factory: "output", type: webclapOutputId("com.plinken.organ") },
			{
				factory: "output",
				type: DRUM_ACCOMPANIMENT,
				options: { genre: "reggae", groove: "reggae" }
			},
			{
				factory: "output",
				type: "effect:dub-delay",
				options: { mix: 0.24, time: 0.608, feedback: 0.48, filter: 1800 }
			},
			{
				factory: "output",
				type: "effect:reverb",
				options: { mix: 0.12, decay: 1.8, preDelay: 12, brightness: 5500 }
			}
		]
	},
	{
		id: "disco",
		name: "Write disco",
		category: "Genres",
		description: "Play bright piano seventh chords with short rhythmic gates in C major.",
		next: "Play syncopated single notes to sketch rhythmic piano chords over a bass groove.",
		presets: ["disco-keys"],
		outputs: [
			{ factory: "output", type: webclapOutputId("com.plinken.piano") },
			{
				factory: "output",
				type: DRUM_ACCOMPANIMENT,
				options: { genre: "electronic", groove: "disco" }
			},
			{
				factory: "output",
				type: "effect:reverb",
				options: { mix: 0.12, decay: 0.9, preDelay: 12, brightness: 5500 }
			}
		]
	},
	{
		id: "drum-and-bass",
		name: "Write drum and bass",
		category: "Genres",
		description:
			"Play low A minor Moog bass over an Amen break for a drum and bass (DnB) sketch.",
		next: "Set the tempo around 170 BPM. Play short, syncopated bass phrases and shape the Moog filter; the Amen break follows the global clock.",
		presets: ["low-minor-pulse"],
		outputs: [
			{ factory: "output", type: MOOG },
			{
				factory: "output",
				type: DRUM_ACCOMPANIMENT,
				options: { genre: "breaks", groove: "amen", energy: 0.75, density: 0.65 }
			},
			{
				factory: "output",
				type: "effect:saturator",
				options: { mix: 0.3, drive: 4, level: -2 }
			}
		]
	},
	{
		id: "funk",
		name: "Write funk",
		category: "Genres",
		description: "Play clipped organ seventh chords over a Funky Drummer groove.",
		next: "Try 100 BPM and play short, syncopated chord roots. Adjust the organ drawbars to brighten the stabs.",
		presets: ["disco-keys"],
		outputs: [
			{ factory: "output", type: webclapOutputId("com.plinken.organ") },
			{
				factory: "output",
				type: DRUM_ACCOMPANIMENT,
				options: { genre: "funk", groove: "funky-drummer" }
			},
			{
				factory: "output",
				type: "effect:saturator",
				options: { mix: 0.3, drive: 2, level: -2 }
			},
			{
				factory: "output",
				type: "effect:reverb",
				options: { mix: 0.08, decay: 0.5, preDelay: 12, brightness: 5500 }
			}
		]
	},
	{
		id: "soul",
		name: "Write soul",
		category: "Genres",
		description: "Sketch warm piano seventh chords over a Motown rhythm.",
		next: "Try 90 BPM, play a slow progression and leave space for the backbeat.",
		presets: ["seventh-heaven"],
		outputs: [
			{ factory: "output", type: webclapOutputId("com.plinken.piano") },
			{
				factory: "output",
				type: DRUM_ACCOMPANIMENT,
				options: { genre: "funk", groove: "motown" }
			},
			{
				factory: "output",
				type: "effect:reverb",
				options: { mix: 0.16, decay: 1.3, preDelay: 12, brightness: 5500 }
			}
		]
	},
	{
		id: "breakbeat",
		name: "Write breakbeat",
		category: "Genres",
		description: "Play low minor Moog bass over an Apache break.",
		next: "Try 130 BPM and place short bass phrases around the syncopated kick and snare.",
		presets: ["low-minor-pulse"],
		outputs: [
			{ factory: "output", type: MOOG },
			{
				factory: "output",
				type: DRUM_ACCOMPANIMENT,
				options: { genre: "breaks", groove: "apache-break" }
			},
			{
				factory: "output",
				type: "effect:saturator",
				options: { mix: 0.3, drive: 3, level: -2 }
			},
			{
				factory: "output",
				type: "effect:reverb",
				options: { mix: 0.08, decay: 0.6, preDelay: 12, brightness: 5500 }
			}
		]
	},
	{
		id: "electro",
		name: "Write electro",
		category: "Genres",
		description: "Shape low Moog bass against an authentic TR-808 electro drum machine groove.",
		next: "Try 125 BPM and play detached bass notes. Shape the Moog filter while morphing the latched TR-808 Electro '82 beat and cowbell.",
		presets: ["bass-register"],
		outputs: [
			{ factory: "output", type: MOOG },
			{
				factory: "output",
				type: "effect:saturator",
				options: { mix: 0.3, drive: 3, level: -2 }
			},
			{
				factory: "output",
				type: "effect:delay",
				options: { mix: 0.08, time: 0.24, feedback: 0.22, tone: 3500 }
			}
		]
	},
	{
		id: "uk-garage",
		name: "Write UK garage",
		category: "Genres",
		description: "Play minor piano chords against a syncopated UK garage beat.",
		next: "Try 132 BPM and play short chord roots between the kick and snare hits.",
		presets: ["minor-chord-diary"],
		outputs: [
			{ factory: "output", type: webclapOutputId("com.plinken.piano") },
			{
				factory: "output",
				type: DRUM_ACCOMPANIMENT,
				options: { genre: "electronic", groove: "uk-garage" }
			},
			{
				factory: "output",
				type: "effect:reverb",
				options: { mix: 0.13, decay: 0.8, preDelay: 12, brightness: 5500 }
			},
			{
				factory: "output",
				type: "effect:delay",
				options: { mix: 0.09, time: 0.341, feedback: 0.22, tone: 3500 }
			}
		]
	},
	{
		id: "dubstep",
		name: "Write dubstep",
		category: "Genres",
		description: "Play low minor Moog bass against a half-time dubstep groove.",
		next: "Try 140 BPM and leave gaps between bass phrases. Move the Moog cutoff to vary the tone.",
		presets: ["low-minor-pulse"],
		outputs: [
			{ factory: "output", type: MOOG },
			{
				factory: "output",
				type: DRUM_ACCOMPANIMENT,
				options: { genre: "electronic", groove: "dubstep" }
			},
			{
				factory: "output",
				type: "effect:saturator",
				options: { mix: 0.3, drive: 6, level: -2 }
			}
		]
	},
	{
		id: "trap",
		name: "Write trap",
		category: "Genres",
		description:
			"Sketch low minor Moog bass with tuned-down TR-808 sub kicks, crisp snares and rapid hats.",
		next: "Try 140 BPM and use sparse bass notes around the latched TR-808 trap sub kicks and rattling hi-hats.",
		presets: ["low-minor-pulse"],
		outputs: [
			{ factory: "output", type: MOOG },
			{
				factory: "output",
				type: "effect:saturator",
				options: { mix: 0.3, drive: 3, level: -2 }
			},
			{
				factory: "output",
				type: "effect:reverb",
				options: { mix: 0.08, decay: 0.6, preDelay: 12, brightness: 5500 }
			}
		]
	},
	{
		id: "footwork",
		name: "Write footwork",
		category: "Genres",
		description: "Play minor piano chord fragments against a fast footwork rhythm.",
		next: "Try 160 BPM and repeat short chord-root phrases with gaps between them.",
		presets: ["minor-chord-diary"],
		outputs: [
			{ factory: "output", type: webclapOutputId("com.plinken.piano") },
			{
				factory: "output",
				type: DRUM_ACCOMPANIMENT,
				options: { genre: "electronic", groove: "footwork" }
			},
			{
				factory: "output",
				type: "effect:reverb",
				options: { mix: 0.08, decay: 0.4, preDelay: 12, brightness: 5500 }
			}
		]
	},
	{
		id: "samba",
		name: "Write samba",
		category: "Genres",
		description: "Play short piano seventh chords with samba percussion.",
		next: "Try 110 BPM and play syncopated chord roots around the surdo and percussion parts.",
		presets: ["disco-keys"],
		outputs: [
			{ factory: "output", type: webclapOutputId("com.plinken.piano") },
			{
				factory: "output",
				type: DRUM_ACCOMPANIMENT,
				options: { genre: "latin", groove: "samba" }
			},
			{
				factory: "output",
				type: "effect:reverb",
				options: { mix: 0.1, decay: 0.7, preDelay: 12, brightness: 5500 }
			}
		]
	},
	{
		id: "bossa-nova",
		name: "Write bossa nova",
		category: "Genres",
		description: "Sketch piano seventh chords over a bossa nova groove.",
		next: "Try 80 BPM and play a gentle, syncopated chord progression.",
		presets: ["seventh-heaven"],
		outputs: [
			{ factory: "output", type: webclapOutputId("com.plinken.piano") },
			{
				factory: "output",
				type: DRUM_ACCOMPANIMENT,
				options: { genre: "latin", groove: "bossa-nova" }
			},
			{
				factory: "output",
				type: "effect:reverb",
				options: { mix: 0.12, decay: 0.9, preDelay: 12, brightness: 5500 }
			}
		]
	},
	{
		id: "salsa",
		name: "Write salsa",
		category: "Genres",
		description: "Play piano chords with a salsa mambo percussion groove.",
		next: "Try 100 BPM and repeat syncopated chord roots, listening to the clave and cowbell.",
		presets: ["classic-chord"],
		outputs: [
			{ factory: "output", type: webclapOutputId("com.plinken.piano") },
			{
				factory: "output",
				type: DRUM_ACCOMPANIMENT,
				options: { genre: "latin", groove: "salsa-mambo" }
			},
			{
				factory: "output",
				type: "effect:reverb",
				options: { mix: 0.1, decay: 0.7, preDelay: 12, brightness: 5500 }
			}
		]
	},
	{
		id: "cumbia",
		name: "Write cumbia",
		category: "Genres",
		description: "Play offbeat organ chords over a cumbia percussion groove.",
		next: "Try 95 BPM and play chord roots on the beat to hear the organ answer an eighth note later.",
		presets: ["offbeat-chord-stabs"],
		outputs: [
			{ factory: "output", type: webclapOutputId("com.plinken.organ") },
			{
				factory: "output",
				type: DRUM_ACCOMPANIMENT,
				options: { genre: "latin", groove: "cumbia" }
			},
			{
				factory: "output",
				type: "effect:reverb",
				options: { mix: 0.12, decay: 0.8, preDelay: 12, brightness: 5500 }
			}
		]
	},
	{
		id: "jazz",
		name: "Write jazz",
		category: "Genres",
		description: "Explore piano seventh chords with a swinging jazz drum groove.",
		next: "Try 120 BPM and play relaxed chord roots around the ride pattern. The drums provide the swing.",
		presets: ["seventh-heaven"],
		outputs: [
			{ factory: "output", type: webclapOutputId("com.plinken.piano") },
			{
				factory: "output",
				type: DRUM_ACCOMPANIMENT,
				options: { genre: "jazz", groove: "jazz-swing" }
			},
			{
				factory: "output",
				type: "effect:reverb",
				options: { mix: 0.14, decay: 1.1, preDelay: 12, brightness: 5500 }
			}
		]
	},
	{
		id: "synth-punk",
		name: "Write synth punk",
		category: "Genres",
		description: "Play punchy sawtooth synth chords over a punk rock backbeat.",
		next: "Try 170 BPM and play repeated chord roots in eighth notes.",
		presets: ["classic-chord"],
		outputs: [
			{
				factory: "polyphonic",
				options: {
					shape: "sawtooth",
					attack: 0.005,
					decay: 0.12,
					sustain: 0.6,
					release: 0.08,
					minDuration: 0.05,
					filterCutOff: 3200,
					filterOverdrive: 3
				}
			},
			{
				factory: "output",
				type: DRUM_ACCOMPANIMENT,
				options: { genre: "rock", groove: "punk-rock" }
			},
			{
				factory: "output",
				type: "effect:distortion",
				options: { mix: 0.18, curve: "soft", drive: 12, tone: 4500, level: -8 }
			}
		]
	},
	{
		id: "afrobeat",
		name: "Write Afrobeat",
		category: "Genres",
		description: "Explore D Dorian organ lines over an interlocking Afrobeat groove.",
		next: "Try 105 BPM and repeat a short organ motif, leaving room for the percussion.",
		presets: ["d-dorian-session"],
		outputs: [
			{ factory: "output", type: webclapOutputId("com.plinken.organ") },
			{
				factory: "output",
				type: DRUM_ACCOMPANIMENT,
				options: { genre: "reggae", groove: "afrobeat" }
			},
			{
				factory: "output",
				type: "effect:saturator",
				options: { mix: 0.3, drive: 2, level: -2 }
			},
			{
				factory: "output",
				type: "effect:reverb",
				options: { mix: 0.09, decay: 0.7, preDelay: 12, brightness: 5500 }
			}
		]
	},
	{
		id: "percussion-ensemble",
		name: "Explore a percussion ensemble",
		category: "Genres",
		description: "Explore a layered ensemble of tuned drums and percussion.",
		next: "Start the transport around 110 BPM. Play notes to influence activity and adjust the accompaniment tuning and density.",
		presets: [],
		outputs: [
			{
				factory: "output",
				type: DRUM_ACCOMPANIMENT,
				options: { genre: "percussion", groove: "percussion-colours" }
			}
		]
	},
	{
		id: "ambient",
		name: "Write ambient",
		category: "Genres",
		description:
			"Explore slow descending A minor chord tones through a soft pad with a long release.",
		next: "Play sparse single notes and let the pad fade out. Lower the tempo to spread the arpeggio.",
		presets: ["ambient-drift"],
		outputs: [
			{
				factory: "polyphonic",
				options: {
					shape: "triangle",
					attack: 0.8,
					decay: 1.2,
					sustain: 0.7,
					release: 3,
					filterCutOff: 1200,
					filterResonance: 0.7,
					filterOverdrive: 1
				}
			},
			{ factory: "output", type: "effect:chorus", options: { mix: 0.22, rate: 0.3 } },
			{
				factory: "output",
				type: "effect:delay",
				options: { mix: 0.2, time: 0.703, feedback: 0.22, tone: 3500 }
			},
			{
				factory: "output",
				type: "effect:reverb",
				options: { mix: 0.38, decay: 6, preDelay: 12, brightness: 5500 }
			}
		]
	},
	{
		id: "blank",
		name: "Start a fresh chain",
		category: "Custom",
		description: "Prepare an untransformed keyboard and synth chain for your own setup.",
		next: "Add inputs, transformers and outputs in the graph after starting.",
		presets: []
	},
	{
		id: "first-notes",
		name: "Make music without knowing scales",
		category: "Learning",
		description:
			"Try any notes on the onscreen keyboard and hear them fit C major. No MIDI hardware needed.",
		next: "Click a few onscreen keys. Compare the notes you play with the notes you hear and see.",
		presets: ["c-major-sketchbook"]
	},
	{
		id: "one-finger",
		name: "Play chords with one finger",
		category: "Learning",
		description: "Turn a simple tune into full C major chords, even on a small keyboard.",
		next: "Press one onscreen key at a time. Each note becomes a chord; try a few different roots.",
		presets: ["classic-chord"]
	},
	{
		id: "major-minor",
		name: "Hear what makes minor sound different",
		category: "Learning",
		description:
			"Explore A minor chords and compare their mood with the major chord starting points.",
		next: "Play a short sequence of single notes. Listen to the minor chords each note creates.",
		presets: ["minor-chord-diary"]
	},
	{
		id: "hear-sevenths",
		name: "Discover richer chord colours",
		category: "Learning",
		description: "Hear how adding a fourth note changes a simple chord into a seventh chord.",
		next: "Play slow single notes and inspect the four pitches in each chord in the chain.",
		presets: ["seventh-heaven"]
	},
	{
		id: "hear-triplets",
		name: "Understand triplets by hearing them",
		category: "Learning",
		description:
			"Turn a root note into a rolling three-part chord figure against a steady beat.",
		next: "Enable the metronome, play a note and listen to the triplet spacing. Try a slower tempo.",
		presets: ["triplet-cascade"]
	},
	{
		id: "call-response",
		name: "Run a classroom call and response",
		category: "Together",
		description:
			"Give learners a shared C major palette for copying and answering a short phrase.",
		next: "Use Shared room for a shared clock. Have one learner play a phrase, then let the next learner answer.",
		presets: ["c-major-sketchbook"]
	},
	{
		id: "group-chords",
		name: "Let beginners accompany a group",
		category: "Together",
		description: "Give a new player one-finger major chords to support a group melody.",
		next: "Agree on C major with the other players. Use Shared room for timing and play chord roots on the beat.",
		presets: ["classic-chord"]
	},
	{
		id: "group-bass",
		name: "Take the bass role in a jam",
		category: "Together",
		description: "Move a C major part down an octave so it can sit below the other players.",
		next: "Agree on the key, use Shared room for timing and play a few low supporting notes.",
		presets: ["bass-register"]
	},
	{
		id: "gamepad-music",
		name: "Make a game controller musical",
		category: "Controllers",
		description: "Keep controller notes in C major so button presses can become a melody.",
		next: "Add a gamepad input to the chain, press a controller button to connect, then try its note controls.",
		presets: ["c-major-sketchbook"]
	},
	{
		id: "midi-chords",
		name: "Get more from a small MIDI keyboard",
		category: "Controllers",
		description:
			"Make a compact controller play full chords without needing to reach every chord tone.",
		next: "Add a WebMIDI input, select your controller and play one note at a time.",
		presets: ["classic-chord"]
	},
	{
		id: "midi-fifths",
		name: "Shift a controller part up a fifth",
		category: "Controllers",
		description:
			"Hear each incoming note seven semitones higher, useful for trying a part in another register.",
		next: "Connect a MIDI input and play a familiar phrase. The chain transposes it up a perfect fifth.",
		presets: ["fifth-above"]
	},
	{
		id: "minor-song",
		name: "Write a moody accompaniment",
		category: "Writing",
		description:
			"Build A minor chords from single root notes for a reflective verse or chorus.",
		next: "Try a slow sequence of roots and listen for a progression you want to keep.",
		presets: ["minor-chord-diary"],
		outputs: [
			{
				factory: "polyphonic",
				options: {
					shape: "triangle",
					volume: 0.4,
					attack: 0.003,
					decay: 0.25,
					sustain: 0.12,
					release: 0.2,
					filterCutOff: 4200
				}
			},
			{
				factory: "output",
				type: "effect:reverb",
				options: { mix: 0.2, decay: 2, preDelay: 18, brightness: 4500 }
			}
		]
	},
	{
		id: "melody-hook",
		name: "Find a short melodic hook",
		category: "Writing",
		description: "Keep a busy idea concise with short notes that stay in C major.",
		next: "Repeat a small phrase, leave gaps and change one note each time. Export a take you like.",
		presets: ["minimal-motion"]
	},
	{
		id: "rolling-accompaniment",
		name: "Give a sparse song some movement",
		category: "Writing",
		description:
			"Turn a few root notes into C major chord patterns that rise and fall across two octaves.",
		next: "Play the roots of a progression slowly and let each wide arpeggio unfold.",
		presets: ["two-octave-pendulum"]
	},
	{
		id: "answer-vocal",
		name: "Write an answering phrase for a vocal",
		category: "Writing",
		description: "Create descending A minor figures that can fill the gaps between sung lines.",
		next: "Play a root note in a gap in your vocal idea and listen to the descending chord tones.",
		presets: ["falling-minor-arp"],
		outputs: [
			{
				factory: "polyphonic",
				options: {
					shape: "sine",
					volume: 0.35,
					attack: 0.002,
					decay: 0.8,
					sustain: 0.05,
					release: 1.4,
					filterCutOff: 6500
				}
			},
			{
				factory: "output",
				type: "effect:delay",
				options: { mix: 0.16, time: 0.375, feedback: 0.25, tone: 4000 }
			}
		]
	},
	{
		id: "sparkle-hook",
		name: "Write a high plucked hook",
		category: "Writing",
		description:
			"Move a C major melody up an octave and shorten its notes for a light, high part.",
		next: "Play a simple motif in the middle of the keyboard. The chain raises and shortens it.",
		presets: ["upper-octave-sparkle"],
		outputs: [
			{
				factory: "polyphonic",
				options: {
					shape: "square",
					volume: 0.22,
					attack: 0.04,
					decay: 0.2,
					sustain: 0.45,
					release: 0.18,
					filterCutOff: 1700
				}
			},
			{
				factory: "output",
				type: "effect:reverb",
				options: { mix: 0.18, decay: 1.6, preDelay: 12, brightness: 7500 }
			}
		]
	},
	{
		id: "offbeat",
		name: "Make offbeat chord stabs",
		category: "Rhythm",
		description: "Play on the beat and hear short major chords land an eighth note later.",
		next: "Enable the metronome and play steady root notes on the beat. Listen for the offbeat response.",
		presets: ["offbeat-chord-stabs"]
	},
	{
		id: "chord-pulse",
		name: "Turn a note into a chord pulse",
		category: "Rhythm",
		description: "Make one root note trigger four evenly spaced C major chord strikes.",
		next: "Start at 120 BPM: the 250 ms repeats fit eighth notes. Play one note and leave room for its repeats.",
		presets: ["chord-repeater"]
	},
	{
		id: "double-hit",
		name: "Give each note a double hit",
		category: "Rhythm",
		description: "Turn every note into two short strikes for a bouncing rhythmic part.",
		next: "Try 120 BPM, where the 125 ms gap fits sixteenth notes. Play a sparse pattern.",
		presets: ["double-tap"]
	},
	{
		id: "rapid-fill",
		name: "Trigger a rapid transition fill",
		category: "Rhythm",
		description: "Turn one note into eight quick strikes for a roll before the next section.",
		next: "At 120 BPM the 62.5 ms repeats fit thirty-second notes. Trigger a note just before a change.",
		presets: ["ratchet-fill"]
	},
	{
		id: "delayed-phrase",
		name: "Play a phrase behind the beat",
		category: "Rhythm",
		description: "Shift your whole phrase a quarter note later to hear a delayed response.",
		next: "Enable the metronome and play a short phrase. This chain delays the phrase; add a separate direct chain if you also want the original.",
		presets: ["late-answer"]
	},
	{
		id: "triplet-song",
		name: "Try a rolling triplet accompaniment",
		category: "Rhythm",
		description:
			"Turn a chord root into ascending triplets to change the feel of a progression.",
		next: "Play your progression’s roots against the metronome and adjust the tempo until the roll feels right.",
		presets: ["triplet-cascade"]
	},
	{
		id: "shuffle-ideas",
		name: "Discover unexpected chord melodies",
		category: "Experimenting",
		description:
			"Randomly reorder C major chord tones to find variations that stay in harmony.",
		next: "Play the same root several times and listen for a different order of notes. Keep a phrase you like.",
		presets: ["shuffled-chord-tones"]
	},
	{
		id: "wide-pattern",
		name: "Stretch a tiny idea across two octaves",
		category: "Experimenting",
		description: "Hear one root note become a wide rising and falling major chord figure.",
		next: "Play isolated roots and leave enough time to hear the full contour of each pattern.",
		presets: ["two-octave-pendulum"]
	},
	{
		id: "dorian-colour",
		name: "Escape the usual major or minor sound",
		category: "Experimenting",
		description:
			"Try D Dorian: a minor palette with a raised sixth for a different melodic colour.",
		next: "Improvise over a D minor idea and listen for the B natural that gives Dorian its character.",
		presets: ["d-dorian-session"]
	},
	{
		id: "midi-to-score",
		name: "Turn a MIDI idea into notation",
		category: "Files",
		description:
			"Import a MIDI performance and export MusicXML for a notation program, or view its musical score.",
		next: "Import a MIDI file and play it through the chain to capture its notes, then choose MusicXML or Download Sheet Music in Export. Read the notes on the Notation output as you play.",
		presets: []
	},
	{
		id: "score-to-midi",
		name: "Bring a written score into a sequencer",
		category: "Files",
		description: "Use a MusicXML score as note material that you can export as MIDI.",
		next: "Import the MusicXML file and play it through the chain to capture its notes, then export MIDI and open it in your sequencer. Read the notes on the Notation output as you play.",
		presets: []
	},
	{
		id: "tracker-to-midi",
		name: "Reuse notes from a tracker tune",
		category: "Files",
		description: "Bring note material from a MOD, XM, IT or S3M file into a MIDI workflow.",
		next: "Import a tracker file and play it through the chain to capture its notes, then export MIDI. Tracker samples and effects are not recreated by this note conversion. Use Event Recorder to capture the transformed performance and download an event loop.",
		presets: []
	},
	{
		id: "daw-handoff",
		name: "Take a sketch into a music workstation",
		category: "Files",
		description:
			"Play a major-key idea here, then use the export tools to continue arranging elsewhere.",
		next: "Play a short take, then use Export for MIDI, DawProject, AudioTool or OpenDAW. Use Event Recorder to capture the transformed performance and download an event loop.",
		presets: ["c-major-sketchbook"]
	},
	{
		id: "remix-minor",
		name: "Reimagine a melody in a minor key",
		category: "Remixing",
		description: "Move imported notes into A minor to explore a different mood.",
		next: "Import a piece, play it through the A minor chain and compare the result before exporting.",
		presets: ["a-minor-nocturne"]
	},
	{
		id: "remix-bass",
		name: "Turn an imported melody into bass material",
		category: "Remixing",
		description:
			"Fit a melody to C major and move it down an octave as a starting point for a bass part.",
		next: "Import a melody, play it through the chain and choose a bass sound if you want a deeper timbre.",
		presets: ["bass-register"]
	},
	{
		id: "remix-plucks",
		name: "Make a busy imported part shorter and lighter",
		category: "Remixing",
		description: "Constrain notes to C major and shorten their gates to leave more space.",
		next: "Import your piece and play it through the chain. Listen for shorter notes; overlapping pitches may still form chords.",
		presets: ["minimal-motion"]
	},
	{
		id: "remix-fifths",
		name: "Transpose an existing part by a fifth",
		category: "Remixing",
		description:
			"Move imported notes up seven semitones while keeping their relative intervals.",
		next: "Import a file, play the chain and export the shifted performance for your arrangement.",
		presets: ["fifth-above"]
	},
	{
		id: "minor-arpeggio",
		name: "Make a gentle descending accompaniment",
		category: "Live playing",
		description: "Turn a single root note into slower, falling A minor chord tones.",
		next: "Play roots slowly and leave space for the descending eighth-note figures.",
		presets: ["falling-minor-arp"]
	},
	{
		id: "clean-lead",
		name: "Keep a live lead simple and in key",
		category: "Live playing",
		description: "Make your playing short and clear while fitting it to C major.",
		next: "Use your keyboard or connect a MIDI input. Play short phrases and adjust the chain’s note duration.",
		presets: ["minimal-motion"]
	},
	{
		id: "high-live",
		name: "Move a live melody above the accompaniment",
		category: "Live playing",
		description:
			"Raise C major notes an octave and shorten them so they sit in a higher register.",
		next: "Play a midrange phrase and listen to the higher result. Connect your controller for live use.",
		presets: ["upper-octave-sparkle"]
	}
]

// Reuse the published workspace's audience so the two catalogues stay in sync.
for (const context of START_CONTEXTS) {
	const audience = publishedPreset(`activity:${context.id}`)?.page.catalogue?.audience
	if (audience) {
		context.audience = audience
	}
}

export const START_SUGGESTIONS = [
	{
		name: "I’m new to making music",
		contexts: ["first-notes", "one-finger", "practice", "major-minor", "hear-triplets"]
	},
	{
		name: "I’m teaching or playing with others",
		contexts: ["classroom", "call-response", "group-chords", "group-bass", "jam"]
	},
	{
		name: "I need a song idea",
		contexts: [
			"songwriting",
			"minor-song",
			"melody-hook",
			"rolling-accompaniment",
			"answer-vocal",
			"sparkle-hook",
			"bass"
		]
	},
	{
		name: "I have a file to work with",
		contexts: [
			"convert",
			"midi-to-score",
			"score-to-midi",
			"tracker-to-midi",
			"remix",
			"remix-minor",
			"remix-bass",
			"remix-plucks",
			"remix-fifths",
			"daw-handoff"
		]
	},
	{
		name: "I want to perform live",
		contexts: [
			"live",
			"midi-chords",
			"midi-fifths",
			"gamepad-music",
			"clean-lead",
			"high-live",
			"arpeggios",
			"minor-arpeggio"
		]
	},
	{
		name: "I want to write in a genre",
		contexts: START_CONTEXTS.filter((context) => context.category === "Genres").map(
			(context) => context.id
		)
	},
	{
		name: "Surprise me with a new pattern",
		contexts: [
			"shuffle-ideas",
			"wide-pattern",
			"dorian-colour",
			"offbeat",
			"chord-pulse",
			"double-hit",
			"rapid-fill",
			"delayed-phrase",
			"triplet-song"
		]
	}
]

export function createContextSetup(context: StartContext): PresetSetup {
	// Published workspaces also supply the starter and wizard sounds and controls.
	if (START_CONTEXTS.includes(context)) {
		const published = publishedPresetSetup(`activity:${context.id}`)
		if (published) {
			return published
		}
	}
	const steps = context.presets.flatMap((id) => {
		const preset = DEFAULT_PRESET_LIBRARY.presets.find((preset) => preset.id === id)
		if (!preset) {
			throw new Error(`Unknown context preset: ${id}`)
		}
		return structuredClone(preset.steps)
	})
	const outputs = (
		context.outputs ?? [
			context.id === "blank"
				? ({ factory: "polyphonic" } satisfies DeviceDefinition)
				: presetVoice(steps)
		]
	).map((definition, index) => ({
		id: index === 0 ? "synth" : `output-${index}`,
		direction: "output" as const,
		definition: structuredClone(definition)
	}))
	const setup: PresetSetup = {
		id: context.id,
		name: context.name,
		description: context.description,
		activeChainId: "context-chain",
		...(context.category === "Genres"
			? {
					clock: {
						bpm: GENRE_BPM[context.id] ?? 110,
						swing: context.id === "uk-garage" ? 0.16 : 0,
						divisions: 24,
						bars: 4
					}
				}
			: {}),
		devices: [
			{
				id: "computer-keyboard",
				direction: "input",
				definition: { factory: "input", type: "keyboard" }
			},
			{ id: "keyboard", direction: "input", definition: { factory: "keyboard-input" } },
			...outputs,
			{ id: "ui", direction: "output", definition: { factory: "external", type: "ui" } }
		],
		chains: [
			{
				id: "context-chain",
				options: { name: context.id === "blank" ? "Chain 1" : context.name, active: true },
				steps,
				inputs: ["computer-keyboard", "keyboard"],
				outputs: [...outputs.map((output) => output.id), "ui"]
			}
		]
	}
	// A fresh chain has nothing to perform yet, so it starts in the graph without a surface.
	return context.id === "blank" ? setup : setupSurfaces(setup)
}