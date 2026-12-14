/**
 * Schematic inline SVG diagrams for graph node info dialogs.
 * All graphics use currentColor and CSS classes so they adapt to light, dark, and high-contrast themes.
 */

export type DiagramId =
	| "scale-snap"
	| "arpeggio"
	| "chord-stack"
	| "quantise-grid"
	| "echo-notes"
	| "pitch-shift"
	| "pitch-mirror"
	| "strum-sweep"
	| "velocity-curve"
	| "rhythm-pattern"
	| "split-route"
	| "gate-duration"
	| "modulation-wave"
	| "filter-gate"
	| "voice-lead"
	| "ai-answer"
	| "midi-lanes"
	| "fx-delay"
	| "fx-ping-pong"
	| "fx-reverb"
	| "fx-filter"
	| "fx-eq"
	| "fx-dynamics"
	| "fx-distortion"
	| "fx-bitcrusher"
	| "fx-modulation"
	| "fx-amp-pan"
	| "fx-ring-mod"
	| "fx-macro"
	| "in-keys"
	| "in-midi"
	| "in-mic"
	| "in-sequencer"
	| "in-gesture"
	| "in-ai"
	| "in-clock"
	| "out-synth"
	| "out-visual"
	| "out-midi"
	| "out-record"
	| "out-utility"

function svg(label: string, body: string): string {
	return `<svg class="node-info-diagram-svg" viewBox="0 0 240 68" role="img" aria-label="${label}">${body}</svg>`
}

const ARROW = `<path class="diagram-axis" d="M108 34h22m-5-4 5 4-5 4"/>`

export const NODE_DIAGRAMS: Record<DiagramId, string> = {
	"scale-snap": svg(
		"Off-scale notes snapping onto highlighted scale degrees",
		`<g class="diagram-grid">
			<line x1="14" y1="14" x2="226" y2="14"/><line x1="14" y1="27" x2="226" y2="27"/>
			<line x1="14" y1="41" x2="226" y2="41"/><line x1="14" y1="54" x2="226" y2="54"/>
		</g>
		<rect class="diagram-muted" x="22" y="18" width="16" height="6" rx="3"/>
		<rect class="diagram-muted" x="48" y="33" width="16" height="6" rx="3"/>
		<rect class="diagram-muted" x="74" y="45" width="16" height="6" rx="3"/>
		${ARROW}
		<rect class="diagram-accent-fill" x="142" y="11" width="18" height="6" rx="3"/>
		<rect class="diagram-accent-fill" x="168" y="24" width="18" height="6" rx="3"/>
		<rect class="diagram-accent-fill" x="194" y="38" width="18" height="6" rx="3"/>
		<path class="diagram-accent" stroke-dasharray="2 2" d="M151 22v-5M177 35v-5M203 49v-5"/>`
	),

	arpeggio: svg(
		"Simultaneous chord notes unfolding into an ascending sequence",
		`<rect class="diagram-muted" x="24" y="14" width="20" height="8" rx="3"/>
		<rect class="diagram-muted" x="24" y="30" width="20" height="8" rx="3"/>
		<rect class="diagram-muted" x="24" y="46" width="20" height="8" rx="3"/>
		<text class="diagram-label" x="34" y="64" text-anchor="middle">Chord</text>
		${ARROW}
		<rect class="diagram-accent-fill" x="142" y="46" width="16" height="8" rx="3"/>
		<rect class="diagram-accent-fill" x="164" y="30" width="16" height="8" rx="3"/>
		<rect class="diagram-accent-fill" x="186" y="14" width="16" height="8" rx="3"/>
		<rect class="diagram-accent-fill" x="208" y="30" width="16" height="8" rx="3" opacity="0.65"/>
		<text class="diagram-label" x="182" y="64" text-anchor="middle">Pattern over time</text>`
	),

	"chord-stack": svg(
		"A single note expanding into stacked chord intervals",
		`<rect class="diagram-muted" x="30" y="38" width="38" height="10" rx="4"/>
		<text class="diagram-label" x="49" y="62" text-anchor="middle">1 note</text>
		${ARROW}
		<rect class="diagram-accent-fill" x="150" y="10" width="52" height="9" rx="4"/>
		<rect class="diagram-accent-fill" x="150" y="24" width="52" height="9" rx="4" opacity="0.82"/>
		<rect class="diagram-accent-fill" x="150" y="38" width="52" height="9" rx="4"/>
		<text class="diagram-label" x="176" y="62" text-anchor="middle">Stacked voices</text>`
	),

	"quantise-grid": svg(
		"Off-grid notes aligning to beat subdivisions",
		`<g class="diagram-grid">
			<line x1="24" y1="8" x2="24" y2="54"/><line x1="48" y1="8" x2="48" y2="54"/>
			<line x1="72" y1="8" x2="72" y2="54"/><line x1="96" y1="8" x2="96" y2="54"/>
			<line x1="144" y1="8" x2="144" y2="54"/><line x1="168" y1="8" x2="168" y2="54"/>
			<line x1="192" y1="8" x2="192" y2="54"/><line x1="216" y1="8" x2="216" y2="54"/>
		</g>
		<rect class="diagram-muted" x="29" y="20" width="12" height="10" rx="3"/>
		<rect class="diagram-muted" x="54" y="34" width="12" height="10" rx="3"/>
		<rect class="diagram-muted" x="67" y="16" width="12" height="10" rx="3"/>
		${ARROW}
		<rect class="diagram-accent-fill" x="144" y="20" width="14" height="10" rx="3"/>
		<rect class="diagram-accent-fill" x="168" y="34" width="14" height="10" rx="3"/>
		<rect class="diagram-accent-fill" x="192" y="16" width="14" height="10" rx="3"/>
		<text class="diagram-label" x="180" y="64" text-anchor="middle">Beat grid</text>`
	),

	"echo-notes": svg(
		"An input note followed by repeating, softer note echoes",
		`<line class="diagram-grid" x1="16" y1="54" x2="224" y2="54"/>
		<rect class="diagram-muted" x="26" y="14" width="20" height="40" rx="3"/>
		<text class="diagram-label" x="36" y="65" text-anchor="middle">In</text>
		${ARROW}
		<rect class="diagram-accent-fill" x="142" y="14" width="16" height="40" rx="3"/>
		<rect class="diagram-accent-fill" x="165" y="23" width="14" height="31" rx="3" opacity="0.78"/>
		<rect class="diagram-accent-fill" x="186" y="32" width="12" height="22" rx="3" opacity="0.56"/>
		<rect class="diagram-accent-fill" x="205" y="40" width="10" height="14" rx="3" opacity="0.36"/>
		<text class="diagram-label" x="180" y="65" text-anchor="middle">Echoes</text>`
	),

	"pitch-shift": svg(
		"A melodic contour shifted vertically in pitch",
		`<polyline class="diagram-muted-stroke" points="22,48 48,38 72,44 96,30"/>
		<circle class="diagram-muted" cx="22" cy="48" r="3"/><circle class="diagram-muted" cx="48" cy="38" r="3"/>
		<circle class="diagram-muted" cx="72" cy="44" r="3"/><circle class="diagram-muted" cx="96" cy="30" r="3"/>
		${ARROW}
		<polyline class="diagram-accent" points="142,32 168,22 192,28 216,14"/>
		<circle class="diagram-accent-fill" cx="142" cy="32" r="3.5"/><circle class="diagram-accent-fill" cx="168" cy="22" r="3.5"/>
		<circle class="diagram-accent-fill" cx="192" cy="28" r="3.5"/><circle class="diagram-accent-fill" cx="216" cy="14" r="3.5"/>
		<text class="diagram-label" x="179" y="62" text-anchor="middle">Shifted pitch</text>`
	),

	"pitch-mirror": svg(
		"Notes mirrored around a horizontal centre pitch axis",
		`<line class="diagram-grid" stroke-dasharray="4 3" x1="16" y1="34" x2="224" y2="34"/>
		<polyline class="diagram-muted-stroke" points="24,18 52,26 80,14"/>
		<circle class="diagram-muted" cx="24" cy="18" r="3"/><circle class="diagram-muted" cx="52" cy="26" r="3"/><circle class="diagram-muted" cx="80" cy="14" r="3"/>
		${ARROW}
		<polyline class="diagram-accent" points="146,50 174,42 202,54"/>
		<circle class="diagram-accent-fill" cx="146" cy="50" r="3.5"/><circle class="diagram-accent-fill" cx="174" cy="42" r="3.5"/><circle class="diagram-accent-fill" cx="202" cy="54" r="3.5"/>
		<text class="diagram-label" x="120" y="65" text-anchor="middle">Pivot axis</text>`
	),

	"strum-sweep": svg(
		"Simultaneous chord notes staggered into a diagonal strum",
		`<rect class="diagram-muted" x="28" y="14" width="18" height="7" rx="3"/>
		<rect class="diagram-muted" x="28" y="26" width="18" height="7" rx="3"/>
		<rect class="diagram-muted" x="28" y="38" width="18" height="7" rx="3"/>
		<rect class="diagram-muted" x="28" y="50" width="18" height="7" rx="3"/>
		${ARROW}
		<rect class="diagram-accent-fill" x="142" y="50" width="24" height="7" rx="3"/>
		<rect class="diagram-accent-fill" x="158" y="38" width="24" height="7" rx="3" opacity="0.88"/>
		<rect class="diagram-accent-fill" x="174" y="26" width="24" height="7" rx="3" opacity="0.76"/>
		<rect class="diagram-accent-fill" x="190" y="14" width="24" height="7" rx="3" opacity="0.64"/>`
	),

	"velocity-curve": svg(
		"Velocity input mapped through a dynamic shaping curve",
		`<line class="diagram-grid" x1="28" y1="54" x2="104" y2="54"/>
		<line class="diagram-grid" x1="28" y1="12" x2="28" y2="54"/>
		<line class="diagram-grid" stroke-dasharray="3 3" x1="28" y1="54" x2="104" y2="12"/>
		<path class="diagram-accent" d="M28 54 Q52 16 104 12"/>
		${ARROW}
		<rect class="diagram-muted" x="144" y="36" width="12" height="18" rx="2"/>
		<rect class="diagram-accent-fill" x="162" y="24" width="12" height="30" rx="2"/>
		<rect class="diagram-accent-fill" x="180" y="14" width="12" height="40" rx="2"/>
		<rect class="diagram-accent-fill" x="198" y="28" width="12" height="26" rx="2" opacity="0.75"/>
		<text class="diagram-label" x="177" y="65" text-anchor="middle">Dynamics</text>`
	),

	"rhythm-pattern": svg(
		"Evenly spaced rhythmic pulses and accents across steps",
		`<g class="diagram-grid">
			<rect x="20" y="18" width="20" height="28" rx="4"/><rect x="46" y="18" width="20" height="28" rx="4"/>
			<rect x="72" y="18" width="20" height="28" rx="4"/><rect x="98" y="18" width="20" height="28" rx="4"/>
			<rect x="124" y="18" width="20" height="28" rx="4"/><rect x="150" y="18" width="20" height="28" rx="4"/>
			<rect x="176" y="18" width="20" height="28" rx="4"/><rect x="202" y="18" width="20" height="28" rx="4"/>
		</g>
		<rect class="diagram-accent-fill" x="22" y="20" width="16" height="24" rx="3"/>
		<rect class="diagram-accent-fill" x="74" y="26" width="16" height="18" rx="3" opacity="0.75"/>
		<rect class="diagram-accent-fill" x="100" y="20" width="16" height="24" rx="3"/>
		<rect class="diagram-accent-fill" x="152" y="26" width="16" height="18" rx="3" opacity="0.75"/>
		<rect class="diagram-accent-fill" x="178" y="22" width="16" height="22" rx="3" opacity="0.9"/>
		<text class="diagram-label" x="120" y="61" text-anchor="middle">Step pulses &amp; accents</text>`
	),

	"split-route": svg(
		"Incoming notes routed across multiple output channels",
		`<rect class="diagram-muted" x="22" y="28" width="44" height="12" rx="4"/>
		<path class="diagram-accent" d="M68 34 C96 34 102 18 136 18"/>
		<path class="diagram-accent" d="M68 34 C96 34 102 50 136 50" opacity="0.65"/>
		<rect class="diagram-accent-fill" x="140" y="12" width="76" height="12" rx="4"/>
		<rect class="diagram-accent-fill" x="140" y="44" width="76" height="12" rx="4" opacity="0.65"/>
		<text class="diagram-label" x="178" y="37" text-anchor="middle">Ch A / Ch B</text>`
	),

	"gate-duration": svg(
		"Note gate duration reshaped from input to output",
		`<path class="diagram-muted-stroke" d="M18 46h16V20h34v26h26"/>
		<text class="diagram-label" x="54" y="61" text-anchor="middle">Input gate</text>
		${ARROW}
		<path class="diagram-accent" d="M140 46h12V20h60v26h14"/>
		<text class="diagram-label" x="182" y="61" text-anchor="middle">Reshaped hold</text>`
	),

	"modulation-wave": svg(
		"Continuous modulation waveform animating a parameter",
		`<line class="diagram-grid" x1="18" y1="34" x2="222" y2="34"/>
		<path class="diagram-accent" d="M18 34 C36 8, 54 8, 72 34 C90 60, 108 60, 126 34 C144 8, 162 8, 180 34 C198 60, 210 52, 222 34"/>
		<circle class="diagram-accent-fill" cx="72" cy="34" r="3"/>
		<circle class="diagram-accent-fill" cx="126" cy="34" r="3"/>
		<circle class="diagram-accent-fill" cx="180" cy="34" r="3"/>
		<text class="diagram-label" x="120" y="65" text-anchor="middle">Modulation cycle</text>`
	),

	"filter-gate": svg(
		"Selected notes passing through a filter window while others are blocked",
		`<rect class="diagram-grid" x="96" y="12" width="48" height="40" rx="6"/>
		<circle class="diagram-muted" cx="30" cy="18" r="4"/>
		<circle class="diagram-accent-fill" cx="30" cy="32" r="4"/>
		<circle class="diagram-accent-fill" cx="56" cy="38" r="4"/>
		<circle class="diagram-muted" cx="56" cy="52" r="4"/>
		<path class="diagram-axis" d="M68 34h24"/>
		<path class="diagram-axis" d="M148 34h24"/>
		<circle class="diagram-accent-fill" cx="186" cy="32" r="4"/>
		<circle class="diagram-accent-fill" cx="206" cy="38" r="4"/>
		<text class="diagram-label" x="120" y="64" text-anchor="middle">Pass window</text>`
	),

	"voice-lead": svg(
		"Chord voices moving smoothly by minimal intervals",
		`<circle class="diagram-muted" cx="38" cy="16" r="4"/>
		<circle class="diagram-muted" cx="38" cy="34" r="4"/>
		<circle class="diagram-muted" cx="38" cy="50" r="4"/>
		<path class="diagram-accent" d="M44 16 C86 16 106 20 144 20"/>
		<path class="diagram-accent" d="M44 34 C86 34 106 34 144 34"/>
		<path class="diagram-accent" d="M44 50 C86 50 106 46 144 46"/>
		<circle class="diagram-accent-fill" cx="150" cy="20" r="4"/>
		<circle class="diagram-accent-fill" cx="150" cy="34" r="4"/>
		<circle class="diagram-accent-fill" cx="150" cy="46" r="4"/>
		<path class="diagram-accent" opacity="0.6" d="M156 20 C176 20 184 16 202 16"/>
		<path class="diagram-accent" opacity="0.6" d="M156 34 C176 34 184 36 202 36"/>
		<path class="diagram-accent" opacity="0.6" d="M156 46 C176 46 184 52 202 52"/>
		<circle class="diagram-accent-fill" cx="206" cy="16" r="3.5" opacity="0.7"/>
		<circle class="diagram-accent-fill" cx="206" cy="36" r="3.5" opacity="0.7"/>
		<circle class="diagram-accent-fill" cx="206" cy="52" r="3.5" opacity="0.7"/>`
	),

	"ai-answer": svg(
		"Live phrase analysed and answered with generated musical material",
		`<rect class="diagram-muted" x="18" y="34" width="16" height="8" rx="3"/>
		<rect class="diagram-muted" x="40" y="24" width="16" height="8" rx="3"/>
		<rect class="diagram-muted" x="62" y="30" width="16" height="8" rx="3"/>
		<path class="diagram-accent" d="M114 22l3 8 8 3-8 3-3 8-3-8-8-3 8-3z"/>
		<rect class="diagram-accent-fill" x="148" y="26" width="16" height="8" rx="3"/>
		<rect class="diagram-accent-fill" x="170" y="16" width="18" height="8" rx="3"/>
		<rect class="diagram-accent-fill" x="194" y="28" width="22" height="8" rx="3"/>
		<text class="diagram-label" x="48" y="61" text-anchor="middle">Your phrase</text>
		<text class="diagram-label" x="182" y="61" text-anchor="middle">Generated reply</text>`
	),

	"midi-lanes": svg(
		"MIDI messages filtered, transformed, or translated across lanes",
		`<line class="diagram-grid" x1="20" y1="20" x2="220" y2="20"/>
		<line class="diagram-grid" x1="20" y1="34" x2="220" y2="34"/>
		<line class="diagram-grid" x1="20" y1="48" x2="220" y2="48"/>
		<rect class="diagram-muted" x="26" y="16" width="26" height="8" rx="3"/>
		<rect class="diagram-muted" x="34" y="30" width="26" height="8" rx="3"/>
		<rect class="diagram-muted" x="22" y="44" width="26" height="8" rx="3"/>
		${ARROW}
		<rect class="diagram-accent-fill" x="148" y="16" width="32" height="8" rx="3"/>
		<rect class="diagram-accent-fill" x="164" y="30" width="36" height="8" rx="3"/>
		<rect class="diagram-accent-fill" x="154" y="44" width="28" height="8" rx="3"/>`
	),

	"fx-delay": svg(
		"Direct audio spike followed by decaying delay repeats",
		`<line class="diagram-grid" x1="16" y1="52" x2="224" y2="52"/>
		<line class="diagram-muted-stroke" stroke-width="3" x1="36" y1="52" x2="36" y2="12"/>
		<line class="diagram-accent" stroke-width="3" x1="84" y1="52" x2="84" y2="20"/>
		<line class="diagram-accent" stroke-width="3" x1="132" y1="52" x2="132" y2="29" opacity="0.75"/>
		<line class="diagram-accent" stroke-width="3" x1="180" y1="52" x2="180" y2="38" opacity="0.5"/>
		<line class="diagram-accent" stroke-width="3" x1="214" y1="52" x2="214" y2="45" opacity="0.3"/>
		<path class="diagram-grid" stroke-dasharray="3 3" d="M36 12 Q120 26 218 46"/>
		<text class="diagram-label" x="36" y="64" text-anchor="middle">Dry</text>
		<text class="diagram-label" x="132" y="64" text-anchor="middle">Feedback repeats</text>`
	),

	"fx-ping-pong": svg(
		"Delay echoes alternating between left and right channels",
		`<line class="diagram-grid" x1="24" y1="34" x2="224" y2="34"/>
		<text class="diagram-label" x="14" y="22">L</text>
		<text class="diagram-label" x="14" y="52">R</text>
		<line class="diagram-accent" stroke-width="3" x1="48" y1="34" x2="48" y2="10"/>
		<line class="diagram-accent" stroke-width="3" x1="92" y1="34" x2="92" y2="55" opacity="0.82"/>
		<line class="diagram-accent" stroke-width="3" x1="136" y1="34" x2="136" y2="18" opacity="0.64"/>
		<line class="diagram-accent" stroke-width="3" x1="180" y1="34" x2="180" y2="46" opacity="0.46"/>
		<path class="diagram-grid" stroke-dasharray="2 2" d="M48 14 L92 52 L136 20 L180 44"/>`
	),

	"fx-reverb": svg(
		"Direct sound, pre-delay gap, and dense decaying reverb tail",
		`<line class="diagram-grid" x1="16" y1="52" x2="224" y2="52"/>
		<line class="diagram-muted-stroke" stroke-width="3" x1="30" y1="52" x2="30" y2="12"/>
		<path class="diagram-accent-fill" opacity="0.22" d="M56 52 L56 18 Q114 24 218 50 L218 52 Z"/>
		<path class="diagram-accent" d="M56 18 Q114 24 218 50"/>
		<line class="diagram-accent" x1="66" y1="52" x2="66" y2="24" opacity="0.8"/>
		<line class="diagram-accent" x1="82" y1="52" x2="82" y2="28" opacity="0.7"/>
		<line class="diagram-accent" x1="102" y1="52" x2="102" y2="33" opacity="0.55"/>
		<line class="diagram-accent" x1="128" y1="52" x2="128" y2="39" opacity="0.4"/>
		<text class="diagram-label" x="43" y="64" text-anchor="middle">Pre</text>
		<text class="diagram-label" x="136" y="64" text-anchor="middle">Decay tail</text>`
	),

	"fx-filter": svg(
		"Frequency response curve with resonant cutoff peak",
		`<line class="diagram-grid" x1="18" y1="52" x2="222" y2="52"/>
		<line class="diagram-grid" x1="18" y1="12" x2="18" y2="52"/>
		<path class="diagram-accent-fill" opacity="0.16" d="M18 52 V28 H108 Q126 28 134 15 Q142 28 164 52 Z"/>
		<path class="diagram-accent" d="M18 28 H108 Q126 28 134 15 Q142 28 164 52"/>
		<circle class="diagram-accent-fill" cx="134" cy="15" r="3.5"/>
		<text class="diagram-label" x="134" y="64" text-anchor="middle">Cutoff / Resonance</text>`
	),

	"fx-eq": svg(
		"Three-band equaliser shaping low, mid and high frequencies",
		`<line class="diagram-grid" x1="18" y1="34" x2="222" y2="34"/>
		<path class="diagram-accent" d="M18 24 C46 24, 58 34, 82 34 C104 34, 112 18, 128 18 C144 18, 152 34, 172 34 C190 34, 198 44, 222 44"/>
		<circle class="diagram-accent-fill" cx="46" cy="24" r="3"/>
		<circle class="diagram-accent-fill" cx="128" cy="18" r="3"/>
		<circle class="diagram-accent-fill" cx="204" cy="44" r="3"/>
		<text class="diagram-label" x="46" y="62" text-anchor="middle">Low</text>
		<text class="diagram-label" x="128" y="62" text-anchor="middle">Mid</text>
		<text class="diagram-label" x="204" y="62" text-anchor="middle">High</text>`
	),

	"fx-dynamics": svg(
		"Compression transfer curve bending above threshold",
		`<line class="diagram-grid" x1="48" y1="54" x2="192" y2="54"/>
		<line class="diagram-grid" x1="48" y1="10" x2="48" y2="54"/>
		<line class="diagram-grid" stroke-dasharray="3 3" x1="48" y1="54" x2="160" y2="10"/>
		<path class="diagram-accent" d="M48 54 L108 30 Q122 24 188 18"/>
		<circle class="diagram-accent-fill" cx="114" cy="27" r="3.5"/>
		<text class="diagram-label" x="114" y="65" text-anchor="middle">Threshold &amp; Ratio</text>`
	),

	"fx-distortion": svg(
		"Smooth sine wave shaped into clipped harmonic saturation",
		`<line class="diagram-grid" x1="18" y1="34" x2="222" y2="34"/>
		<path class="diagram-muted-stroke" d="M18 34 Q42 6 66 34 T102 34"/>
		${ARROW}
		<path class="diagram-accent" d="M138 34 C144 16 148 16 164 16 C176 16 180 34 184 34 C190 52 194 52 210 52 C218 52 220 42 222 34"/>
		<text class="diagram-label" x="180" y="65" text-anchor="middle">Clipped wave</text>`
	),

	"fx-bitcrusher": svg(
		"Smooth waveform quantised into stair-stepped digital levels",
		`<line class="diagram-grid" x1="18" y1="34" x2="222" y2="34"/>
		<path class="diagram-muted-stroke" d="M18 34 C44 6 70 6 96 34"/>
		${ARROW}
		<path class="diagram-accent" d="M138 34 H148 V22 H160 V14 H176 V22 H188 V34 H200 V46 H214 V34 H222"/>
		<text class="diagram-label" x="180" y="65" text-anchor="middle">Quantised steps</text>`
	),

	"fx-modulation": svg(
		"Dry signal blended with detuned, phase-shifted copies",
		`<line class="diagram-grid" x1="18" y1="34" x2="222" y2="34"/>
		<path class="diagram-muted-stroke" d="M18 34 Q48 10 78 34 T138 34 T198 34"/>
		<path class="diagram-accent" d="M26 34 Q56 12 86 34 T146 34 T206 34"/>
		<path class="diagram-accent" opacity="0.55" d="M34 34 Q64 14 94 34 T154 34 T214 34"/>
		<text class="diagram-label" x="120" y="64" text-anchor="middle">Detuned / shifted layers</text>`
	),

	"fx-amp-pan": svg(
		"Audio level or stereo position modulated by a smooth envelope",
		`<line class="diagram-grid" x1="18" y1="34" x2="222" y2="34"/>
		<path class="diagram-accent-fill" opacity="0.16" d="M18 34 Q54 10 90 34 T162 34 T222 34 Q186 58 162 34 T90 34 T18 34 Z"/>
		<path class="diagram-accent" d="M18 34 Q54 10 90 34 T162 34 T222 34"/>
		<path class="diagram-accent" opacity="0.6" d="M18 34 Q54 58 90 34 T162 34 T222 34"/>
		<text class="diagram-label" x="120" y="64" text-anchor="middle">Amplitude / Stereo sweep</text>`
	),

	"fx-ring-mod": svg(
		"Audio multiplied by a carrier oscillator for metallic sidebands",
		`<line class="diagram-grid" x1="18" y1="34" x2="222" y2="34"/>
		<path class="diagram-accent" d="M18 34 L28 24 L38 44 L48 16 L58 52 L68 14 L78 54 L88 22 L98 46 L108 32 L118 36 L128 24 L138 44 L148 16 L158 52 L168 18 L178 50 L188 26 L198 42 L208 32 L222 34"/>
		<text class="diagram-label" x="120" y="64" text-anchor="middle">Input × Carrier</text>`
	),

	"fx-macro": svg(
		"One expression control driving multiple audio stages together",
		`<circle class="diagram-accent" cx="38" cy="34" r="16"/>
		<line class="diagram-accent" x1="38" y1="34" x2="48" y2="23"/>
		<path class="diagram-axis" d="M58 34h24"/>
		<rect class="diagram-accent-fill" x="88" y="12" width="40" height="14" rx="3" opacity="0.9"/>
		<rect class="diagram-accent-fill" x="88" y="42" width="40" height="14" rx="3" opacity="0.7"/>
		<rect class="diagram-accent-fill" x="138" y="12" width="40" height="14" rx="3" opacity="0.8"/>
		<rect class="diagram-accent-fill" x="138" y="42" width="40" height="14" rx="3" opacity="0.6"/>
		<path class="diagram-axis" d="M184 34h28m-5-4 5 4-5 4"/>`
	),

	"in-keys": svg(
		"Keys or pads triggering outgoing musical notes",
		`<rect class="diagram-grid" x="20" y="16" width="16" height="34" rx="2"/>
		<rect class="diagram-accent-fill" x="38" y="16" width="16" height="34" rx="2"/>
		<rect class="diagram-grid" x="56" y="16" width="16" height="34" rx="2"/>
		<rect class="diagram-grid" x="74" y="16" width="16" height="34" rx="2"/>
		${ARROW}
		<rect class="diagram-accent-fill" x="148" y="20" width="24" height="8" rx="3"/>
		<rect class="diagram-accent-fill" x="178" y="34" width="28" height="8" rx="3" opacity="0.75"/>
		<text class="diagram-label" x="178" y="62" text-anchor="middle">MIDI notes</text>`
	),

	"in-midi": svg(
		"External MIDI or network messages entering the chain",
		`<circle class="diagram-accent" cx="50" cy="34" r="18"/>
		<circle class="diagram-accent-fill" cx="42" cy="30" r="2.2"/><circle class="diagram-accent-fill" cx="50" cy="26" r="2.2"/>
		<circle class="diagram-accent-fill" cx="58" cy="30" r="2.2"/><circle class="diagram-accent-fill" cx="45" cy="38" r="2.2"/>
		<circle class="diagram-accent-fill" cx="55" cy="38" r="2.2"/>
		${ARROW}
		<rect class="diagram-accent-fill" x="146" y="18" width="26" height="8" rx="3"/>
		<rect class="diagram-accent-fill" x="164" y="30" width="38" height="8" rx="3" opacity="0.8"/>
		<rect class="diagram-accent-fill" x="154" y="42" width="22" height="8" rx="3" opacity="0.6"/>`
	),

	"in-mic": svg(
		"Live microphone audio analysed into musical notes and control values",
		`<path class="diagram-muted-stroke" d="M18 34 L28 22 L38 46 L48 16 L58 50 L68 24 L78 42 L90 34"/>
		<text class="diagram-label" x="52" y="62" text-anchor="middle">Audio</text>
		${ARROW}
		<rect class="diagram-accent-fill" x="146" y="20" width="26" height="9" rx="3"/>
		<rect class="diagram-accent-fill" x="178" y="32" width="32" height="9" rx="3" opacity="0.8"/>
		<text class="diagram-label" x="180" y="62" text-anchor="middle">Pitch / CC</text>`
	),

	"in-sequencer": svg(
		"Clocked steps generating a repeating musical sequence",
		`<g class="diagram-grid">
			<rect x="20" y="16" width="16" height="16" rx="3"/><rect x="40" y="16" width="16" height="16" rx="3"/>
			<rect x="60" y="16" width="16" height="16" rx="3"/><rect x="80" y="16" width="16" height="16" rx="3"/>
			<rect x="20" y="36" width="16" height="16" rx="3"/><rect x="40" y="36" width="16" height="16" rx="3"/>
			<rect x="60" y="36" width="16" height="16" rx="3"/><rect x="80" y="36" width="16" height="16" rx="3"/>
		</g>
		<rect class="diagram-accent-fill" x="22" y="18" width="12" height="12" rx="2"/>
		<rect class="diagram-accent-fill" x="62" y="18" width="12" height="12" rx="2"/>
		<rect class="diagram-accent-fill" x="42" y="38" width="12" height="12" rx="2" opacity="0.75"/>
		<rect class="diagram-accent-fill" x="82" y="38" width="12" height="12" rx="2" opacity="0.75"/>
		${ARROW}
		<rect class="diagram-accent-fill" x="146" y="20" width="18" height="8" rx="3"/>
		<rect class="diagram-accent-fill" x="168" y="36" width="18" height="8" rx="3"/>
		<rect class="diagram-accent-fill" x="190" y="20" width="18" height="8" rx="3"/>`
	),

	"in-gesture": svg(
		"Spatial movement across axes mapped to pitch and expression",
		`<rect class="diagram-grid" x="24" y="12" width="66" height="44" rx="6"/>
		<path class="diagram-accent" stroke-dasharray="3 2" d="M34 46 Q54 20 80 24"/>
		<circle class="diagram-accent-fill" cx="80" cy="24" r="4.5"/>
		${ARROW}
		<rect class="diagram-accent-fill" x="148" y="18" width="32" height="8" rx="3"/>
		<path class="diagram-accent" d="M148 44 Q174 30 212 40"/>
		<text class="diagram-label" x="180" y="62" text-anchor="middle">Notes + CC</text>`
	),

	"in-ai": svg(
		"Musical prompt or speech turned into generated note phrases",
		`<rect class="diagram-grid" x="20" y="18" width="68" height="32" rx="8"/>
		<line class="diagram-muted-stroke" x1="30" y1="30" x2="72" y2="30"/>
		<line class="diagram-muted-stroke" x1="30" y1="40" x2="58" y2="40"/>
		<path class="diagram-accent" d="M114 22l3 8 8 3-8 3-3 8-3-8-8-3 8-3z"/>
		<rect class="diagram-accent-fill" x="146" y="22" width="20" height="8" rx="3"/>
		<rect class="diagram-accent-fill" x="172" y="34" width="22" height="8" rx="3"/>
		<rect class="diagram-accent-fill" x="200" y="20" width="18" height="8" rx="3"/>`
	),

	"in-clock": svg(
		"Regular clock pulses driving the shared musical transport",
		`<path class="diagram-accent" d="M20 44h16V20h10v24h18V20h10v24h18V20h10v24h18V20h10v24h18V20h10v24h18V20h10v24h24"/>
		<text class="diagram-label" x="120" y="63" text-anchor="middle">Timing pulses</text>`
	),

	"out-synth": svg(
		"Incoming MIDI notes synthesised into an audio waveform",
		`<rect class="diagram-muted" x="20" y="20" width="24" height="8" rx="3"/>
		<rect class="diagram-muted" x="48" y="34" width="28" height="8" rx="3"/>
		<text class="diagram-label" x="48" y="62" text-anchor="middle">Notes</text>
		${ARROW}
		<path class="diagram-accent" d="M142 34 Q152 10 162 34 T182 34 T202 34 T222 34"/>
		<text class="diagram-label" x="182" y="62" text-anchor="middle">Audio out</text>`
	),

	"out-visual": svg(
		"Incoming notes or audio rendered as live visual feedback",
		`<rect class="diagram-muted" x="22" y="22" width="24" height="8" rx="3"/>
		<rect class="diagram-muted" x="44" y="36" width="28" height="8" rx="3"/>
		${ARROW}
		<rect class="diagram-grid" x="144" y="12" width="76" height="44" rx="6"/>
		<path class="diagram-accent" d="M154 44 L168 28 L182 36 L196 20 L210 30"/>
		<circle class="diagram-accent-fill" cx="196" cy="20" r="3"/>`
	),

	"out-midi": svg(
		"Transformed chain notes sent to external MIDI or network gear",
		`<rect class="diagram-muted" x="22" y="20" width="24" height="8" rx="3"/>
		<rect class="diagram-muted" x="40" y="34" width="32" height="8" rx="3"/>
		${ARROW}
		<circle class="diagram-accent" cx="182" cy="34" r="18"/>
		<circle class="diagram-accent-fill" cx="174" cy="30" r="2.2"/><circle class="diagram-accent-fill" cx="182" cy="26" r="2.2"/>
		<circle class="diagram-accent-fill" cx="190" cy="30" r="2.2"/><circle class="diagram-accent-fill" cx="177" cy="38" r="2.2"/>
		<circle class="diagram-accent-fill" cx="187" cy="38" r="2.2"/>`
	),

	"out-record": svg(
		"Audio or event stream captured for review and export",
		`<path class="diagram-muted-stroke" d="M18 34 Q34 14 50 34 T82 34"/>
		${ARROW}
		<rect class="diagram-grid" x="144" y="14" width="76" height="40" rx="6"/>
		<circle class="diagram-accent-fill" cx="164" cy="34" r="8"/>
		<line class="diagram-accent" x1="180" y1="28" x2="208" y2="28"/>
		<line class="diagram-accent" x1="180" y1="38" x2="200" y2="38" opacity="0.65"/>`
	),

	"out-utility": svg(
		"Chain events driving timing clicks, haptics, or diagnostics",
		`<rect class="diagram-muted" x="22" y="28" width="54" height="12" rx="4"/>
		${ARROW}
		<circle class="diagram-accent" cx="182" cy="34" r="8"/>
		<circle class="diagram-accent" cx="182" cy="34" r="16" opacity="0.55"/>
		<circle class="diagram-accent" cx="182" cy="34" r="24" opacity="0.25"/>`
	)
}
