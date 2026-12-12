import type { PresetSetup, TransformerPreset } from "audiobus/io/preset-library"
import { recordPresetPlay } from "./preset-usage"
import {
	EVENT_CANCEL,
	EVENT_CLICK,
	EVENT_CLOSE,
	EVENT_INPUT
} from "audiobus/events/event-constants"
import { browserAI } from "audiobus/io/browser-ai"
import { createActionButton } from "audiobus/io/action-button"
import { gadgetInput, gadgetSelect, gadgetSwitch } from "audiobus/io/device-controls"
import { createPresetArtwork } from "../components/graph/PresetArtwork"
import { presetSetup } from "../components/graph/preset-catalogue"
import { createPushToTalk } from "../libs/push-to-talk"
import { listSpeechRecognisers, type SpeechRecogniser } from "../libs/speech-recognisers"
import type { AccessProfile } from "./access-profile"
import { createDeviceDetector, type DetectedDevice } from "./device-detector"
import { PUBLISHED_PRESETS } from "./preset-files"
import type { PresetAudience, PresetDevice } from "./preset-audience"
import { interpretSetupWithAI } from "./setup-language"
import { interpretSetupDescription, type SetupInterpretation } from "./setup-interpreter"
import {
	applyFeedback,
	designSetup,
	WIZARD_FEEDBACK,
	WIZARD_PACES,
	type WizardAnswers
} from "./setup-designer"
import { setupSurfaces } from "./preset-instruments"
import { checkCard, radioCards } from "./setup-cards"
import {
	accessForPeople,
	ACCESS_TOGGLES,
	cardForKind,
	DEFAULT_PEOPLE,
	DEVICE_CARDS,
	PLAYER_GROUPS,
	presetDevices,
	rankPresets,
	WHO_PLAYS,
	type AccessToggleId,
	type DeviceCardId,
	type PlayerGroupId,
	type RankedPreset,
	type SensoryPreset,
	type WhoPlaysId,
	type WizardPeople
} from "./setup-people"

type Screen = "group" | "who" | "devices" | "results"
const SCREENS: readonly Screen[] = ["group", "who", "devices", "results"]
const PAGE_SIZE = 3

const TITLES: Record<Screen, string> = {
	group: "How many people are playing?",
	who: "Who is playing?",
	devices: "What will you play with?",
	results: "Here is some music to try"
}
const DEVICE_NAMES: Record<PresetDevice, string> = {
	screen: "the screen",
	"computer-keyboard": "the computer keyboard",
	midi: "a music keyboard",
	"bluetooth-midi": "a Bluetooth keyboard",
	gamepad: "a game controller",
	microphone: "a microphone",
	camera: "a camera",
	switch: "a big button",
	"stream-deck": "a button pad",
	"phone-motion": "a phone",
	vibration: "something that buzzes"
}

interface Candidate {
	preset: TransformerPreset
	audience?: PresetAudience
}
const candidates = (): Candidate[] =>
	PUBLISHED_PRESETS.map(({ preset, page }) => ({ preset, audience: page.catalogue?.audience }))

function playersLabel(players: NonNullable<PresetAudience["players"]>) {
	const { min, max } = players
	if (max >= 8) {
		return min <= 1 ? "Any number can play" : `${min} or more people`
	}
	return min === max ? (min === 1 ? "1 person" : `${min} people`) : `${min}–${max} people`
}

const el = <T extends HTMLElement>(tag: string, className?: string, text?: string) => {
	const node = document.createElement(tag) as T
	if (className) {
		node.className = className
	}
	if (text !== undefined) {
		node.textContent = text
	}
	return node
}

export function createSetupWizard(
	trigger: HTMLButtonElement,
	onStart: (setup: PresetSetup) => void,
	options?: {
		onCalibrate?: () => void
		/** Told which comfort settings suit the players, just before the music starts. */
		onAccess?: (profile: AccessProfile, sensory: SensoryPreset) => void
	}
) {
	const dialog = document.createElement("dialog")
	dialog.id = "setup-wizard"
	dialog.setAttribute("aria-labelledby", "setup-wizard-title")
	dialog.innerHTML = `<header><h2 id="setup-wizard-title">Let's find your music</h2><button type="button" class="tertiary close-icon" aria-label="Close"></button></header>
		<div class="wizard-body"><p class="wizard-progress sr-only" role="status"></p><ol class="wizard-dots" aria-label="Your progress"></ol><section class="wizard-question" aria-labelledby="wizard-question-title"></section><p class="wizard-status" role="status" aria-live="polite"></p></div>
		<footer></footer>`
	document.body.append(dialog)
	const question = dialog.querySelector<HTMLElement>(".wizard-question")!
	const progress = dialog.querySelector<HTMLElement>(".wizard-progress")!
	const dots = dialog.querySelector<HTMLOListElement>(".wizard-dots")!
	const status = dialog.querySelector<HTMLElement>(".wizard-status")!
	const footer = dialog.querySelector("footer")!
	const backControl = createActionButton("Back")
	const nextControl = createActionButton("Next")
	backControl.button.dataset.back = ""
	backControl.button.className = "secondary"
	nextControl.button.dataset.next = ""
	nextControl.button.className = "primary"
	footer.append(backControl.host, nextControl.host)
	const back = backControl.button
	const next = nextControl.button

	let people: WizardPeople = structuredClone(DEFAULT_PEOPLE)
	let screen: Screen = "group"
	let shown = PAGE_SIZE
	let tune: { feedback: WizardAnswers["feedback"]; pace: WizardAnswers["pace"] } = {
		feedback: "sound",
		pace: "suggested"
	}
	let description = ""
	let described: { setup: PresetSetup; interpretation: SetupInterpretation } | undefined
	let optionsOpen = false
	let request: AbortController | undefined
	let speech: ReturnType<typeof createPushToTalk> | undefined
	let speechOptions: Promise<SpeechRecogniser[]> | undefined
	let detector: ReturnType<typeof createDeviceDetector> | undefined
	let found: readonly DetectedDevice[] = []
	// Cards the player ticked or unticked themselves are never changed by what is plugged in.
	let touched = new Set<DeviceCardId>()
	let autoTicked = new Set<DeviceCardId>()
	let cards = new Map<DeviceCardId, ReturnType<typeof checkCard>>()
	let foundLine: HTMLElement | undefined

	const stopDetector = () => {
		detector?.stop()
		detector = undefined
	}
	const cancelRequest = () => {
		speech?.abort()
		request?.abort()
		request = undefined
	}

	// --- Answers -----------------------------------------------------------------------------

	const setDevice = (id: DeviceCardId, on: boolean) => {
		const has = people.devices.includes(id)
		if (on !== has) {
			people = {
				...people,
				devices: on ? [...people.devices, id] : people.devices.filter((item) => item !== id)
			}
		}
		cards.get(id)?.set(on)
	}
	const chooseDevice = (id: DeviceCardId, on: boolean) => {
		touched.add(id)
		autoTicked.delete(id)
		setDevice(id, on)
	}
	/** Plugged-in things tick their card, and unplugging them unticks it, unless the player chose. */
	const autoDevice = (id: DeviceCardId, on: boolean) => {
		if (touched.has(id)) {
			return
		}
		if (on) {
			autoTicked.add(id)
			setDevice(id, true)
		} else if (autoTicked.delete(id)) {
			setDevice(id, false)
		}
	}
	const setToggle = (id: AccessToggleId, on: boolean) => {
		const has = people.toggles.includes(id)
		if (on !== has) {
			people = {
				...people,
				toggles: on ? [...people.toggles, id] : people.toggles.filter((item) => item !== id)
			}
		}
		if (id === "one-switch") {
			autoDevice("switch", on)
		}
	}

	// --- Screens -----------------------------------------------------------------------------

	const showGroup = () => {
		const choice = radioCards(
			TITLES.group,
			PLAYER_GROUPS,
			people.group,
			(id) => (people = { ...people, group: id as PlayerGroupId })
		)
		question.append(choice.host)
	}

	const showWho = () => {
		const access = el("fieldset", "wizard-access")
		access.hidden = people.who !== "needs-help"
		const legend = el("legend", undefined, "What would help? Switch on anything that fits.")
		const list = el("div", "wizard-toggles")
		for (const toggle of ACCESS_TOGGLES) {
			const control = gadgetSwitch(toggle.label, people.toggles.includes(toggle.id), (on) =>
				setToggle(toggle.id, on)
			)
			control.host.dataset.toggle = toggle.id
			list.append(control.host)
		}
		access.append(legend, list)
		const choice = radioCards(TITLES.who, WHO_PLAYS, people.who, (id) => {
			people = { ...people, who: id as WhoPlaysId }
			access.hidden = id !== "needs-help"
		})
		question.append(choice.host, access)
	}

	const foundLabel = () =>
		found.length
			? `Found: ${found.map(({ name }) => name).join(", ")}. You can also play on the screen.`
			: "You can play on the screen."
	const showFound = () => {
		if (foundLine) {
			foundLine.textContent = foundLabel()
		}
	}
	const onDevices = (devices: readonly DetectedDevice[]) => {
		found = devices
		for (const card of DEVICE_CARDS) {
			if (card.id === "screen" || card.id === "bluetooth" || card.id === "switch") {
				continue
			}
			const names = devices
				.filter(({ kind }) => cardForKind(kind) === card.id)
				.map(({ name }) => name)
			autoDevice(card.id, names.length > 0)
			cards.get(card.id)?.found(names.join(", ") || undefined)
		}
		showFound()
	}
	const showDevices = () => {
		cards = new Map()
		const grid = el("div", "wizard-cards wizard-device-cards")
		const screenCard = el("div", "wizard-card wizard-card-static")
		const screenPicture = el("span", "wizard-card-picture", "👆")
		screenPicture.setAttribute("aria-hidden", "true")
		const screenText = el("span", "wizard-card-text")
		screenText.append(
			el("strong", "wizard-card-title", "The screen"),
			el("small", "wizard-card-hint", "Always ready. Just tap.")
		)
		screenCard.append(screenPicture, screenText)
		grid.append(screenCard)
		for (const card of DEVICE_CARDS) {
			if (card.id === "screen") {
				continue
			}
			const control = checkCard(card, people.devices.includes(card.id), (on) =>
				chooseDevice(card.id, on)
			)
			cards.set(card.id, control)
			grid.append(control.host)
		}
		foundLine = el("p", "wizard-found")
		foundLine.setAttribute("role", "status")
		foundLine.setAttribute("aria-live", "polite")
		question.append(grid, foundLine)
		showFound()
		stopDetector()
		detector = createDeviceDetector({ onChange: onDevices, onActive: () => {} })
		onDevices(detector.devices())
	}

	const badge = (list: HTMLElement, text: string) => list.append(el("li", undefined, text))
	const resultCard = ({ entry }: RankedPreset<Candidate>) => {
		const { preset, audience } = entry
		const item = el("li", "wizard-result")
		const article = el("article")
		const heading = el("h4", undefined, preset.name)
		heading.id = `wizard-result-${crypto.randomUUID()}`
		article.setAttribute("aria-labelledby", heading.id)
		const picture = el("div", "wizard-result-art")
		picture.append(createPresetArtwork({ preset }))
		const badges = el("ul", "wizard-badges")
		badges.setAttribute("aria-label", "Who and what it is for")
		if (audience?.players) {
			badge(badges, playersLabel(audience.players))
		}
		const needs: PresetDevice[] = (audience?.requires ?? []).filter(
			(device) => device !== "screen"
		)
		badge(
			badges,
			needs.length
				? `Uses ${needs.map((device) => DEVICE_NAMES[device]).join(" and ")}`
				: "Plays on the screen"
		)
		const chosen = presetDevices(people.devices)
		for (const device of (audience?.worksWith ?? []).filter(
			(device) => chosen.includes(device) && !needs.includes(device)
		)) {
			badge(badges, `Works with ${DEVICE_NAMES[device]}`)
		}
		const play = createActionButton("Play")
		play.host.classList.add("wizard-play")
		play.button.className = "primary"
		play.button.setAttribute("aria-label", `Play ${preset.name}`)
		play.button.addEventListener(EVENT_CLICK, () => playPreset(preset))
		article.append(
			picture,
			heading,
			el("p", "wizard-blurb", audience?.blurb ?? preset.description),
			badges,
			play.host
		)
		item.append(article)
		return item
	}

	const showResults = () => {
		const ranked = rankPresets(candidates(), people)
		const intro = el(
			"p",
			"wizard-lead",
			ranked.length
				? "These fit best. Press Play to start."
				: "Nothing matched yet. Try changing what you play with."
		)
		const list = el("ol", "wizard-results")
		list.setAttribute("aria-label", "Music for you")
		const more = createActionButton("Show me more")
		more.button.className = "secondary"
		more.button.dataset.more = ""
		more.host.classList.add("wizard-more")
		const fill = () => {
			list.replaceChildren(...ranked.slice(0, shown).map(resultCard))
			more.host.hidden = shown >= ranked.length
		}
		more.button.addEventListener(EVENT_CLICK, () => {
			const first = shown
			shown += PAGE_SIZE
			fill()
			status.textContent = `Showing ${Math.min(shown, ranked.length)} of ${ranked.length}.`
			list.children[first]?.querySelector<HTMLElement>("button")?.focus()
		})
		fill()
		question.append(intro, list, more.host, moreOptions())
	}

	// --- More options: describe it, speed and note display ------------------------------------

	const moreOptions = () => {
		const wrapper = el("div", "wizard-more-options")
		const toggle = createActionButton("More options")
		toggle.button.className = "tertiary wizard-link"
		toggle.button.setAttribute("aria-expanded", String(optionsOpen))
		const panel = el("section", "wizard-options")
		panel.id = "wizard-more-options"
		panel.hidden = !optionsOpen
		toggle.button.setAttribute("aria-controls", panel.id)
		toggle.button.addEventListener(EVENT_CLICK, () => {
			optionsOpen = !optionsOpen
			panel.hidden = !optionsOpen
			toggle.button.setAttribute("aria-expanded", String(optionsOpen))
		})

		const field = gadgetInput("Describe it in your own words")
		field.control.maxLength = 2000
		field.control.placeholder = "For example: slow one-finger chords"
		field.control.value = description
		field.control.addEventListener(EVENT_INPUT, () => {
			description = field.control.value
		})
		const outcome = el("div", "wizard-described")
		outcome.setAttribute("aria-live", "polite")
		const speak = createActionButton("Hold to speak")
		speak.button.className = "secondary"
		speak.host.hidden = true
		let recognisers: SpeechRecogniser[] = []
		let typed = ""
		speech = createPushToTalk(speak.button, {
			recogniser: () => recognisers[0],
			onStart: () => {
				typed = field.control.value.trim()
			},
			onText: (text) => {
				field.control.value = typed ? `${typed} ${text}` : text
				description = field.control.value
			},
			onStatus: (message) => {
				status.textContent = message
			}
		})
		// Probing on-device speech can crash some Chrome builds, so wait until someone opens the panel.
		const loadRecognisers = () => {
			speechOptions ??= listSpeechRecognisers()
			void speechOptions.then((list) => {
				if (speak.host.isConnected && list.length) {
					recognisers = list
					speak.host.hidden = false
				}
			})
		}
		if (optionsOpen) {
			loadRecognisers()
		}
		toggle.button.addEventListener(EVENT_CLICK, () => {
			if (optionsOpen) {
				loadRecognisers()
			}
		})
		const build = createActionButton("Find it")
		build.button.className = "secondary"
		build.button.dataset.describe = ""
		const stop = createActionButton("Stop")
		stop.button.className = "tertiary"
		stop.host.hidden = true
		const showDescribed = (interpretation: SetupInterpretation) => {
			const { setup } = designSetup(interpretation.answers)
			described = { setup, interpretation }
			const play = createActionButton("Play")
			play.host.classList.add("wizard-play")
			play.button.className = "primary"
			play.button.setAttribute("aria-label", `Play ${setup.name}`)
			play.button.addEventListener(EVENT_CLICK, () => startWith(setup))
			outcome.replaceChildren(
				el("h4", undefined, setup.name),
				el("p", undefined, interpretation.summary ?? setup.description),
				play.host
			)
		}
		const unmatched =
			"That did not match any music. Try saying what you want to do, a style such as jazz, or what you will play with."
		stop.button.addEventListener(EVENT_CLICK, () => {
			cancelRequest()
			stop.host.hidden = true
			build.button.disabled = false
			status.textContent = "Stopped."
		})
		build.button.addEventListener(EVENT_CLICK, async () => {
			if (!description.trim()) {
				status.textContent = "Please say or type what you would like to play."
				field.control.focus()
				return
			}
			cancelRequest()
			outcome.replaceChildren()
			described = undefined
			const local = interpretSetupDescription(description)
			if (!browserAI()) {
				if (local.matched) {
					showDescribed(local)
				} else {
					status.textContent = unmatched
				}
				return
			}
			const controller = new AbortController()
			request = controller
			build.button.disabled = true
			stop.host.hidden = false
			try {
				const result = await interpretSetupWithAI(
					description,
					local,
					controller.signal,
					(message) => {
						if (!controller.signal.aborted) {
							status.textContent = message
						}
					}
				)
				if (!controller.signal.aborted && dialog.open) {
					showDescribed(result)
				}
			} catch (error) {
				if (controller.signal.aborted || !dialog.open) {
					return
				}
				if (local.matched) {
					showDescribed(local)
				} else {
					status.textContent =
						`${error instanceof Error ? error.message : ""} ${unmatched}`.trim()
				}
			} finally {
				if (request === controller) {
					request = undefined
					build.button.disabled = false
					stop.host.hidden = true
				}
			}
		})
		const actions = el("div", "wizard-describe-actions")
		actions.append(speak.host, build.host, stop.host)

		const pace = gadgetSelect(
			"How fast?",
			WIZARD_PACES.map(({ id, label }) => ({ name: label, value: id })),
			tune.pace,
			(value) => (tune = { ...tune, pace: value as WizardAnswers["pace"] })
		)
		const feedback = gadgetSelect(
			"How should the notes show?",
			WIZARD_FEEDBACK.map(({ id, label }) => ({ name: label, value: id })),
			tune.feedback,
			(value) => (tune = { ...tune, feedback: value as WizardAnswers["feedback"] })
		)
		const tuning = el("div", "wizard-tuning")
		tuning.append(pace.host, feedback.host)
		panel.append(field.host, actions, outcome, tuning)
		if (described) {
			showDescribed(described.interpretation)
		}
		if (options?.onCalibrate) {
			const calibrate = createActionButton("Set up buttons, switches and timing…")
			calibrate.button.className = "secondary"
			calibrate.button.dataset.wizardCalibrate = ""
			calibrate.button.addEventListener(EVENT_CLICK, () => {
				close()
				options.onCalibrate?.()
			})
			panel.append(calibrate.host)
		}
		wrapper.append(toggle.host, panel)
		return wrapper
	}

	// --- Starting ----------------------------------------------------------------------------

	const startWith = (setup: PresetSetup) => {
		const access = accessForPeople(people)
		close()
		if (access.profile) {
			options?.onAccess?.(access.profile, access.sensory)
		}
		onStart(setup)
	}
	const playPreset = (preset: TransformerPreset) => {
		recordPresetPlay(preset.id)
		const setup = presetSetup(preset)
		if (tune.feedback !== "sound") {
			applyFeedback(setup, tune.feedback)
			// Removed instruments must not leave controls connected to them.
			setup.chains.forEach((chain) => {
				delete chain.options.controlSurfaces
				delete chain.options.mainSurfaceId
			})
			setupSurfaces(setup)
		}
		if (tune.pace !== "suggested") {
			setup.clock ??= { bpm: 110, swing: 0, divisions: 24, bars: 4 }
			setup.clock.bpm = { slow: 75, medium: 110, fast: 150 }[tune.pace]
		}
		startWith(setup)
	}

	// --- Frame -------------------------------------------------------------------------------

	const render = () => {
		const index = SCREENS.indexOf(screen)
		speech?.abort()
		speech = undefined
		if (screen !== "devices") {
			stopDetector()
			foundLine = undefined
		}
		question.replaceChildren()
		status.textContent = ""
		progress.textContent = `Step ${index + 1} of ${SCREENS.length}: ${TITLES[screen]}`
		dots.replaceChildren(
			...SCREENS.map((_, dot) => {
				const item = el("li")
				item.dataset.state =
					dot < index ? "complete" : dot === index ? "current" : "upcoming"
				if (dot === index) {
					item.setAttribute("aria-current", "step")
				}
				return item
			})
		)
		backControl.host.hidden = screen === "group"
		nextControl.host.hidden = screen === "results"
		next.textContent = screen === "devices" ? "Show me music" : "Next"
		const heading = el("h3", undefined, TITLES[screen])
		heading.id = "wizard-question-title"
		heading.tabIndex = -1
		question.append(heading)
		if (screen === "group") {
			showGroup()
		} else if (screen === "who") {
			showWho()
		} else if (screen === "devices") {
			showDevices()
		} else {
			showResults()
		}
		heading.focus()
	}
	const go = (to: Screen) => {
		cancelRequest()
		screen = to
		shown = PAGE_SIZE
		render()
	}
	const close = () => {
		cancelRequest()
		stopDetector()
		dialog.close()
	}
	dialog.querySelector("header button")!.addEventListener(EVENT_CLICK, close)
	dialog.addEventListener(EVENT_CANCEL, cancelRequest)
	dialog.addEventListener(EVENT_CLOSE, () => {
		cancelRequest()
		stopDetector()
	})
	back.addEventListener(EVENT_CLICK, () => go(SCREENS[SCREENS.indexOf(screen) - 1]))
	next.addEventListener(EVENT_CLICK, () => go(SCREENS[SCREENS.indexOf(screen) + 1]))
	const open = () => {
		// A browser speech pack may have finished installing since the wizard was last open.
		speechOptions = undefined
		people = structuredClone(DEFAULT_PEOPLE)
		touched = new Set()
		autoTicked = new Set()
		found = []
		tune = { feedback: "sound", pace: "suggested" }
		description = ""
		described = undefined
		optionsOpen = false
		go("group")
		dialog.showModal()
	}
	trigger.addEventListener(EVENT_CLICK, open)
	return {
		element: dialog,
		destroy: () => {
			cancelRequest()
			stopDetector()
			trigger.removeEventListener(EVENT_CLICK, open)
			dialog.remove()
		}
	}
}