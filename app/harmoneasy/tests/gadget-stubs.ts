/**
 * happy-dom has no `attachInternals`, so the real accessible-gadgets cannot be defined there.
 * These stand in for the ones under test, with the surface the app relies on: a numeric `value` and
 * `input` events for ag-slider and ag-dial, a silent `value` for ui-select and ui-segmented-control,
 * and a silent `checked` with `checkedchange` on click for ui-checkbox.
 */
const number = (element: HTMLElement, name: string, fallback: number) => {
	const value = Number(element.getAttribute(name) ?? fallback)
	return Number.isFinite(value) ? value : fallback
}

export function defineGadgetStubs(): void {
	for (const tag of ["ag-slider", "ag-dial"]) {
		if (customElements.get(tag)) {
			continue
		}
		customElements.define(
			tag,
			class extends HTMLElement {
				get min() {
					return number(this, "min", 0)
				}
				get max() {
					return number(this, "max", 100)
				}
				get step() {
					const step = number(this, "step", 1)
					return step > 0 ? step : 1
				}
				get units() {
					return this.getAttribute("units") ?? ""
				}
				get value() {
					return number(this, "value", 50)
				}
				set value(next: number) {
					if (!Number.isFinite(next)) {
						return
					}
					const { min, max, step } = this
					const settled = Math.min(
						max,
						Math.max(
							min,
							Number((min + Math.round((next - min) / step) * step).toFixed(10))
						)
					)
					// Like the real slider and a native range, a write from code fires no event.
					this.setAttribute("value", String(settled))
				}
				get disabled() {
					return this.hasAttribute("disabled")
				}
				set disabled(next: boolean) {
					this.toggleAttribute("disabled", next)
				}
			}
		)
	}
	for (const tag of ["ui-select", "ui-segmented-control"]) {
		if (customElements.get(tag)) {
			continue
		}
		customElements.define(
			tag,
			class extends HTMLElement {
				private chosen?: string
				get value(): string {
					return (
						this.chosen ??
						this.getAttribute("default-value") ??
						this.querySelector("ui-select-item")?.getAttribute("value") ??
						""
					)
				}
				// Writing the value is silent, like a native field's; a person's choice fires valuechange.
				set value(next: string) {
					this.chosen = next
				}
			}
		)
	}
	if (!customElements.get("ui-checkbox")) {
		customElements.define(
			"ui-checkbox",
			class extends HTMLElement {
				private state?: boolean
				get checked(): boolean {
					return this.state ?? this.hasAttribute("default-checked")
				}
				set checked(next: boolean) {
					this.state = next
				}
				click() {
					if (this.hasAttribute("disabled")) {
						return
					}
					this.state = !this.checked
					this.dispatchEvent(
						new CustomEvent("checkedchange", { detail: { value: this.state } })
					)
				}
			}
		)
	}
}