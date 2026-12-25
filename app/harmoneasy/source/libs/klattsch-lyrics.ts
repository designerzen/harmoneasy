import type { LyricsSyllableDetail } from "./lyrics/lyrics-bus"

/** An ARPABET phone, as `klattsch/pronounce` reads a word from the CMU Pronouncing Dictionary. */
export interface Phone {
	code: string
	stressed: boolean
}
export type Pronounce = (word: string) => Phone[] | null

/** What one note sings: its phones, the vowel among them that holds, and how long the line gives it. */
export interface SungUnit {
	phones: string[]
	/** Index of the held phone. */
	nucleus: number
	seconds?: number
}

const VOWELS = new Set([
	"AA",
	"AE",
	"AH",
	"AO",
	"AW",
	"AY",
	"EH",
	"ER",
	"EY",
	"IH",
	"IY",
	"OW",
	"OY",
	"UH",
	"UW"
])
const isVowel = (code: string) => VOWELS.has(code)

/** Spelling read aloud, for words the dictionary does not know: digraphs first. */
const SPELLING: [RegExp, string[]][] = [
	[/^tch/, ["CH"]],
	[/^th/, ["TH"]],
	[/^sh/, ["SH"]],
	[/^ch/, ["CH"]],
	[/^ph/, ["F"]],
	[/^ng/, ["NG"]],
	[/^ck/, ["K"]],
	[/^qu/, ["K", "W"]],
	[/^ee|^ea/, ["IY"]],
	[/^oo/, ["UW"]],
	[/^ou|^ow/, ["AW"]],
	[/^ai|^ay/, ["EY"]],
	[/^oa/, ["OW"]],
	[/^oi|^oy/, ["OY"]],
	[/^igh/, ["AY"]],
	[/^a/, ["AE"]],
	[/^e/, ["EH"]],
	[/^i/, ["IH"]],
	[/^o/, ["AA"]],
	[/^u/, ["AH"]],
	[/^y$/, ["IY"]],
	[/^y(?![aeiou])/, ["IH"]],
	[/^x/, ["K", "S"]]
]
const LETTER: Record<string, string> = {
	b: "B",
	c: "K",
	d: "D",
	f: "F",
	g: "G",
	h: "HH",
	j: "JH",
	k: "K",
	l: "L",
	m: "M",
	n: "N",
	p: "P",
	q: "K",
	r: "R",
	s: "S",
	t: "T",
	v: "V",
	w: "W",
	y: "Y",
	z: "Z"
}

/** A rough reading of a spelling, so an unknown word still has a vowel to sing. */
export function spell(text: string): string[] {
	// a silent final e: "love", "time"
	let rest = text
		.toLowerCase()
		.replace(/[^a-z]/g, "")
		.replace(/([aeiouy][^aeiouy]+)e$/, "$1")
	const phones: string[] = []
	while (rest) {
		const rule = SPELLING.find(([pattern]) => pattern.test(rest))
		if (rule && rule[1].length) {
			phones.push(...rule[1])
			rest = rest.replace(rule[0], "")
			continue
		}
		const letter = LETTER[rest[0]]
		if (letter) {
			phones.push(letter)
		}
		rest = rest.slice(1)
	}
	return phones.some(isVowel) ? phones : [...phones, "AH"]
}

/**
 * A word's phones cut into syllables, one per vowel: a lone consonant between two vowels starts
 * the second syllable, and in a longer run all but the first do.
 */
export function syllabify(phones: string[]): string[][] {
	const vowels = phones.flatMap((code, index) => (isVowel(code) ? [index] : []))
	if (vowels.length < 2) {
		return [phones]
	}
	const syllables: string[][] = []
	let start = 0
	for (let v = 1; v < vowels.length; v++) {
		const run = vowels[v] - vowels[v - 1] - 1
		const cut = vowels[v] - (run > 1 ? run - 1 : run)
		syllables.push(phones.slice(start, cut))
		start = cut
	}
	syllables.push(phones.slice(start))
	return syllables
}

const nucleusOf = (phones: string[]) => Math.max(0, phones.findIndex(isVowel))
export const heldVowel = (unit: SungUnit | undefined): SungUnit =>
	unit
		? { phones: [unit.phones[unit.nucleus] ?? "AH"], nucleus: 0 }
		: { phones: ["AH"], nucleus: 0 }

/** A word's syllables, made as many as the notes it is sung on: merged, or the last vowel held. */
function fit(syllables: string[][], count: number): string[][] {
	if (syllables.length === count) {
		return syllables
	}
	if (syllables.length > count) {
		return Array.from({ length: count }, (_, i) =>
			syllables
				.slice(
					Math.floor((i * syllables.length) / count),
					Math.floor(((i + 1) * syllables.length) / count)
				)
				.flat()
		)
	}
	const last = syllables.at(-1)!
	return [
		...syllables,
		...Array.from({ length: count - syllables.length }, () => [last[nucleusOf(last)] ?? "AH"])
	]
}

const wordPhones = (word: string, pronounce?: Pronounce) => {
	const clean = word.replace(/[^A-Za-z'-]/g, "")
	const known = clean ? pronounce?.(clean) : null
	return known?.length ? known.map((phone) => phone.code) : spell(clean)
}

/**
 * What each note of a line sings. With the lyric writer's syllables each one is a note (or as
 * many as its melisma: the vowel holds on the extras), timed as the line plans; with only the
 * words, each syllable the dictionary finds is a note, and a lone "-" holds the last vowel.
 */
export function lyricUnits(
	text: string,
	syllables: readonly LyricsSyllableDetail[] | undefined,
	pronounce?: Pronounce
): SungUnit[] {
	const units: SungUnit[] = []
	if (syllables?.length) {
		let word: LyricsSyllableDetail[] = []
		for (const syllable of syllables) {
			word.push(syllable)
			if (!syllable.wordEnd && syllable !== syllables.at(-1)) {
				continue
			}
			const parts = fit(
				syllabify(wordPhones(word.map((s) => s.text).join(""), pronounce)),
				word.length
			)
			word.forEach((sung, i) => {
				const notes = Math.max(1, sung.notes)
				const seconds = sung.seconds / notes
				const unit: SungUnit = { phones: parts[i], nucleus: nucleusOf(parts[i]), seconds }
				units.push(unit)
				for (let extra = 1; extra < notes; extra++) {
					units.push({ ...heldVowel(unit), seconds })
				}
			})
			word = []
		}
		return units
	}
	for (const token of text.split(/\s+/).filter(Boolean)) {
		if (token === "-") {
			units.push(heldVowel(units.at(-1)))
		} else if (/[A-Za-z]/.test(token)) {
			for (const phones of syllabify(wordPhones(token, pronounce))) {
				units.push({ phones, nucleus: nucleusOf(phones) })
			}
		}
	}
	return units
}

/** The longest a held vowel is planned for: past it the note's own release ends it. */
const MAX_HOLD_MS = 4000
const MIN_HOLD_MS = 80

/**
 * A unit as a Klattsch phoneme string: the consonants quick, the vowel held for what is left of the
 * time the line gives the syllable (or three phonemes' worth, untimed).
 */
export function unitPhonemes(unit: SungUnit, rateMs: number): string {
	const { phones, nucleus } = unit
	const consonantMs = Math.round(Math.min(rateMs, 90))
	const last = phones.length - 1
	const hold = Math.round(
		unit.seconds === undefined
			? rateMs * 3
			: Math.min(MAX_HOLD_MS, Math.max(MIN_HOLD_MS, unit.seconds * 1000 - last * consonantMs))
	)
	return [
		...(nucleus > 0 ? [`r${consonantMs}`, ...phones.slice(0, nucleus)] : []),
		`r${hold}`,
		phones[nucleus] ?? "AH",
		...(nucleus < last ? [`r${consonantMs}`, ...phones.slice(nucleus + 1)] : [])
	].join(" ")
}
/** Each ARPABET vowel as IPA, a diphthong by where it starts, for voices that sing only vowels. */
export const ARPABET_IPA: Readonly<Record<string, string>> = {
	IY: "i",
	IH: "ɪ",
	EY: "e",
	EH: "ɛ",
	AE: "æ",
	AY: "a",
	AW: "a",
	AA: "ɑ",
	AO: "ɔ",
	OY: "ɔ",
	OW: "o",
	UH: "ʊ",
	UW: "u",
	AH: "ʌ",
	ER: "ɜ"
}

/** The vowel (IPA) each note of a line sings, as `lyricUnits` cuts it. */
export const lyricVowels = (
	text: string,
	syllables: readonly LyricsSyllableDetail[] | undefined,
	pronounce?: Pronounce
): string[] =>
	lyricUnits(text, syllables, pronounce).map(
		(unit) => ARPABET_IPA[unit.phones[unit.nucleus]] ?? "ə"
	)

let dictionary: Promise<Pronounce> | undefined
/** The CMU Pronouncing Dictionary (Klattsch's), loaded once, the first time words are sung. */
export const loadPronounce = (): Promise<Pronounce> =>
	(dictionary ??= import("klattsch/pronounce").then(
		(module) => module.pronounce as Pronounce,
		(error) => {
			dictionary = undefined
			throw error
		}
	))