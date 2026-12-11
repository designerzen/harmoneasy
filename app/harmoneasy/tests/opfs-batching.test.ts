import { afterEach, expect, it, vi } from "vitest"
import { encodeAudioCommand } from "../../../packages/audiobus/commands/audio-command-encoder"
import { decodeAudioCommand } from "../../../packages/audiobus/commands/audio-command-decoder"
import { createAudioCommand } from "../../../packages/audiobus/commands/audio-command-factory"
import { NOTE_ON } from "../../../packages/audiobus/commands/commands"
import * as C from "../../../packages/audiobus/storage/opfs-constants"

afterEach(() => {
	vi.unstubAllGlobals()
	vi.resetModules()
})

it.each([false, true])(
	"serializes durable batches, reads and resets with sync access=%s",
	async (sync) => {
		vi.resetModules()
		const files = new Map<string, Uint8Array>()
		const writes = vi.fn()
		const handle = (name: string): any => ({
			name,
			async getFile() {
				const blob = new Blob([files.get(name)!])
				return Object.assign(blob, { name, lastModified: 1 })
			},
			async createWritable({ keepExistingData = false } = {}) {
				let buffer = keepExistingData ? files.get(name)!.slice() : new Uint8Array(),
					offset = 0
				return {
					async seek(at: number) {
						offset = at
					},
					async truncate(size: number) {
						buffer = buffer.slice(0, size)
					},
					async write(data: string | Uint8Array) {
						writes(name)
						const bytes =
							typeof data === "string" ? new TextEncoder().encode(data) : data
						const next = new Uint8Array(Math.max(buffer.length, offset + bytes.length))
						next.set(buffer)
						next.set(bytes, offset)
						buffer = next
						offset += bytes.length
					},
					async close() {
						files.set(name, buffer)
					},
					async abort() {}
				}
			},
			...(sync
				? {
						async createSyncAccessHandle() {
							return {
								getSize: () => files.get(name)!.length,
								read(buffer: Uint8Array, { at }: { at: number }) {
									const bytes = files.get(name)!.subarray(at, at + buffer.length)
									buffer.set(bytes)
									return bytes.length
								},
								write(buffer: Uint8Array, { at }: { at: number }) {
									writes(name)
									const next = new Uint8Array(
										Math.max(files.get(name)!.length, at + buffer.length)
									)
									next.set(files.get(name)!)
									next.set(buffer, at)
									files.set(name, next)
									return buffer.length
								},
								truncate(size: number) {
									files.set(name, files.get(name)!.slice(0, size))
								},
								flush() {},
								close() {}
							}
						}
					}
				: {})
		})
		const root = {
			async getFileHandle(name: string) {
				if (!files.has(name)) {
					files.set(name, new Uint8Array())
				}
				return handle(name)
			},
			async removeEntry(name: string) {
				files.delete(name)
			}
		}
		const pending = new Map<number, (value: any) => void>()
		const port = {
			onmessage: undefined as any,
			postMessage: (result: any) => {
				pending.get(result.id)!(result)
				pending.delete(result.id)
			}
		}
		vi.stubGlobal("self", port)
		vi.stubGlobal("navigator", { storage: { getDirectory: async () => root } })
		await import("../../../packages/audiobus/storage/opfs-storage.worker")
		let id = 0
		const send = (type: string, data = {}) =>
			new Promise<any>((resolve) => {
				pending.set(++id, resolve)
				port.onmessage({ data: { type, data, id } })
			})
		expect((await send(C.OPFS_MESSAGE_TYPE_INIT, { filename: "take" })).success).toBe(true)
		const commands = [60, 64, 67].map((number) =>
			encodeAudioCommand(createAudioCommand(NOTE_ON, number, number))
		)
		const appended = send(C.OPFS_MESSAGE_TYPE_APPEND_BATCH, { commands })
		const metadata = send(C.OPFS_MESSAGE_TYPE_SAVE_METADATA, {
			metadata: JSON.stringify({ name: "take", duration: 10 })
		})
		const flushed = send(C.OPFS_MESSAGE_TYPE_FLUSH)
		expect((await appended).success).toBe(true)
		await metadata
		expect((await flushed).success).toBe(true)
		expect(writes.mock.calls.filter(([name]) => name === "take")).toHaveLength(1)
		let read = await send(C.OPFS_MESSAGE_TYPE_READ)
		expect(read.commands.map((bytes: Uint8Array) => decodeAudioCommand(bytes).number)).toEqual([
			60, 64, 67
		])
		const recent = await send(C.OPFS_MESSAGE_TYPE_READ, { limit: 2 })
		expect(recent.count).toBe(3)
		expect(
			recent.commands.map((bytes: Uint8Array) => decodeAudioCommand(bytes).number)
		).toEqual([64, 67])
		// A new worker/session reads metadata from its sidecar, rather than in-memory state.
		await send(C.OPFS_MESSAGE_TYPE_INIT, { filename: "take" })
		expect((await send(C.OPFS_MESSAGE_TYPE_METADATA)).metadata).toEqual({
			name: "take",
			duration: 10
		})
		const cleared = send(C.OPFS_MESSAGE_TYPE_CLEAR)
		const next = send(C.OPFS_MESSAGE_TYPE_APPEND_BATCH, { commands: commands.slice(-1) })
		await cleared
		await next
		read = await send(C.OPFS_MESSAGE_TYPE_READ)
		expect(read.commands.map((bytes: Uint8Array) => decodeAudioCommand(bytes).number)).toEqual([
			67
		])
	}
)