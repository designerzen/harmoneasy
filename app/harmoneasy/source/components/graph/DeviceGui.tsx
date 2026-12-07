import React, { useEffect, useRef } from "react"
import { mountDeviceGui } from "./device-gui-views"

export function DeviceGui({
	device,
	expanded = false,
	onDynamicChange
}: {
	device: any
	expanded?: boolean
	onDynamicChange?: (dynamic: boolean) => void
}) {
	const ref = useRef<HTMLDivElement>(null)
	useEffect(
		() =>
			ref.current ? mountDeviceGui(device, ref.current, expanded, onDynamicChange) : undefined,
		[device, expanded, onDynamicChange]
	)
	return (
		<div
			ref={ref}
			className="device-gui-host nodrag nowheel"
			data-expanded={expanded ? "" : undefined}
		/>
	)
}