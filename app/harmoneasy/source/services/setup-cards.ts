import { EVENT_CHECKED_CHANGE } from "audiobus/events/event-constants"
import { gadgetCheckbox } from "audiobus/io/device-controls"
import { gadgetRadio } from "../../../../packages/control-surface/src/gadgets"

function make<T extends HTMLElement>(tag: string, className?: string, text?: string): T {
	const node = document.createElement(tag) as T
	if (className) {
		node.className = className
	}
	if (text !== undefined) {
		node.textContent = text
	}
	return node
}

export interface PictureChoice {
	id: string
	label: string
	hint: string
	/** A picture shown large on the card; decorative, since the label says the same. */
	emoji: string
}

function picture(item: PictureChoice) {
	const emoji = make("span", "wizard-card-picture", item.emoji)
	emoji.setAttribute("aria-hidden", "true")
	const text = make("span", "wizard-card-text")
	text.append(
		make("strong", "wizard-card-title", item.label),
		make("small", "wizard-card-hint", item.hint)
	)
	return [emoji, text]
}

/**
 * One big picture card per choice, built on an accessible-gadgets radio group (from the
 * control-surface package, which owns the radio markup and loads the component).
 */
export function radioCards(
	question: string,
	items: readonly PictureChoice[],
	selected: string,
	change: (id: string) => void
) {
	const radio = gadgetRadio(
		question,
		items.map(({ id, label }) => ({ name: label, value: id })),
		selected,
		change
	)
	radio.group.classList.add("wizard-cards")
	radio.host.querySelector("legend")?.classList.add("sr-only")
	radio.host.querySelector("[data-feedback]")?.classList.add("sr-only")
	for (const label of radio.group.querySelectorAll<HTMLElement>("label")) {
		const control = label.querySelector("ui-radio")!
		const item = items.find(({ id }) => id === control.getAttribute("value"))!
		control.setAttribute("aria-label", item.label)
		label.classList.add("wizard-card")
		label.dataset.choice = item.id
		label.replaceChildren(control, ...picture(item))
	}
	return radio
}

/** A picture card that ticks on and off, built on an accessible-gadgets checkbox. */
export function checkCard(
	item: PictureChoice,
	checked: boolean,
	change: (checked: boolean) => void
) {
	const choice = gadgetCheckbox(item.label, checked)
	const label = choice.host.querySelector("label")!
	label.classList.add("wizard-card")
	label.dataset.choice = item.id
	const caption = label.querySelector("span:not(.wizard-card-picture)")!
	caption.className = "wizard-card-title"
	const [emoji, text] = picture(item)
	text.removeChild(text.firstElementChild!)
	label.prepend(emoji)
	const found = make("small", "wizard-card-found")
	found.hidden = true
	// Title and hint sit together beside the picture.
	const words = make("span", "wizard-card-text")
	words.append(caption, text.firstElementChild!, found)
	label.append(words)
	choice.control.addEventListener(EVENT_CHECKED_CHANGE, (event) =>
		change(Boolean((event as CustomEvent<{ value: boolean }>).detail?.value))
	)
	return {
		host: choice.host,
		control: choice.control,
		set: (on: boolean) => {
			// Before the component upgrades, the attribute is what it reads on connection.
			if (customElements.get("ui-checkbox")) {
				choice.control.checked = on
			}
			choice.control.toggleAttribute("default-checked", on)
		},
		found: (name: string | undefined) => {
			found.hidden = !name
			found.textContent = name ? `Found: ${name}` : ""
		}
	}
}