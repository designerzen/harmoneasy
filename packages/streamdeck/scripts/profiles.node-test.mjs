import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { inflateRawSync } from "node:zlib"
import { test } from "node:test"
import {
	DECKS,
	MODES,
	SCREENS,
	hotkeyCodes,
	pageFolder,
	profileFiles,
	profilePath,
	zip,
	loadShared
} from "./make-profiles.mjs"

function unzip(archive) {
	const end = archive.length - 22
	assert.equal(archive.readUInt32LE(end), 0x06054b50)
	const count = archive.readUInt16LE(end + 10),
		files = new Map()
	let offset = archive.readUInt32LE(end + 16)
	for (let index = 0; index < count; index++) {
		assert.equal(archive.readUInt32LE(offset), 0x02014b50)
		const length = archive.readUInt16LE(offset + 28),
			local = archive.readUInt32LE(offset + 42)
		const name = archive.toString("utf8", offset + 46, offset + 46 + length)
		const size = archive.readUInt32LE(local + 18),
			start = local + 30 + archive.readUInt16LE(local + 26)
		files.set(name, inflateRawSync(archive.subarray(start, start + size)))
		offset += 46 + length
	}
	return files
}
const shared = await loadShared()
const keyEvent = (action) => {
	const hotkey = action.Settings.Hotkeys[0]
	const numeric = hotkey.NativeCode >= 48 && hotkey.NativeCode <= 57
	assert.ok(numeric || (hotkey.NativeCode >= 0x7c && hotkey.NativeCode <= 0x87))
	const code = numeric ? `Digit${hotkey.NativeCode - 48}` : `F${hotkey.NativeCode - 0x6f}`
	assert.equal(hotkey.QTKeyCode, hotkeyCodes(code).qt)
	assert.equal(hotkey.VKeyCode, hotkey.NativeCode)
	assert.equal(
		hotkey.KeyModifiers,
		Number(hotkey.KeyShift) + Number(hotkey.KeyCtrl) * 2 + Number(hotkey.KeyOption) * 4
	)
	assert.equal(hotkey.KeyCmd, false)
	return {
		code,
		shiftKey: hotkey.KeyShift,
		ctrlKey: hotkey.KeyCtrl,
		altKey: hotkey.KeyOption,
		metaKey: false
	}
}
const steps = (action) => action.Actions?.[0].Actions ?? [action]

test("page folders and function-key codes match the native formats", () => {
	assert.equal(pageFolder("76f0d4d7-4191-4557-ab64-5df1eae51aac"), "EROD9LQ1I52LFAR4BNOVLP8QLGZ")
	assert.deepEqual(hotkeyCodes("F13"), { native: 0x7c, qt: 0x0100003c })
	assert.deepEqual(hotkeyCodes("F24"), { native: 0x87, qt: 0x01000047 })
	for (const key of ["KeyA", "F12", "F25"]) {
		assert.throws(() => hotkeyCodes(key))
	}
})

for (const deck of DECKS) {
	test(`${deck.id}: the downloadable ZIP opens on Home and contains every reachable mode screen`, () => {
		const archive = readFileSync(profilePath(deck)),
			files = unzip(archive)
		assert.ok(
			archive.equals(zip(profileFiles(shared, deck))),
			"Regenerate profiles after changing artwork or layouts"
		)
		const name = [...files.keys()].find((name) => /^[^/]+\/manifest\.json$/.test(name))
		const prefix = name.split("/")[0],
			profile = JSON.parse(files.get(name))
		assert.equal(profile.Device.Model, deck.model)
		assert.equal(profile.Pages.Pages.length, 6)
		assert.equal(profile.Pages.Current, profile.Pages.Default)
		assert.equal(profile.Pages.Default, profile.Pages.Pages[0])
		for (const [index, screen] of SCREENS.entries()) {
			const folder = `${prefix}/Profiles/${pageFolder(profile.Pages.Pages[index])}`
			const page = JSON.parse(files.get(`${folder}/manifest.json`))
			const state = {
				mode: screen === "home" ? "pads" : screen,
				root: 48,
				scale: "major",
				columns: deck.columns,
				rows: deck.rows
			}
			const layout = (screen === "home" ? shared.deckMenuLayout : shared.deckLayout)(state)
			const actions = page.Controllers[0].Actions
			assert.equal(
				Object.keys(actions).length,
				layout.filter((key) => key.kind !== "empty").length
			)
			for (const key of layout.filter((key) => key.kind !== "empty")) {
				const action = actions[`${key.column},${key.row}`]
				assert.equal(
					action.States[0].ShowTitle,
					false,
					"labels and icons are embedded once"
				)
				const png = files.get(`${folder}/${action.States[0].Image}`)
				assert.ok(png)
				assert.equal(png.subarray(1, 4).toString(), "PNG")
				assert.equal(png.readUInt32BE(16), 144)
				if (key.kind === "play") {
					const [select, play] = steps(action)
					assert.equal(shared.deckNavigation(keyEvent(select)), `mode-${screen}`)
					const event = keyEvent(play)
					if (key.trigger) {
						assert.equal(event.code, `Digit${key.trigger}`)
						assert.equal(event.ctrlKey || event.altKey || event.shiftKey, false)
					} else {
						assert.deepEqual(shared.deckPosition(event, deck.columns, deck.rows), {
							column: key.column,
							row: key.row
						})
					}
				} else if (key.control === "home" || key.control.startsWith("mode-")) {
					const [select, navigate] = steps(action)
					assert.equal(navigate.UUID, "com.elgato.streamdeck.profile.rotate")
					assert.equal(navigate.Settings.ProfileUUID, prefix.replace(".sdProfile", ""))
					const target = key.control === "home" ? "home" : key.control.slice(5)
					assert.equal(navigate.Settings.PageIndex, SCREENS.indexOf(target) + 1)
					assert.equal(shared.deckNavigation(keyEvent(select)), key.control)
				} else if (key.control !== "guide") {
					keyEvent(action)
				}
			}
			if (screen !== "home") {
				assert.ok(layout.some((key) => key.control === "home"))
			}
		}
	})
}

test("all exported text and icons exceed 7:1 contrast across modes, scales, roots and pressed states", () => {
	const cases = DECKS.flatMap((deck) =>
		MODES.flatMap((mode) =>
			shared.DECK_SCALES.flatMap((scale) =>
				[12, 48, 96].map((root) => ({ ...deck, mode, scale: scale.id, root }))
			)
		)
	)
	for (const state of cases) {
		for (const key of [...shared.deckLayout(state), ...shared.deckMenuLayout(state)]) {
			for (const lit of [false, true]) {
				const colours = shared.keyColours(key, lit)
				assert.ok(
					shared.contrastRatio(colours.face, colours.text) >= 7,
					`${state.mode} ${key.label}`
				)
				if (key.kind !== "empty") {
					assert.ok(key.icon, key.label)
				}
			}
		}
	}
})