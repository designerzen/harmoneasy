/** happy-dom rejects a cancelled animation's `finished` unhandled; the gadgets cancel their pulse on every report. */
if (typeof Element !== "undefined") {
	Element.prototype.getAnimations = () => []
}