import React, { useEffect, useRef } from "react"
import { GUI_PRIORITY, mountDeviceGui } from "./device-gui-views"

export function DeviceGui({
	device,
	expanded = false,
	disabled = false,
	onDynamicChange
}: {
	device: any
	expanded?: boolean
	disabled?: boolean
	onDynamicChange?: (dynamic: boolean) => void
}) {
	const ref = useRef<HTMLDivElement>(null)
	useEffect(
		() =>
			ref.current
				? mountDeviceGui(
						device,
						ref.current,
						expanded ? GUI_PRIORITY.focused : GUI_PRIORITY.node,
						onDynamicChange
					)
				: undefined,
		[device, expanded, onDynamicChange]
	)
	useEffect(() => {
		if (ref.current) {
			ref.current.inert = disabled
		}
	}, [disabled])
	return (
		<div
			ref={ref}
			className="device-gui-host nodrag nowheel"
			data-expanded={expanded ? "" : undefined}
			data-disabled={disabled ? "" : undefined}
			aria-disabled={disabled || undefined}
		/>
	)
}