import { DeviceGui } from "../DeviceGui"
import { VisualiserSettings } from "../VisualiserSettings"
import { opensInTab } from "audiobus/io/output-definitions"
import { subscribeVisualiserDisplay } from "../visualiser-panes"
import { NodeCornerResizer } from "../NodeCornerResizer"
import { deviceDescription } from "../element-icons"
import { DeviceTitleBar } from "../DeviceTitleBar"
import {
	EVENT_CONFIGURATION_CHANGED,
	EVENT_CONNECTION_CHANGED
} from "audiobus/events/event-constants"
import { deviceId } from "audiobus/io/device-definition"
import { useChain } from "../ChainContext"
import { Handle, Position } from "@xyflow/react"
import React, { useCallback, useState, useSyncExternalStore } from "react"
import { CONTROL_HANDLE } from "../control-surfaces"
import { hasAudibleOutput } from "../audio-levels"
import { AUDIO_HANDLE } from "../layout"
import { announceLive } from "../../../libs/dialog-utils"

import type { IAudioOutput } from "audiobus/io/outputs/output-interface"

export function OutputNode(props: any) {
	// This is awfully inefficient
	const { chain, chainId, manager: ioManager } = useChain()
	const output: IAudioOutput = props.data?.output
	const hasConnectMethod =
		output.requiresConnectionControl !== false && typeof output.connect === "function"
	const hasDisconnectMethod =
		output.requiresConnectionControl !== false && typeof output.disconnect === "function"
	const hasControls = hasConnectMethod || hasDisconnectMethod
	const isConnected = useSyncExternalStore(
		(callback) => {
			if (!(output instanceof EventTarget)) {
				return () => {}
			}
			output.addEventListener(EVENT_CONNECTION_CHANGED, callback)
			return () => output.removeEventListener(EVENT_CONNECTION_CHANGED, callback)
		},
		() => output.isConnected
	)

	const removeNode = useCallback(() => {
		ioManager.removeDevice(chain, output, "output")
	}, [output, chain, ioManager])

	const startOutput = useCallback(async () => {
		try {
			await output.connect?.()
			chain.dispatchEvent(new Event(EVENT_CONFIGURATION_CHANGED))
			announceLive(`${output.name} started.`)
		} catch (error) {
			console.error(error)
			announceLive(
				`Could not start ${output.name}: ${error instanceof Error ? error.message : String(error)}`,
				"assertive"
			)
		}
	}, [output, chain])

	const stopOutput = useCallback(async () => {
		try {
			await output.disconnect?.()
			chain.dispatchEvent(new Event(EVENT_CONFIGURATION_CHANGED))
			announceLive(`${output.name} stopped.`)
		} catch (error) {
			console.error(error)
			announceLive(
				`Could not stop ${output.name}: ${error instanceof Error ? error.message : String(error)}`,
				"assertive"
			)
		}
	}, [output, chain])

	const inTab = useSyncExternalStore(subscribeVisualiserDisplay, () => opensInTab(output))
	const [isDynamicGui, setIsDynamicGui] = useState(false)
	const isVertical = props.data?.layoutMode === "vertical"
	const isFullscreen = props.data?.isFullscreen || false
	const isCompact = Boolean(props.data?.isCompact) && !isFullscreen
	const isMoving = Boolean(props.data?.isMoving) && !isFullscreen
	const isResizable = isDynamicGui && !isFullscreen && !isCompact
	const onFullscreen = props.data?.onFullscreen
	const onMoveNode = props.data?.onMoveNode

	const handleFullscreen = useCallback(() => {
		if (onFullscreen) {
			onFullscreen(props.id)
		}
	}, [props.id, onFullscreen])

	return (
		<div
			data-midi-scope={`${chainId}:output:${deviceId(output)}`}
			className={`node-output graph-node can-remove ${output.audioInput ? "is-effect" : ""} ${hasControls ? "has-controls" : "no-controls"} ${isFullscreen ? "is-fullscreen" : ""} ${isCompact ? "is-compact" : ""} ${isMoving ? "is-moving-node" : ""} ${isResizable ? "is-resizable" : ""}`}
			title={deviceDescription(output, "output")}
		>
			<NodeCornerResizer enabled={isResizable} />
			<DeviceTitleBar
				device={output}
				direction="output"
				expanded={isFullscreen}
				compact={isCompact}
				isMoving={isMoving}
				onMove={onMoveNode ? () => onMoveNode(props.id) : undefined}
				onMinimise={() => props.data.onMinimise?.(props.id)}
				onExpand={handleFullscreen}
				onRemove={removeNode}
				connectionControl={
					hasControls
						? {
								connected: isConnected,
								onStart: hasConnectMethod ? startOutput : undefined,
								onStop: hasDisconnectMethod ? stopOutput : undefined
							}
						: undefined
				}
			/>
			{ioManager.isGlobalDevice(output) ? (
				<small>Global device</small>
			) : (
				(ioManager.devices.find((entry) => entry.device === output)?.chains.size ?? 0) >
					1 && <small>Shared device</small>
			)}
			<p className="sr-only">{props.data.label}</p>

			{/* Injected content from the nodes */}
			{inTab ? (
				<VisualiserSettings device={output} />
			) : (
				<DeviceGui
					device={output}
					expanded={isFullscreen}
					disabled={hasControls && !isConnected}
					onDynamicChange={setIsDynamicGui}
				/>
			)}

			{!isFullscreen && (
				<Handle
					type="target"
					id={output.audioInput ? "audio-in" : undefined}
					position={isVertical ? Position.Top : Position.Left}
					tabIndex={0}
					// oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- React Flow Handle owns its div for drag connections; Graph handles Enter/Space.
					role="button"
					aria-label={
						output.audioInput ? `${output.name} audio in` : `${output.name} input`
					}
				/>
			)}
			{!isFullscreen && (
				<Handle
					type="source"
					id={AUDIO_HANDLE}
					position={isVertical ? Position.Bottom : Position.Right}
					isConnectable={true}
					// Always mounted so the speaker edge finds it if an engine gains audio later.
					style={{ visibility: hasAudibleOutput(output) ? undefined : "hidden" }}
					tabIndex={hasAudibleOutput(output) ? 0 : -1}
					// oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- React Flow Handle owns its div for drag connections; Graph handles Enter/Space.
					role="button"
					aria-label={`${output.name} audio out`}
				/>
			)}
			{!isFullscreen && (
				<>
					<span
						className={`control-connector-label ${isVertical ? "" : "control-connector-label-bottom"}`}
					>
						Controls
					</span>
					<Handle
						type="source"
						id={CONTROL_HANDLE}
						position={isVertical ? Position.Right : Position.Bottom}
						style={isVertical ? { top: "80%" } : { left: "80%" }}
						className="control-connector"
						tabIndex={0}
						// oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- React Flow Handle owns its div for drag connections; Graph handles Enter/Space.
						role="button"
						aria-label={`${output.name} controls`}
					/>
				</>
			)}
		</div>
	)
}