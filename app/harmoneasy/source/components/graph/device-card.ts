import type { InputId } from "audiobus/io/inputs/input-types"
import { effectOutputId, type OutputId } from "audiobus/io/outputs/output-types"
import { EFFECT_REGISTRY } from "audiobus/effects/effect-registry"
import type { AQUARIUM_OUTPUT_ID } from "audiobus-output-aquarium"
import type { CHIMERA_OUTPUT_ID } from "audiobus-output-chimera"
import type { CHOIR_OUTPUT_ID } from "audiobus-output-choir"
import type { PINK_TROMBONE_OUTPUT_ID } from "audiobus-output-pink-trombone"
import type { VOICE_WORKSHOP_OUTPUT_ID } from "audiobus-output-voice-workshop"
import type { FERROFLUID_OUTPUT_ID } from "../../libs/ferrofluid-output"
import type { KLATTSCH_OUTPUT_ID } from "../../libs/klattsch-output"
import type { LYRICS_OUTPUT_ID } from "../../libs/lyrics-output"
import { elementDescription, elementIcon } from "./element-icons"
import type { ClassifiedChoice } from "./device-filters"
import { OUTPUT_DEFINITIONS } from "audiobus/io/output-definitions"
import { INPUT_DEFINITIONS } from "audiobus/io/input-definitions"
import { AI_MODELS, type AIInputId } from "audiobus/io/inputs/ai-model-catalogue"
import { appendDevicePreview } from "./device-preview"
import {
	MIDI_DEVICE_PROFILES,
	onMidiDeviceProfilesChanged
} from "audiobus/hardware/midi-devices/device-profiles"

type Guidance = { icon: string; usedFor: string; usefulFor: string; requirements: string }
const guide = (
	icon: string,
	usedFor: string,
	usefulFor: string,
	requirements: string
): Guidance => ({ icon, usedFor, usefulFor, requirements })
const audio = "Audio enabled in the browser and speakers or headphones."
const native = "Desktop runtime with the native MIDI module installed and a connected MIDI device."
const webmidi = "A browser with Web MIDI support, MIDI permission, and a connected MIDI device."
const bluetooth =
	"A BLE MIDI device, Bluetooth enabled, and a browser with Web Bluetooth support and device permission."
const mic = "A microphone or audio input and microphone permission."

export const INPUT_GUIDANCE: Record<InputId, Guidance> = {
	"scale-explorer": guide(
		"Scale",
		"Explore any twelve-tone pitch set and its modes on a musical torus.",
		"Auditioning unfamiliar scales and discovering chromatic and fourths relationships.",
		"Connect an output. Use transport Play for a repeating scale, Audition chord, or click torus notes."
	),
	composer: guide(
		"Compose",
		"Develop themes on its own from an emotion and an energy level, answering and varying them phrase by phrase.",
		"Hearing music that unfolds without entering every note, and steering its character as it plays.",
		"Connect an output. Use transport Play, then choose an emotion on the wheel; changes enter at the next phrase."
	),
	...Object.fromEntries(
		Object.values(INPUT_DEFINITIONS).map((definition) => [
			definition.id,
			guide(
				"Input",
				definition.description,
				`Playing ${definition.name} through a transformation chain.`,
				definition.type === "midi"
					? "MIDI data or a connected compatible device."
					: "A supported browser and the controls shown by the input."
			)
		])
	),
	...(Object.fromEntries(
		Object.values(AI_MODELS).map((model) => [
			model.id,
			guide(
				"AI",
				model.description,
				`Generating music with ${model.name} by ${model.attribution.author}.`,
				`Downloads about ${model.sizeMB} MB on first generation. Generate a phrase, then use transport Play. Source and license links are in the input controls.`
			)
		])
	) as Record<AIInputId, Guidance>),
	"session-progression": guide(
		"Prog",
		"Set the session key and chord from a timeline or from what you play.",
		"Chord progressions and song sections that every device follows.",
		"Turn on the progression switch and start the transport."
	),
	"daw-harmony": guide(
		"DAW",
		"Exchange key, chord and tempo with the Harmoneasy DAW plugin.",
		"Keeping a DAW session and this one in the same harmony.",
		"Run the local harmony bridge; see Help, DAW plugin guide."
	),
	"flex-data-harmony": guide(
		"Flex",
		"Exchange key, chord and tempo as MIDI 2.0 Flex Data.",
		"Hardware and software that speak MIDI 2.0.",
		"The desktop app with a MIDI 2.0 port."
	),
	"step-sequencer": guide(
		"Seq",
		"Edit a repeating sixteen-step note pattern.",
		"Writing melodies and drum sequences without a controller.",
		"Start the shared transport to play; clear steps for rests."
	),
	pads: guide(
		"Pads",
		"Play chords or drums from eight large pads.",
		"Touchscreen performance and accessible keyboard activation.",
		"A pointer, touchscreen, or keyboard; focus a pad and hold Space or Enter."
	),
	"cosmo-dots": guide(
		"Dots",
		"Send configurable musical commands from eight Cosmo Dots or onscreen buttons.",
		"Accessible music making with individual key and command mappings.",
		"Pair Dots in Switch mode using Cosmo Dot Setup. Defaults use keys 1–8; enable Edit dots and click a dot to change its trigger and command."
	),
	"stream-deck": guide(
		"Deck",
		"Play numbered note, chord and sample pads, drums and notes from Stream Deck, with lights on screen.",
		"Tactile performance on a controller you already own, or on the screen without one.",
		"Download the Regular or XL profile from Help → Stream Deck setup & profiles. Open its matching music setup and keep HarmonEasy focused."
	),
	"microphone-trigger": guide(
		"Mic",
		"Turn claps and taps into drum notes.",
		"Rhythmic performance from acoustic sounds.",
		mic + " Connect the input and set a threshold above room noise."
	),
	"camera-gestures": guide(
		"Cam",
		"Pinch to play and move your hand to choose pitch.",
		"Touch-free playing without specialist hand-tracking hardware.",
		"Camera permission, a supported browser, and internet access for the tracking model."
	),
	"event-loop": guide(
		"Loop",
		"Replay captured musical commands through a chain.",
		"Looping notes and controllers with different transformations or sounds.",
		"Load JSON from an Event Recorder / Looper output, then restart the transport."
	),
	"midi-file": guide(
		"MIDI",
		"Play notes from a Standard MIDI File.",
		"Transforming or remixing an imported performance.",
		"Load a MIDI file, then restart the transport to play."
	),
	osc: guide(
		"OSC",
		"Receive notes and controllers from an OSC bridge.",
		"Playing from external software and custom controllers.",
		"A binary OSC WebSocket bridge with matching prefix and message mappings."
	),
	...Object.fromEntries(
		Object.entries(MIDI_DEVICE_PROFILES).map(([id, profile]) => [
			id,
			guide(
				"MIDI",
				profile.description,
				profile.abilities.join(", ") || `Playing ${profile.name}.`,
				`Enable virtual input to play on screen, or connect ${profile.name} with Web MIDI or native desktop MIDI permission.`
			)
		])
	),
	keyboard: guide(
		"⌨",
		"Play notes with computer keys.",
		"Trying a chain without a MIDI controller.",
		"A physical keyboard and focus on the app."
	),
	gamepad: guide(
		"🎮",
		"Turn controller buttons and axes into musical input.",
		"Playing with a game controller.",
		"A connected gamepad and browser Gamepad API support."
	),
	"gamepad-music": guide(
		"🎮",
		"Play chords, melodies, drums, and arpeggios from a controller.",
		"Performing musical patterns with a gamepad.",
		"A connected gamepad and browser Gamepad API support."
	),
	webmidi: guide(
		"🎹",
		"Receive notes and controls from MIDI hardware.",
		"Playing a keyboard, pads, or another MIDI controller.",
		webmidi
	),
	"native-midi": guide(
		"🎹",
		"Receive MIDI through the operating system.",
		"Desktop MIDI setups using native device access.",
		native
	),
	"midi2-native": guide(
		"🎹",
		"Receive MIDI 2.0 notes and per-note controls.",
		"Working with expressive MIDI 2.0 equipment.",
		native + " MIDI 2.0 features require compatible hardware and drivers."
	),
	"ble-midi": guide(
		"📶",
		"Receive MIDI wirelessly over Bluetooth.",
		"Connecting a wireless keyboard or controller.",
		bluetooth
	),
	"microphone-formant": guide(
		"🎤",
		"Detect pitch and convert microphone audio into notes.",
		"Playing notes with your voice or an acoustic instrument.",
		mic
	),
	"leap-motion": guide(
		"✋",
		"Map tracked hand positions to notes and velocity.",
		"Touch-free gesture performance.",
		"A Leap Motion controller and its tracking software/library."
	),
	"onscreen-keyboard": guide(
		"🎹",
		"Play notes on an onscreen piano.",
		"Touchscreen playing and quick note checks.",
		"A mouse, touchpad, or touchscreen."
	),
	"prompt-ai": guide(
		"✦",
		"Generate note sequences from written prompts.",
		"Sketching musical ideas from text.",
		"An internet connection and an API key configured for the generator."
	),
	"prompt-ai-speech": guide(
		"🎙",
		"Speak prompts to generate note sequences.",
		"Hands-free musical idea generation.",
		"Microphone permission, browser speech recognition, internet access, and a configured generator API key."
	),
	"midi-transport-clock": guide(
		"⏱",
		"Receive MIDI clock and transport commands.",
		"Synchronizing timing with an external MIDI source.",
		"A connected MIDI clock source and MIDI access."
	),
	"music-mouse": guide(
		"↔",
		"Use pointer movement to generate musical notes.",
		"Exploring melodies and harmonies by movement.",
		"A mouse, touchpad, or compatible pointer."
	),
	"microphone-melody": guide(
		"🎤",
		"Hum or play one note with low-latency pitch tracking.",
		"Playing with your voice or an acoustic instrument through Essentia.js (AGPL-3.0).",
		mic + " WebAssembly and audio worklets are required."
	),
	"song-chords": guide(
		"Song",
		"Find the chords of a song and play them in time.",
		"Playing along with the harmony of a recording, or giving it new sounds.",
		"Choose an audio file, wait for the analysis, then restart the transport."
	),
	"microphone-chords": guide(
		"🎤",
		"Follow microphone chords and estimate the current key.",
		"Playing with your voice or an acoustic instrument through Essentia.js (AGPL-3.0).",
		mic + " WebAssembly and audio worklets are required."
	),
	"microphone-timbre": guide(
		"🎤",
		"Map microphone tone and dynamics to MIDI controllers.",
		"Playing with your voice or an acoustic instrument through Essentia.js (AGPL-3.0).",
		mic + " WebAssembly and audio worklets are required."
	),
	"microphone-pitch": guide(
		"🎤",
		"Detect played or sung pitches from microphone audio.",
		"Turning an acoustic instrument or voice into note input.",
		mic + " The pitch-detection model must load."
	),
	"dvs-control-vinyl": guide(
		"◉",
		"Estimate relative playback speed from a control-vinyl tone.",
		"Driving timing from a turntable; not absolute position or direction.",
		"Control vinyl, a turntable connected to an audio input, and microphone permission."
	),
	"device-motion": guide(
		"📱",
		"Tilt, strike and turn a phone to play melodies, drums and chords, or to move control-surface gadgets.",
		"Performing away from the screen and adding movement to any control surface.",
		"A phone or tablet with motion sensors and an HTTPS page; iOS asks for motion permission. On a computer, drag on the pad to try it."
	)
}

onMidiDeviceProfilesChanged(() => {
	for (const [id, profile] of Object.entries(MIDI_DEVICE_PROFILES)) {
		INPUT_GUIDANCE[id] = guide(
			"MIDI",
			profile.description,
			profile.abilities.join(", ") || `Playing ${profile.name}.`,
			`Enable virtual input to play on screen, or connect ${profile.name} with MIDI access.`
		)
	}
})

export const OUTPUT_GUIDANCE: Record<
	| OutputId
	| typeof AQUARIUM_OUTPUT_ID
	| typeof PINK_TROMBONE_OUTPUT_ID
	| typeof VOICE_WORKSHOP_OUTPUT_ID
	| typeof CHIMERA_OUTPUT_ID
	| typeof CHOIR_OUTPUT_ID
	| typeof FERROFLUID_OUTPUT_ID
	| typeof KLATTSCH_OUTPUT_ID
	| typeof LYRICS_OUTPUT_ID,
	Guidance
> = {
	protocol: guide(
		"Link",
		"Send notes and application commands to another music application.",
		"Pair a destination, discover its commands and run them from the output controls.",
		"A cooperating audioBus Protocol application, or a WebMidiLink synth in legacy mode. Open and pair the destination, then connect when ready."
	),
	"song-tree": guide(
		"Tree",
		"Grow a tree from incoming notes and chords.",
		"Each note arcs from the trunk and grows upwards while held; chord notes branch from their root and a release ends the branch with a leaf. Select a branch to inspect it.",
		"Open the output view. Start transport to synchronize the falling droplet with the beat."
	),
	"harmony-sampler": guide(
		"Smp",
		"Play samples and loops in the shared harmony.",
		"Use eight granular emitters and a transport-synced sample timeline.",
		audio + " Load an audio sample; start transport for granular sustain and timeline playback."
	),
	sion: guide(
		"SiON",
		"Play the SiON synthesizer.",
		"Synthesize notes and play music macro language scores.",
		audio + " AudioWorklet support."
	),
	"303": guide(
		"303",
		"Play the original AudioBus wavetable bass synth.",
		"Bass lines with slide, accent, foldback distortion and delay.",
		audio + " AudioWorklet support. Overlap notes for slide; velocity 100–127 adds accent."
	),
	"drum-kit": guide(
		"Dr",
		"Play a synthesized drum kit from MIDI notes or touch pads.",
		"Finger drumming, percussion sequences and microphone-triggered rhythms.",
		audio + " Use drum notes 35–87; channel 0 accepts every MIDI channel."
	),
	tr808: guide(
		"808",
		"Play a physically-informed Roland TR-808 analog drum synthesizer.",
		"All 16 bridged-T, Schmitt-trigger metallic and swing-VCA voices with classic presets and 16-step sequencer.",
		audio + " AudioWorklet support. Use GM drum notes 35–75; velocity 100–127 triggers accent."
	),
	performance: guide(
		"Perf",
		"Record IOChain load and app responsiveness.",
		"Compare event rate, processing delay, FPS and Netronome timing; red graph markers identify lag.",
		"A visible browser tab. Run the transport for timing metrics. Main-thread blocking requires Long Tasks API support."
	),
	...Object.fromEntries(
		Object.values(OUTPUT_DEFINITIONS).map((definition) => [
			definition.id,
			guide(
				"Plugin",
				definition.description,
				definition.type === "engine"
					? `Playing ${definition.name} from incoming MIDI notes.`
					: definition.type === "visual"
						? "Inspecting the audio mix."
						: "Shaping the audio mix with a plugin.",
				definition.id.startsWith("webclap:")
					? audio +
							" WebAssembly and AudioWorklet support. Native interfaces require HTTPS or localhost."
					: audio + " The plugin engine and any samples must be available."
			)
		])
	),
	...Object.fromEntries(
		EFFECT_REGISTRY.map((effect) => [
			effectOutputId(effect.id),
			guide(
				"FX",
				effect.description + ".",
				"Shaping instruments and other effects before the speakers; add it with FX on the speakers.",
				audio
			)
		])
	),
	"impulse-response": guide(
		"FX",
		"Filter upstream audio through an impulse response.",
		"Placing instruments in reverbs, spaces and speaker cabinets before the speakers.",
		audio +
			" Choose from 26 openly licensed presets or load an audio impulse response up to 4 MB; adjust Wet mix."
	),
	"chromatic-sampler": guide(
		"Smp",
		"Play up to four sample layers on each mapped key.",
		"Trim and loop samples, shape their envelopes and filters, and blend layers by velocity.",
		audio +
			" AudioWorklet support. Load samples in the output editor; samples save with your workspace."
	),
	rompler: guide(
		"Rom",
		"Play any of the 128 General MIDI instruments from the OpenGM24 soundfont, or open your own .sf2, .sf3 or MIDI.js soundfont.",
		"Samples stream in around the notes you play, so sound starts almost immediately and switching instruments cancels the old download. Open a soundfont file or drop one on the panel; files from disk are kept in this browser.",
		audio +
			" AudioWorklet support and an internet connection to fetch OpenGM24 or soundfonts from a URL."
	),
	"drum-accompaniment": guide(
		"Dr",
		"Add a steady drum break alongside your instrument.",
		"Choose a groove and tuning note, then start the global transport. Busy playing adds subtle variations.",
		audio
	),
	amenator: guide(
		"Amen",
		"Add a chopped Amen break to any track, Amiga style.",
		"Pick a pattern and timestretch mode, then start the global transport. Rework chops, fire stabs and scratch, or load your own break.",
		audio + " AudioWorklet support."
	),
	"note-monitor": guide(
		"Notes",
		"Display transformed pitches, channels and durations.",
		"Checking harmony, routing and held notes.",
		"Musical notes from an input or transformer."
	),
	"sample-player": guide(
		"Sample",
		"Play your own audio sample across MIDI notes.",
		"Custom instruments, found sounds and pitched samples.",
		audio + " Load an audio file up to 4 MB; set its original MIDI pitch."
	),
	lyria: guide(
		"Lyria",
		"Generate a backing track and play along with it.",
		"Describe music, preview the generated audio, then start the global transport.",
		audio +
			" Generation uses your Gemini API key and quota. Audio is stored in this browser; download it before sharing a workspace."
	),
	"loop-player": guide(
		"Loop",
		"Loop your audio in time with the global transport.",
		"Set the region and its length in beats, then choose granular, slice or varispeed stretching.",
		audio + " Load an audio file up to 4 MB. Granular mode requires AudioWorklet support."
	),
	timeline: guide(
		"Timeline",
		"Play a whole ACID or REAPER project or DJ mix alongside your instruments.",
		"Finishing old projects, replaying mixes and playing over them.",
		audio +
			" Open an .acd or .rpp with the audio files it uses, or an .acd-zip or .awmix that holds its own. Audio is stored in this browser, so open the file again on another device."
	),
	"event-recorder": guide(
		"Loop",
		"Capture this chain’s musical commands as a replayable loop.",
		"Reusing a performance with different transformations or instruments.",
		"Record notes, download the event-loop JSON and load it in an Event Loop input."
	),
	"fretboard-guide": guide(
		"Frets",
		"See fretboards, chord shapes and fingering for the session key.",
		"Learning and playing along on guitar, bass, mandolin or piano.",
		"Nothing; it makes no sound of its own."
	),
	osc: guide(
		"OSC",
		"Send notes and controllers to an OSC bridge.",
		"Controlling external musical or multimedia software.",
		"A binary OSC WebSocket bridge with matching prefix and message mappings."
	),
	recorder: guide(
		"Rec",
		"Record the master audio and download WAV.",
		"Saving a rendered performance.",
		audio + " All Recorder outputs share the same recording session."
	),
	moog: guide(
		"M",
		"Play the Photosynth Moog ladder synthesizer.",
		"Shaping basses, leads and chords with cutoff, resonance and envelopes.",
		audio + " Internet access to load the WAM SDK."
	),
	fm: guide(
		"FM",
		"Play the Photosynth DX7-style FM synthesizer.",
		"General MIDI electric pianos, bells, basses and brass, or voices from a DX7 file.",
		audio + " AudioWorklet support."
	),
	mallets: guide(
		"Bars",
		"Play marimba, xylophone, glockenspiel, celesta, music box or tubular bells.",
		"Shape the attack with mallet hardness and playing velocity. Sustain celesta and tubular bells with a pedal.",
		audio + " AudioWorklet and WebAssembly support."
	),
	"bell-tree": guide(
		"Bells",
		"Sweep sixteen brass cups with one key, or play each bell separately.",
		"Shimmering transitions and accents. Play harder for a faster, louder sweep.",
		audio + " AudioWorklet and WebAssembly support."
	),
	"hand-percussion": guide(
		"Perc",
		"Play triangles (small, medium, large), cowbell, claves or wood blocks.",
		"Use the mod wheel for triangle rolls and black keys or CC67 to mute.",
		audio + " AudioWorklet and WebAssembly support."
	),
	kalimba: guide(
		"Tines",
		"Play kalimba, mbira with buzz rattles, steel drums, agogô or tinkle bells.",
		"Expressive plucked metal tines and Caribbean steel pan with octave bloom.",
		audio + " AudioWorklet and WebAssembly support."
	),
	vibraphone: guide(
		"Vibe",
		"Play a physically modelled vibraphone with motor-driven butterfly fans.",
		"Adjust motor depth and speed for tremolo; hold CC64 for damper-bar sustain.",
		audio + " AudioWorklet and WebAssembly support."
	),
	"world-strings": guide(
		"Pluck",
		"Play sitar, banjo, shamisen or koto with sympathetic strings and buzz.",
		"Use pitch bend for sitar meend glides and koto oshide string presses.",
		audio + " AudioWorklet and WebAssembly support."
	),
	"electric-piano": guide(
		"EP",
		"Play a Rhodes tine piano, Wurlitzer reed piano or Clavinet.",
		"Shape tone and stereo Suitcase vibrato or Wurlitzer tremolo; hold CC64 for sustain.",
		audio + " AudioWorklet and WebAssembly support."
	),
	harp: guide(
		"Harp",
		"Play a 47-string concert harp with spruce soundboard and sympathetic resonance.",
		"Raise pluck position for près de la table; soft notes play harmonics; CC64 lets strings ring.",
		audio + " AudioWorklet and WebAssembly support."
	),
	piano: guide(
		"Piano",
		"Play a physically modelled grand piano, bright piano, upright piano or harpsichord.",
		"Supports sustain (CC64), sostenuto (CC66) and soft / una corda (CC67) pedals.",
		audio + " AudioWorklet and WebAssembly support."
	),
	flutes: guide(
		"Flute",
		"Play concert flute, piccolo, alto/bass flute, recorder, ocarina or pan flute.",
		"Overlap notes to slur; shape breath with CC2/CC11 and vibrato with CC1.",
		audio + " AudioWorklet and WebAssembly support."
	),
	reeds: guide(
		"Reed",
		"Play clarinet, soprano/alto/tenor/baritone saxophone, oboe or bassoon.",
		"Overlap notes to slur; shape breath with CC2/CC11 and vibrato with CC1.",
		audio + " AudioWorklet and WebAssembly support."
	),
	horn: guide(
		"Horn",
		"Play a solo brass instrument at concert pitch. Overlap notes to slur between them.",
		"Shape sustained notes with breath (CC2), aftertouch and mod wheel vibrato.",
		audio + " AudioWorklet support."
	),
	violin: guide(
		"Vln",
		"Play a bowed violin, viola, cello or double bass. Overlap notes to slur between them.",
		"Swell held notes with breath (CC2), expression (CC11) or aftertouch, or switch to tremolo and pizzicato.",
		audio + " AudioWorklet support."
	),
	guitar: guide(
		"Gtr",
		"Play a physically modelled guitar that frets, strums and rings like the real thing.",
		"Strummed chords, fingerpicked arpeggios, palm-muted riffs and driven electric leads.",
		audio + " AudioWorklet support."
	),
	zeta: guide(
		"Zeta",
		"Play waveforms derived from the logarithmic integral at Riemann zeta zeros.",
		"Compare real and imaginary terms, cumulative sums and the paper's cycle approximation.",
		audio
	),
	monotron: guide(
		"Mono",
		"Play a resonant low-pass synthesizer with a cutoff LFO.",
		"Wobbling basses and squelchy leads.",
		audio
	),
	pde: guide(
		"PDE",
		"Play seven partial differential equations as modal synthesis.",
		"Equation 0–6: heat, wave, Maxwell dipole, Euler airfoil, Schrödinger packet, cantilever beam, reaction-diffusion.",
		audio
	),
	equations: guide(
		"Maths",
		"Play single-cycle waveforms drawn from mathematical equations.",
		"Fourier series, Bessel and Airy functions, spirographs, strange attractors, primes and Thue–Morse.",
		audio
	),
	waveguide: guide(
		"Pluck",
		"Play noise-excited plucked strings.",
		"Harp, guitar and koto-like plucks below about F♯4.",
		audio
	),
	"multi-oscillator": guide(
		"Osc",
		"Play one to three detuned oscillators with filter, noise and delay.",
		"Thick leads, pads and sub-octave basses.",
		audio
	),
	tb303: guide(
		"303",
		"Play a monophonic TB-303 bass synthesizer.",
		"Acid bass with live filter controls. Overlap notes for slide; velocity 100–127 adds accent.",
		audio + " AudioWorklet support and internet access to load the WAM SDK."
	),
	describe: guide(
		"Aa",
		"Describe active notes and chords in musical language.",
		"Identifying extended chords, added tones, and inversions while playing.",
		"Notes from a connected input or transformer."
	),
	console: guide(
		"⌘",
		"Log outgoing note events.",
		"Debugging a chain and checking its output.",
		"Development mode and the browser developer console."
	),
	"pink-trombone": guide(
		"🗣",
		"Create vocal-like synthesized sound.",
		"Exploring speech-like tones and unusual instruments.",
		audio
	),
	"voice-workshop": guide(
		"🗣",
		"Sing notes with a physically modelled human voice.",
		"Expressive vocal lines, choir pads and vowel sweeps; drag the vowel pad while playing.",
		audio + " One note at a time."
	),
	chimera: guide(
		"🗣",
		"Sing your own lyrics with a physically modelled human voice, one syllable per note.",
		"Sung melodies and vocal lines; type words, play notes, overlap them for legato and use - in the lyrics to hold a vowel across pitches.",
		audio + " One note at a time. A browser with AudioWorklet and WebAssembly support."
	),
	choir: guide(
		"🗣",
		"Sing chords with a physically modelled choir of up to 48 singers.",
		"Choral pads, hymns and part writing: choose the ensemble, vowel and style, and use CC1 for vibrato or CC2, CC11 and aftertouch to swell.",
		audio + " A browser with AudioWorklet and WebAssembly support."
	),
	klattsch: guide(
		"Speech",
		"Speak editable phoneme sequences at the pitch of incoming MIDI notes.",
		"Retro robot voices, singing chords and phoneme experiments; use Speak to audition.",
		audio + " A browser with AudioWorklet support."
	),
	lyrics: guide(
		"♪",
		"Write lyrics to the music and show them as karaoke subtitles, syllable by syllable.",
		"Sing-alongs and vocal lines: with a Composer in the chain the words fit its melody and follow its phrases; with other inputs each note sings the next syllable. Voice outputs such as Chimera in the same chain sing the words.",
		"Incoming note events, best from a Composer. Does not produce sound by itself."
	),
	notation: guide(
		"♫",
		"Show notes on a musical staff.",
		"Reading and checking the notes a chain produces.",
		"Incoming note events. Does not produce sound by itself."
	),
	"spectrum-analyser": guide(
		"▥",
		"Display the audio spectrum and waveform.",
		"Inspecting the sound of the audio mix.",
		"An active audio mixer with sound flowing through it."
	),
	"speech-synthesis": guide(
		"🗣",
		"Speak or sing note names using browser voices.",
		"Audible note identification and experimentation.",
		"Browser speech synthesis, an installed voice, and audio output."
	),
	vibrator: guide(
		"▤",
		"Trigger vibration for notes within a range.",
		"Tactile feedback on compatible devices.",
		"Vibration-capable hardware and browser Vibration API support."
	),
	webmidi: guide(
		"🎹",
		"Send note events to an external MIDI destination.",
		"Playing a hardware synth or routing to another music app.",
		webmidi
	),
	"native-midi": guide(
		"🎹",
		"Send MIDI through the operating system.",
		"Desktop routing to MIDI instruments and ports.",
		native
	),
	"ble-midi": guide(
		"📶",
		"Send MIDI wirelessly over Bluetooth.",
		"Playing a compatible wireless MIDI instrument.",
		bluetooth
	),
	midi2: guide(
		"🎹",
		"Send MIDI 2.0 messages to a device.",
		"Using compatible MIDI 2.0 destinations.",
		native + " A compatible MIDI 2.0 destination is required."
	),
	"midi2-native": guide(
		"🎹",
		"Send MIDI 2.0 notes and per-note controls natively.",
		"Controlling expressive MIDI 2.0 instruments.",
		native + " MIDI 2.0 features require compatible hardware and drivers."
	),
	supersonic: guide(
		"∿",
		"Generate sound with a SuperCollider-based engine.",
		"Synthesized instrument playback in the app.",
		audio + " The Supersonic engine assets must load."
	),
	wam2: guide(
		"▣",
		"Host Web Audio Module instruments.",
		"Playing a compatible browser audio plugin.",
		audio + " A compatible WAM plugin must be loaded."
	),
	wam: guide(
		"Plugin",
		"Host legacy Web Audio Module instruments.",
		"Playing Yoshimi or webDX7 from incoming MIDI notes.",
		audio + " The selected WAM engine and its assets must load."
	),
	yoshimi: guide(
		"∿",
		"Play a software synthesizer with instrument presets.",
		"Exploring a broad range of synthesized sounds.",
		audio + " The Yoshimi engine and preset assets must load."
	),
	metronome: guide(
		"⏱",
		"Turn MIDI clock signals into audible clicks.",
		"Hearing the timing pulse.",
		audio + " MIDI clock events must reach this output."
	),
	"audio-click": guide(
		"⏱",
		"Play selected click samples on bar events.",
		"An audible bar reference using sample sounds.",
		audio + " A click sample library and timing events."
	),
	aquarium: guide(
		"🐠",
		"Watch notes swim as fish in a 3D aquarium.",
		"Showing pitch, velocity and held notes to an audience or class.",
		"Incoming note events and a browser with WebGL 2. Does not produce sound by itself."
	),
	butterchurn: guide(
		"✺",
		"Visualize the audio mix with animated patterns.",
		"Live visuals that react to sound.",
		"WebGL support and an active audio mix."
	),
	ferrofluid: guide(
		"✦",
		"Simulate magnetic ferrofluid spikes driven by the live audio spectrum and touch.",
		"Interactive physics visuals you can poke, ripple, or pull with a magnet wand.",
		"An active audio mix or note stream, with multi-touch or pointer input."
	)
}

type DeviceChoice = Pick<ClassifiedChoice, "id" | "name" | "description"> &
	Partial<ClassifiedChoice>

function deviceGuidance(factory: DeviceChoice, direction: "input" | "output" | "instrument") {
	if (direction === "output" && factory.id.startsWith("faust:")) {
		return guide(
			"♫",
			factory.description,
			"Play notes from a keyboard or sequencer. Save the workspace to keep your sound settings.",
			audio + " AudioWorklet and WebAssembly on HTTPS or localhost."
		)
	}
	return (
		(direction === "input"
			? INPUT_GUIDANCE[factory.id as InputId]
			: direction === "output"
				? OUTPUT_GUIDANCE[factory.id as keyof typeof OUTPUT_GUIDANCE]
				: undefined) ??
		(factory.id.startsWith("webclap:")
			? guide(
					"",
					factory.description,
					factory.type === "engine"
						? "Playing MIDI notes through a browser instrument."
						: factory.type === "visual"
							? "Inspecting the audio mix."
							: "Shaping the audio mix with a plugin.",
					audio +
						" WebAssembly and AudioWorklet support. Native interfaces require HTTPS or localhost."
				)
			: direction !== "instrument" &&
				  !(factory.type === "engine" && factory.subtype === "instrument")
				? guide(
						"",
						factory.description,
						`Using ${factory.name} in a chain.`,
						"A compatible device and any required browser permissions."
					)
				: guide(
						"♫",
						"Turn incoming notes into instrument audio.",
						`Playing ${factory.name} in a chain${factory.category ? ` (${factory.category})` : ""}.`,
						audio + " Any instrument samples or engine assets must be available."
					))
	)
}

export function createDeviceDetails(
	factory: DeviceChoice,
	direction: "input" | "output" | "instrument"
) {
	const details = document.createElement("details")
	details.className = "device-choice-info"
	const summary = document.createElement("summary")
	summary.textContent = "Details"
	summary.setAttribute("aria-label", `Details for ${factory.name}`)
	const description = document.createElement("p")
	description.textContent = factory.description
	const requirements = document.createElement("p")
	requirements.textContent = deviceGuidance(factory, direction).requirements
	details.append(summary, description, requirements)
	if (factory.attribution) {
		const attribution = document.createElement("p")
		attribution.textContent = `${factory.attribution.author} · ${factory.attribution.license}`
		details.append(attribution)
	}
	return details
}

export function fillDeviceCard(
	button: HTMLButtonElement,
	factory: DeviceChoice,
	direction: "input" | "output" | "instrument"
) {
	const guidance = deviceGuidance(factory, direction)
	const append = (className: string, text: string) => {
		const span = document.createElement("span")
		span.className = className
		span.textContent = text
		button.appendChild(span)
		return span
	}
	button.replaceChildren()
	button.classList.add("device-choice-card")
	button.title = factory.title
		? `${factory.title}: ${factory.description}`
		: elementDescription(direction, factory.id, factory.name, factory.description)
	const icon = document.createElement("span")
	icon.className = "item-icon element-icon"
	icon.style.maskImage = `url("${elementIcon(direction, factory.id)}")`
	icon.setAttribute("aria-hidden", "true")
	icon.title = button.title
	button.appendChild(icon)
	appendDevicePreview(direction, factory.id, icon)
	append("item-name", factory.name)
	button.dataset.search = [
		factory.name,
		factory.title,
		factory.description,
		factory.type,
		factory.subtype,
		factory.category,
		factory.attribution?.author,
		factory.attribution?.license,
		guidance.usedFor,
		guidance.usefulFor,
		guidance.requirements
	]
		.join(" ")
		.toLowerCase()
}