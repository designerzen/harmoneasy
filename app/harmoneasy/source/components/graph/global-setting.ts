import { gadgetSwitch } from "audiobus/io/device-controls"
import { announceLive } from "../../libs/dialog-utils"
import { openNodeSettings, type NodeMenuAction } from "./node-menu"
import { element } from "./dom"

export const GLOBAL_HINT =
	"Global adds it to every chain, including chains created later, so it affects all routes."
const GLOBAL_OFF_HINT = "Turning global off keeps it in this chain only."

/** The accessible-gadgets switch that marks a device or transformer as global. */
export function createGlobalSwitch(
	checked: boolean,
	onChange: (global: boolean) => void,
	{ label = "Global", hint = GLOBAL_HINT }: { label?: string; hint?: string } = {}
) {
	const host = element("div", "global-setting")
	const toggle = gadgetSwitch(label, checked, onChange)
	const description = element("p", "global-setting-hint", hint)
	description.id = `global-hint-${crypto.randomUUID()}`
	toggle.control.setAttribute("aria-describedby", description.id)
	host.append(toggle.host, description)
	return { element: host, control: toggle.control }
}

/** Node ☰ menu action opening the global setting of a device or transformer. */
export function globalMenuAction(
	name: string,
	global: boolean,
	setGlobal: (global: boolean) => void
): NodeMenuAction {
	return {
		label: `Global: ${global ? "On" : "Off"}`,
		icon: "Global",
		run() {
			let current = global
			const setting = createGlobalSwitch(
				global,
				(next) => {
					if (next === current) {
						return
					}
					try {
						setGlobal(next)
						current = next
						announceLive(
							next
								? `${name} added to every chain.`
								: `${name} is now in this chain only.`
						)
					} catch (error) {
						setting.control.checked = current
						announceLive(`Could not change ${name}: ${String(error)}`, "assertive")
					}
				},
				{ label: "Add to all chains", hint: `${GLOBAL_HINT} ${GLOBAL_OFF_HINT}` }
			)
			openNodeSettings(`${name}: global`, setting.element)
		}
	}
}