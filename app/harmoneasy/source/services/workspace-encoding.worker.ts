import { compressToBase64, compressToEncodedURIComponent } from "lz-string"

let previous: string | undefined
let io: string
self.onmessage = ({
	data
}: MessageEvent<{ revision: number; serialized: string; state: Record<string, unknown> }>) => {
	try {
		if (data.serialized !== previous) {
			io = "workspace:" + compressToBase64(data.serialized)
			previous = data.serialized
		}
		const fragment = compressToEncodedURIComponent(JSON.stringify({ ...data.state, io }))
		self.postMessage({ revision: data.revision, io, fragment })
	} catch (error) {
		self.postMessage({ revision: data.revision, error: String(error) })
	}
}