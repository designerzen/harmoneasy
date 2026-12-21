export const SITE_NAME = "Harmoneasy"
export const DEFAULT_SITE_URL = "https://designerzen.github.io/harmoneasy/"
export const CLOUDFLARE_SITE_URL = "https://harmoneasy.pages.dev/"
export const DEFAULT_SOCIAL_IMAGE_PATH = "social-preview.png"
export const DEFAULT_SOCIAL_IMAGE_ALT =
	"Harmoneasy's music workspace with connected MIDI inputs, transformations, and instruments."
export const DEFAULT_DESCRIPTION =
	"Make music together in your browser. Transform, quantize, and harmonize live MIDI with Harmoneasy."

export function escapeHtml(value) {
	return String(value).replace(
		/[&<>"']/g,
		(character) =>
			({
				"&": "&amp;",
				"<": "&lt;",
				">": "&gt;",
				'"': "&quot;",
				"'": "&#39;"
			})[character]
	)
}

export function siteRootUrl(env = process.env) {
	const configured = env?.SITE_URL?.trim()
	if (configured) {
		return configured.endsWith("/") ? configured : `${configured}/`
	}
	if (env?.CF_PAGES === "1") {
		return CLOUDFLARE_SITE_URL
	}
	return DEFAULT_SITE_URL
}

export function canonicalUrl(route = "", siteUrl = siteRootUrl()) {
	const root = siteUrl.endsWith("/") ? siteUrl : `${siteUrl}/`
	const cleaned = String(route).replace(/^\/+/, "")
	if (!cleaned) {
		return root
	}
	if (/\.[a-z0-9]+$/i.test(cleaned) || cleaned.endsWith("/")) {
		return `${root}${cleaned}`
	}
	return `${root}${cleaned}/`
}

export function truncateDescription(text, maxLength = 200) {
	const normalized = String(text ?? "")
		.replace(/\s+/g, " ")
		.trim()
	if (normalized.length <= maxLength) {
		return normalized
	}
	const slice = normalized.slice(0, maxLength)
	const sentenceEnd = Math.max(
		slice.lastIndexOf(". "),
		slice.lastIndexOf("! "),
		slice.lastIndexOf("? ")
	)
	if (sentenceEnd >= Math.floor(maxLength * 0.45)) {
		return slice.slice(0, sentenceEnd + 1).trim()
	}
	const wordEnd = slice.lastIndexOf(" ")
	const cut = wordEnd >= Math.floor(maxLength * 0.5) ? slice.slice(0, wordEnd) : slice
	return `${cut.replace(/[,;:\s]+$/, "")}…`
}

function formatTransformerName(type) {
	return String(type).replace(/-/g, " ").trim()
}

function presetTransformers(page) {
	const chains = page?.workspace?.chains
	if (!Array.isArray(chains)) {
		return []
	}
	const seen = new Set()
	const names = []
	for (const chain of chains) {
		if (typeof chain?.transformers !== "string") {
			continue
		}
		let parsed
		try {
			parsed = JSON.parse(chain.transformers)
		} catch {
			continue
		}
		if (!Array.isArray(parsed)) {
			continue
		}
		for (const step of parsed) {
			let data = step
			if (typeof step === "string") {
				try {
					data = JSON.parse(step)
				} catch {
					continue
				}
			}
			const label = data?.type ? formatTransformerName(data.type) : ""
			if (label && !seen.has(label.toLowerCase())) {
				seen.add(label.toLowerCase())
				names.push(label)
			}
		}
	}
	return names
}

export function presetSocialMeta(page, route, siteUrl = siteRootUrl()) {
	const name = String(page?.name ?? SITE_NAME).trim() || SITE_NAME
	const rawDescription = String(page?.description ?? "")
		.replace(/\s+/g, " ")
		.trim()
	const baseDescription = rawDescription || `Open the ${name} preset in ${SITE_NAME}.`
	let description = baseDescription
	if (rawDescription && rawDescription.length <= 130) {
		const details = []
		const bpm = page?.clock?.bpm
		if (typeof bpm === "number" && Number.isFinite(bpm) && !/\bBPM\b/i.test(rawDescription)) {
			details.push(`${bpm} BPM`)
		}
		const lower = rawDescription.toLowerCase()
		const transformers = presetTransformers(page).filter(
			(label) => !lower.includes(label.toLowerCase())
		)
		if (transformers.length > 0) {
			details.push(transformers.slice(0, 4).join(", "))
		}
		if (details.length > 0) {
			const punctuated = /[.!?]$/.test(rawDescription) ? rawDescription : `${rawDescription}.`
			const enriched = `${punctuated} (${details.join(" · ")})`
			if (enriched.length <= 200) {
				description = enriched
			}
		}
	}
	description = truncateDescription(description, 200)
	const altSummary = truncateDescription(baseDescription, 140)
	const imageAlt = `${name} preset in ${SITE_NAME}: ${altSummary}`
	return {
		title: `${name} · ${SITE_NAME}`,
		description,
		url: canonicalUrl(route, siteUrl),
		image: canonicalUrl(DEFAULT_SOCIAL_IMAGE_PATH, siteUrl),
		imageAlt
	}
}

export function socialMetaTags({
	title,
	description,
	url,
	image,
	imageAlt = DEFAULT_SOCIAL_IMAGE_ALT,
	siteName = SITE_NAME,
	type = "website",
	includeTitle = false,
	includeDescription = false,
	includeCanonical = true
}) {
	const lines = []
	if (includeTitle) {
		lines.push(`<title>${escapeHtml(title)}</title>`)
	}
	if (includeDescription) {
		lines.push(`<meta name="description" content="${escapeHtml(description)}" />`)
	}
	if (includeCanonical && url) {
		lines.push(`<link rel="canonical" href="${escapeHtml(url)}" />`)
	}
	lines.push(
		`<meta property="og:type" content="${escapeHtml(type)}" />`,
		`<meta property="og:site_name" content="${escapeHtml(siteName)}" />`,
		`<meta property="og:title" content="${escapeHtml(title)}" />`,
		`<meta property="og:description" content="${escapeHtml(description)}" />`
	)
	if (url) {
		lines.push(`<meta property="og:url" content="${escapeHtml(url)}" />`)
	}
	if (image) {
		lines.push(
			`<meta property="og:image" content="${escapeHtml(image)}" />`,
			`<meta property="og:image:type" content="image/png" />`,
			`<meta property="og:image:width" content="1200" />`,
			`<meta property="og:image:height" content="630" />`,
			`<meta property="og:image:alt" content="${escapeHtml(imageAlt)}" />`
		)
	}
	lines.push(
		`<meta name="twitter:card" content="summary_large_image" />`,
		`<meta name="twitter:title" content="${escapeHtml(title)}" />`,
		`<meta name="twitter:description" content="${escapeHtml(description)}" />`
	)
	if (image) {
		lines.push(
			`<meta name="twitter:image" content="${escapeHtml(image)}" />`,
			`<meta name="twitter:image:alt" content="${escapeHtml(imageAlt)}" />`
		)
	}
	return lines.join("\n")
}

export function applySocialMeta(html, meta) {
	const headClose = html.search(/<\/head>/i)
	if (headClose === -1) {
		return html
	}
	const headOpen = html.search(/<head\b[^>]*>/i)
	const headStart = headOpen === -1 ? 0 : headOpen
	let head = html.slice(headStart, headClose)
	head = head
		.replace(/\s*<title>[\s\S]*?<\/title>/gi, "")
		.replace(/\s*<meta\b[^>]*\bname=["']description["'][^>]*\/?>/gi, "")
		.replace(/\s*<link\b[^>]*\brel=["']canonical["'][^>]*\/?>/gi, "")
		.replace(/\s*<meta\b[^>]*\bproperty=["']og:[^"']+["'][^>]*\/?>/gi, "")
		.replace(/\s*<meta\b[^>]*\bname=["']twitter:[^"']+["'][^>]*\/?>/gi, "")
	const block = `\n${socialMetaTags({
		...meta,
		includeTitle: true,
		includeDescription: true,
		includeCanonical: true
	})}\n`
	return `${html.slice(0, headStart)}${head}${block}${html.slice(headClose)}`
}