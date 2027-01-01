import { describe, expect, it, vi } from "vitest"
import {
	buildStrumStrings,
	createHeadStrumState,
	createPhotosynthInputClass,
	evaluateHeadStrum,
	evaluateMouthCurve,
	expandMusicEvent,
	EyeInstrumentGesture,
	getLipVolume,
	getMusicalDetailsFromEmoji,
	HARMONY_MODE_GLOBAL_KEY,
	HeadPoseTracker,
	OneEuroFilter,
	PersonMotion,
	planPersonPerformance,
	PredictionMatcher,
	serialiseMouthCurve,
	solveHeadPose,
	STATE_INSTRUMENT_ATTACK,
	toInputCommandFields
} from "../src/index.js"

describe("PhotoSYNTH SDK parity modules", () => {
	it("solves 3D head pose and calibrates neutral pose via HeadPoseTracker + OneEuroFilter", () => {
		const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
		const pose = solveHeadPose({ matrix: identity })
		expect(pose.source).toBe("matrix")
		expect(pose.yaw).toBeCloseTo(0, 5)

		const filter = new OneEuroFilter()
		expect(filter.filter(0.5, 0)).toBeCloseTo(0.5, 5)
		expect(filter.filter(0.6, 16)).toBeGreaterThan(0.5)

		const tracker = new HeadPoseTracker()
		expect(tracker.calibrate({ yaw: 0.2, pitch: -0.1, roll: 0.1 })).toBe(true)
		expect(tracker.isCalibrated).toBe(true)
		const out = tracker.update({ yaw: 0.2, pitch: -0.1, roll: 0.1, time: 16 }, 16, {
			filter: false
		})
		expect(out?.yaw).toBeCloseTo(0, 5)
		expect(out?.pitch).toBeCloseTo(0, 5)
	})

	it("evaluates lip dynamics curves, PersonMotion kinematics, and EyeInstrumentGesture", () => {
		expect(serialiseMouthCurve("linear")).toBe("c0x0_100x100")
		expect(evaluateMouthCurve("linear", 0.5)).toBeCloseTo(0.5, 5)
		expect(getLipVolume(0.8, { mouthDynamics: "linear", mouthCutOff: 0.06 })).toBeGreaterThan(0.5)

		const motion = new PersonMotion()
		motion.update(
			{ time: 1, yaw: 0, pitch: 0, roll: 0, box: { xMin: 0.2, xMax: 0.6, yMin: 0.2, yMax: 0.6 } },
			100
		)
		motion.update(
			{ time: 2, yaw: 0.2, pitch: 0.1, roll: 0, box: { xMin: 0.25, xMax: 0.65, yMin: 0.2, yMax: 0.6 } },
			150
		)
		expect(motion.tracked).toBe(true)
		expect(motion.yaw.speed).toBeGreaterThan(0)

		const gesture = new EyeInstrumentGesture({ openMs: 100, minHoldMs: 200, holdBars: 0.1 })
		expect(gesture.update({ time: 1, leftEyeClosed: false, rightEyeClosed: false }, 0, 200)).toBeNull()
		expect(gesture.update({ time: 2, leftEyeClosed: false, rightEyeClosed: false }, 150, 200)).toBeNull()
		expect(gesture.update({ time: 3, leftEyeClosed: true, rightEyeClosed: false }, 200, 200)).toBeNull()
		expect(gesture.update({ time: 4, leftEyeClosed: true, rightEyeClosed: false }, 450, 200)).toBe("previous")
	})

	it("maps emojis to emotional chords, strums head-nod strings, and plans/expands performance events", () => {
		const happyChord = getMusicalDetailsFromEmoji(60, "😃")
		expect(happyChord.length).toBe(4)
		expect(happyChord[0]?.noteNumber).toBe(60)

		const keyChord = getMusicalDetailsFromEmoji(61, "😀", true, {
			harmonyMode: HARMONY_MODE_GLOBAL_KEY,
			tonic: 0,
			keyScale: "MAJOR_SCALE"
		})
		expect(keyChord.every((n) => [0, 2, 4, 5, 7, 9, 11].includes(n.pitchClass))).toBe(true)

		const strings = buildStrumStrings({ rootNoteNumber: 48, emoticon: "🙂", stringCount: 6 })
		expect(strings).toHaveLength(6)
		const state = createHeadStrumState()
		evaluateHeadStrum({ prediction: { pitch: -0.9 }, time: 0, state })
		const sweep = evaluateHeadStrum({ prediction: { pitch: 0.9 }, time: 100, state })
		expect(sweep.events.length).toBeGreaterThan(0)

		const person = {
			id: "p1",
			playerNumber: 0,
			options: { channel: 1 },
			noteVelocity: 0.8,
			noteNumber: 60,
			lastNoteNumber: -1,
			state: STATE_INSTRUMENT_ATTACK,
			playingEmoticon: "🙂",
			activeNotes: new Map()
		}
		const plan = planPersonPerformance(person, { chord: true, time: 1000 })
		const chordOn = plan.events.find((e) => e.type === "chordOn")
		expect(chordOn).toBeDefined()
		const expanded = expandMusicEvent(chordOn!)
		expect(expanded.length).toBeGreaterThanOrEqual(3)
		expect(expanded.every((e) => e.type === "noteOn")).toBe(true)
	})

	it("tracks multi-person face predictions cleanly in PredictionMatcher and adapts to audiobus AbstractInput", () => {
		const matcher = new PredictionMatcher()
		const people = [{ id: "p1" }, { id: "p2" }]
		const frame1 = matcher.matchPredictionsToPeople(
			[
				{ box: { xMin: 0.1, xMax: 0.3, yMin: 0.2, yMax: 0.5 } },
				{ box: { xMin: 0.6, xMax: 0.8, yMin: 0.2, yMax: 0.5 } }
			],
			people,
			{ now: 100 }
		)
		expect(frame1).toHaveLength(2)
		const frame2 = matcher.matchPredictionsToPeople(
			[
				{ box: { xMin: 0.61, xMax: 0.81, yMin: 0.2, yMax: 0.5 } },
				{ box: { xMin: 0.11, xMax: 0.31, yMin: 0.2, yMax: 0.5 } }
			],
			people,
			{ now: 132 }
		)
		expect(frame2.find((m) => m.predictionIndex === 0)?.personIndex).toBe(1)
		expect(frame2.find((m) => m.predictionIndex === 1)?.personIndex).toBe(0)

		const fields = toInputCommandFields(
			{ type: "noteOn", source: "p1", performer: 0, channel: 1, time: 2000, note: 60, velocity: 0.5 },
			"input-1"
		)
		expect(fields.number).toBe(60)
		expect(fields.time).toBe(2)

		const dispatched: unknown[] = []
		class FakeAbstractInput extends EventTarget {
			uuid = "uuid-1"
			now = 0
			isConnected = false
			options: Record<string, unknown>
			constructor(options: Record<string, unknown> = {}) {
				super()
				this.options = options
			}
			dispatch(cmd: unknown) {
				dispatched.push(cmd)
			}
			setAsConnected() {
				this.isConnected = true
			}
			setAsDisconnected() {
				this.isConnected = false
			}
		}

		let musicHandler: ((event: any) => void) | null = null
		const fakeRuntime = Object.assign(new EventTarget(), {
			state: "idle",
			options: { externalClock: false },
			now: () => 1000,
			onMusic: (fn: (event: any) => void) => {
				musicHandler = fn
				return () => {
					musicHandler = null
				}
			},
			start: vi.fn(async () => {}),
			stop: vi.fn(),
			release: vi.fn(),
			tick: vi.fn(),
			dispose: vi.fn(),
			exportConfiguration: () => ({}),
			restoreConfiguration: vi.fn()
		})

		const InputPhotosynth = createPhotosynthInputClass({
			AbstractInput: FakeAbstractInput,
			musicalCommand: (f) => f
		})
		const input = new InputPhotosynth({ runtime: fakeRuntime })
		musicHandler?.({
			type: "chordOn",
			source: "p1",
			performer: 0,
			channel: 1,
			time: 1000,
			velocity: 0.8,
			notes: [60, 64, 67]
		})
		expect(dispatched).toHaveLength(3)
		input.destroy()
	})
})
