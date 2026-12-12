import LZString from "lz-string"

const STATE_FRAGMENT_KEY = "harmoneasy-state"
// Route/composition parameters are link identity, not legacy workspace state.
const LINK_KEYS = new Set(
	"player lock access play stream-deck room room-setup sync-bundle parts-route v preset setup mode chain inputs outputs transformers inputs-mode outputs-mode transformers-mode midi playback track loop bpm swing divisions bars name description config".split(
		" "
	)
)

export const createStateURL = (options: unknown, location = window.location.href) => {
	return createEncodedStateURL(
		LZString.compressToEncodedURIComponent(JSON.stringify(options)),
		location
	)
}

/** Use the same bookmark format when compression is performed by a worker. */
export const createEncodedStateURL = (encoded: string, location = window.location.href) => {
	const url = new URL(location)
	const fragment = new URLSearchParams(url.hash.slice(1))
	fragment.set(STATE_FRAGMENT_KEY, encoded)
	// Fragments survive sharing and reloads without being sent to the server.
	for (const key of [...url.searchParams.keys()]) {
		if (!LINK_KEYS.has(key) && !key.startsWith("utm_")) {url.searchParams.delete(key)}
	}
	url.hash = fragment.toString()
	return url
}

/**
 * Convert a URL query value into a JS data type by inferring the type
 * @param {Any} JavaScript data type (eg. String, Number, Boolean, Array, Object)
 */
const guessType = (value: unknown) => {
	if (typeof value === "string") {
		const lower = value.toLowerCase()

		// check to see if it is a number masquerading as a string
		if (!isNaN(parseFloat(value))) {
			return parseFloat(value)
		}

		// check for bool and such
		if (lower === "true" || lower === "yes") {
			return true
		} else if (lower === "false" || lower === "no") {
			return false
		}

		return value
	} else if (Array.isArray(value)) {
		// Array convert the array to a string?
		// convert booleans from 1 / 0 ?
		return value.toString()
	} else {
		return value
	}
}

/**
 *  Convert a string into a JS data type by inferring the type
 * @param {Any} JavaScript data type (eg. String, Number, Boolean, Array, Object)
 */
export const parseType = (value: unknown): unknown => {
	// check to see if the string is also an array...
	if (typeof value === "string") {
		if (!isNaN(parseFloat(value))) {
			return parseFloat(value)
		} else if (value.toLowerCase() === "true") {
			return true
		} else if (value === "false") {
			return false
		} else if (value.indexOf(",") >= 0) {
			// this is a comma seperated list array...
			return value.split(",").map((entry) => parseType(entry))
		} else {
			return value
		}
	} else if (Array.isArray(value)) {
		// Array convert the array to a string?
		// convert booleans from 1 / 0 ?
		return value.toString()
	} else {
		// God only knows
		return value
	}
}

/**
 *  Fetch the current URL query as an object
 * @returns {URLSearchParams} URL States
 */
const fetchStateFromURL = () => {
	return new URLSearchParams(window.location.search)
}

/**
 * This takes a snapshot of the url and takes and queries
 * then it will take apart and create an object
 * and return a merged subset
 * @returns {Object} URL State Object
 */
export const getLocationSettings = (defaultOptions: Record<string, unknown> | null) => {
	{
		const urlParams = fetchStateFromURL()
		const locationOptions: Record<string, unknown> = Object.assign({}, defaultOptions)
		for (const [key, value] of urlParams) {
			// NB. ensure we data type these
			locationOptions[key] = guessType(value)
			// console.log(`${key}:${value}`)
		}
		const payload = new URLSearchParams(window.location.hash.slice(1)).get(STATE_FRAGMENT_KEY)
		if (payload) {
			try {
				const decoded = LZString.decompressFromEncodedURIComponent(payload)
				const saved = decoded && JSON.parse(decoded)
				if (saved && typeof saved === "object" && !Array.isArray(saved)) {
					Object.assign(locationOptions, saved)
				}
			} catch {
				// Invalid bookmarks must not prevent startup with defaults.
			}
		}
		//console.log(`query:${locationOptions}`)
		return locationOptions
	}
}

/**
 * This takes a state and creates a URL query string
 * @returns {String} Query String with current state
 */
export const createQueryString = (
	options: string | string[][] | Record<string, string> | URLSearchParams | undefined
) => {
	return new URLSearchParams(options).toString()
}

/**
 * This takes a snapshot of the url and queries
 * then it will take apart and create an object
 * and return a merged subset
 * @returns {String} URL with current state
 */
export const getShareLink = (options: any) => {
	return createStateURL(options).href
}

/**
 * This attempts to determine where the user came from
 * and to create class names that can create custom versions
 * so long as they maintin their urls (ie. not use shortlinks)
 * @returns {String} Refering URL
 */
export const getReferer = () => {
	const ref = document.referrer
	// check against our list
	return ref || document.location || "interface.place"
}

/**
 * This attempts to determine which domain the user came from
 * @returns {String} Refering hostname
 */
export const getRefererHostname = () => {
	const referrer = new URL(String(getReferer()))
	// now strip out everything but the location
	// check against our list
	return referrer.hostname
}

/**
 *
 * @returns {Array<String>} location path
 */
export const getEditionFromURL = () => {
	const domain = new URL(document.location.href)
	return domain.pathname.replace("/", "").split("/")
}

/**
 * Reload the current page with the current state or
 * optionally a new state to be merged
 * @param {Object} options New state to set on reload
 */
export const refresh = (options: any) => {
	if (options) {
		addToHistory(options)
	}
	window.location.reload()
}

/**
 * Reloads current page in secure mode (as cameras need a certificate)
 */
export const forceSecure = (debug = false) => {
	if (!debug && location.hostname !== "localhost" && location.protocol !== "https:") {
		location.protocol = "https:"
	}
	return false
}

/**
 * Changes options in the URL so that state survives refreshes
 * @param {Object} options New state to set on location
 * @param {String} title Optional history title
 */
export const addToHistory = (options: Record<string, unknown>, title = "") => {
	const saved = { ...getLocationSettings({}), ...options }
	const url = createStateURL(saved)
	window.history.pushState(saved, title, url)
}