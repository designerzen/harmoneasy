import type { OutputRegistration } from "audiobus/io/output-factory"

export const LYRICS_OUTPUT_ID = "lyrics"

export const lyricsOutput: OutputRegistration = {
	definition: {
		id: LYRICS_OUTPUT_ID,
		type: "visual",
		subtype: "visualiser",
		name: "Lyrics",
		description:
			"Words written to the music and shown as karaoke subtitles; voices in the chain sing them",
		category: "Visual",
		icon: "/icons/device-speech.svg",
		attribution: {
			author: "designerzen (lyrics-generator)",
			sourceUrl: "https://github.com/designerzen/lyrics-generator",
			license: "",
			licenseUrls: []
		}
	},
	create: async (options) => {
		const { default: OutputLyrics } = await import("./lyrics/output-lyrics")
		return new OutputLyrics(options)
	}
}