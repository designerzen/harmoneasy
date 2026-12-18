import React, { useEffect, useRef } from "react"
import { mountVisualiserSettings } from "./visualiser-panes"

/** Thin wrapper: the settings are built imperatively, and the visualiser itself lives in its tab. */
export function VisualiserSettings({ device }: { device: any }) {
	const ref = useRef<HTMLDivElement>(null)
	useEffect(
		() => (ref.current ? mountVisualiserSettings(device, ref.current) : undefined),
		[device]
	)
	return <div ref={ref} className="visualiser-settings nodrag nowheel" />
}