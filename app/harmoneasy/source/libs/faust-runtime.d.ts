export interface Instrument {
	readonly id: string
	readonly name: string
	readonly project: string
	readonly optional: boolean
}
export interface OutputOptions {
	audioContext: BaseAudioContext
	destination?: AudioNode | null
	polyphony?: number
	assetBase?: URL | string
}
export interface Command {
	type: string
	number: number
	velocity?: number
	channel?: number
}
export interface Control {
	address: string
	label: string
	type: string
	init?: number
	min?: number
	max?: number
	step?: number
}
export declare const instruments: readonly Instrument[]
export declare class OutputFaust extends EventTarget {
	constructor(options: OutputOptions & { instrument: string })
	readonly name: string
	readonly description: string
	readonly uuid: string
	readonly isConnected: boolean
	readonly isHidden: false
	readonly requiresConnectionControl: true
	readonly configurationAffectsNoteRouting: false
	readonly output: GainNode
	readonly instrument: Instrument
	readonly context: BaseAudioContext
	readonly polyphony: number
	readonly parameters?: readonly Control[]
	connect(): Promise<void>
	disconnect(): Promise<void>
	hasAudioOutput(): true
	hasMidiOutput(): false
	noteOn(number: number, velocity?: number, channel?: number): void
	noteOff(number: number, channel?: number): void
	allNotesOff(): void
	getNoteKey(command: Pick<Command, "number" | "channel">): string
	sendCommand(command: Command): void
	createGui(): Promise<HTMLElement>
	destroyGui(): Promise<void>
	setParameter(address: string, value: number): void
}
export declare const outputs: Readonly<
	Record<
		string,
		{
			new (options: OutputOptions): OutputFaust
			readonly id: string
			readonly displayName: string
		}
	>
>
export declare function createOutput(id: string, options: OutputOptions): Promise<OutputFaust>
export default OutputFaust