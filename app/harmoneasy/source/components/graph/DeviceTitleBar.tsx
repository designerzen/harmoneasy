import React, { useMemo, useState, useSyncExternalStore } from "react"
import {
	EVENT_CHAINS_UPDATED,
	EVENT_CONFIGURATION_CHANGED,
	EVENT_INPUTS_UPDATED,
	EVENT_OUTPUTS_UPDATED
} from "audiobus/events/event-constants"
import type AbstractInput from "audiobus/io/inputs/abstract-input"
import type { IAudioOutput } from "audiobus/io/outputs/output-interface"
import {
	createOutputChannelPicker,
	describeOutputReceiveChannels
} from "audiobus/io/outputs/output-channel-filter"
import { openNodeSettings, type NodeMenuAction } from "./node-menu"
import { globalMenuAction } from "./global-setting"
import { surfaceControlsAction } from "./control-surfaces"
import { subscribeVisualiserDisplay, visualiserMenuAction } from "./visualiser-panes"
import { visualiserDisplay } from "audiobus/io/output-definitions"
import { useChain } from "./ChainContext"
import { deviceDescription, deviceIcon } from "./element-icons"
import { resolveDeviceInfo } from "./node-info-guide"
import { ElementIcon } from "./ElementIcon"
import { NodeHeader } from "./NodeHeader"
import { DeviceDialog } from "./GraphDialogs"
import { MinimiseButton } from "./MinimiseButton"

export interface DeviceConnectionControl {
	connected: boolean
	onStart?: () => void
	onStop?: () => void
}

export function DeviceTitleBar({
	device,
	direction,
	expanded,
	compact,
	onMinimise,
	onExpand,
	onRemove,
	onMove,
	isMoving = false,
	connectionControl
}: {
	device: AbstractInput | IAudioOutput
	direction: "input" | "output"
	expanded: boolean
	compact: boolean
	onMinimise: () => void
	onExpand: () => void
	onRemove: () => void
	onMove?: () => void
	isMoving?: boolean
	connectionControl?: DeviceConnectionControl
}) {
	const { chain, manager: ioManager } = useChain()
	const [swapping, setSwapping] = useState(false)
	const inputs = direction === "input"
	const manager = inputs ? chain.inputManager : chain.outputManager
	const event = inputs ? EVENT_INPUTS_UPDATED : EVENT_OUTPUTS_UPDATED
	const enabled = useSyncExternalStore(
		(callback) => {
			manager.addEventListener(event, callback)
			return () => manager.removeEventListener(event, callback)
		},
		() =>
			inputs
				? chain.inputManager.isEnabled(device as AbstractInput)
				: chain.outputManager.isEnabled(device as IAudioOutput)
	)
	const global = useSyncExternalStore(
		(callback) => {
			ioManager.addEventListener(EVENT_CHAINS_UPDATED, callback)
			return () => ioManager.removeEventListener(EVENT_CHAINS_UPDATED, callback)
		},
		() => ioManager.isGlobalDevice(device)
	)
	const toggle = () => {
		if (inputs) {
			chain.setInputEnabled(device as AbstractInput, !enabled)
		} else {
			chain.outputManager.setEnabled(device as IAudioOutput, !enabled)
		}
	}
	const toggleText = enabled ? "On" : "Off"
	const toggleLabel = `${toggleText}: ${device.name} ${direction}`
	const expandLabel = expanded ? `Exit fullscreen ${direction}` : `Expand ${direction}`
	const description = deviceDescription(device, direction)
	const info = useMemo(() => resolveDeviceInfo(device, direction), [device, direction])
	const [channelsLabel, setChannelsLabel] = useState(() => describeOutputReceiveChannels(device))
	const settingsLabel = useSyncExternalStore(
		(callback) => {
			if (inputs || !(device instanceof EventTarget)) {
				return () => {}
			}
			device.addEventListener(EVENT_CONFIGURATION_CHANGED, callback)
			return () => device.removeEventListener(EVENT_CONFIGURATION_CHANGED, callback)
		},
		() => (inputs ? undefined : (device as IAudioOutput).settingsMenuLabel)
	)
	const display = useSyncExternalStore(subscribeVisualiserDisplay, () =>
		inputs ? undefined : visualiserDisplay(device)
	)
	const actions = useMemo<NodeMenuAction[]>(
		() => [
			globalMenuAction(device.name, global, (next) =>
				ioManager.setDeviceGlobal(chain, device, direction, next)
			),
			surfaceControlsAction(chain, device),
			...(inputs
				? []
				: [visualiserMenuAction(chain, device)].filter((action) => action !== undefined)),
			...(inputs
				? []
				: [
						...(settingsLabel &&
						typeof (device as IAudioOutput).createSettingsGui === "function"
							? [
									{
										label: settingsLabel,
										icon: "control",
										run: () => {
											void Promise.resolve(
												(device as IAudioOutput).createSettingsGui!()
											).then((content) =>
												openNodeSettings(
													settingsLabel.replace(/…$/, ""),
													content
												)
											)
										}
									}
								]
							: []),
						{
							label: `Channels: ${channelsLabel}`,
							icon: "Channels",
							run: () =>
								openNodeSettings(
									`${device.name} channels`,
									createOutputChannelPicker(device as IAudioOutput),
									() => setChannelsLabel(describeOutputReceiveChannels(device))
								)
						}
					])
		],
		[inputs, device, settingsLabel, channelsLabel, global, ioManager, chain, direction, display]
	)
	return (
		<>
			<NodeHeader
				enabled={enabled}
				description={description}
				info={info}
				removeLabel={global ? `Remove ${direction} from all chains` : `Remove ${direction}`}
				onRemove={onRemove}
				onSwap={() => setSwapping(true)}
				actions={actions}
				onMove={expanded ? undefined : onMove}
				isMoving={isMoving}
				title={
					<>
						<ElementIcon src={deviceIcon(device, direction)} title={description} />
						{device.name}
					</>
				}
			>
				<MinimiseButton compact={compact} direction={direction} onClick={onMinimise} />
				<button
					type="button"
					className="device-expand"
					onClick={onExpand}
					aria-expanded={expanded}
					title={expandLabel}
					aria-label={expandLabel}
				>
					<svg viewBox="0 0 24 24" aria-hidden="true">
						<path
							d={
								expanded
									? "M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6"
									: "M9 3H3v6m12-6h6v6M3 15v6h6m6 0h6v-6"
							}
						/>
					</svg>
				</button>
				{connectionControl &&
					(connectionControl.connected
						? connectionControl.onStop && (
								<button
									type="button"
									className="device-connection"
									aria-pressed={true}
									onClick={connectionControl.onStop}
									title={`Stop ${device.name}`}
									aria-label={`Stop ${device.name}`}
								>
									<svg viewBox="0 0 24 24" aria-hidden="true">
										<rect x="6" y="6" width="12" height="12" rx="1" />
									</svg>
									<span>Stop</span>
								</button>
							)
						: connectionControl.onStart && (
								<button
									type="button"
									className="device-connection"
									aria-pressed={false}
									onClick={connectionControl.onStart}
									title={`Start ${device.name}`}
									aria-label={`Start ${device.name}`}
								>
									<svg viewBox="0 0 24 24" aria-hidden="true">
										<path d="M8 5v14l11-7z" />
									</svg>
									<span>Start</span>
								</button>
							))}
				<button
					type="button"
					className="device-toggle"
					aria-pressed={enabled}
					disabled={Boolean(connectionControl && !connectionControl.connected)}
					onClick={toggle}
					title={`${enabled ? "Disable" : "Enable"} ${direction} in this chain`}
					aria-label={toggleLabel}
				>
					<svg viewBox="0 0 24 24" aria-hidden="true">
						<path d="M12 3v9m-5-7a8 8 0 1 0 10 0" />
					</svg>
					<span>{toggleText}</span>
				</button>
			</NodeHeader>
			{swapping && (
				<DeviceDialog
					direction={direction}
					replacing={device}
					onClose={() => setSwapping(false)}
				/>
			)}
		</>
	)
}