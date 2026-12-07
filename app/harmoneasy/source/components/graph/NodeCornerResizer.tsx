import React from "react"
import { NodeResizeControl, ResizeControlVariant, type ControlPosition } from "@xyflow/react"

const CORNERS: ReadonlyArray<{ position: ControlPosition; label: string }> = [
	{ position: "top-left", label: "Resize from top-left corner" },
	{ position: "top-right", label: "Resize from top-right corner" },
	{ position: "bottom-left", label: "Resize from bottom-left corner" },
	{ position: "bottom-right", label: "Resize from bottom-right corner" }
]

export function NodeCornerResizer({
	enabled,
	minWidth = 240,
	minHeight = 160
}: {
	enabled: boolean
	minWidth?: number
	minHeight?: number
}) {
	if (!enabled) {
		return null
	}
	return (
		<>
			{CORNERS.map(({ position, label }) => (
				<NodeResizeControl
					key={position}
					position={position}
					variant={ResizeControlVariant.Handle}
					minWidth={minWidth}
					minHeight={minHeight}
					className={`graph-node-resize-corner graph-node-resize-${position} nodrag nopan`}
				>
					<span
						className="graph-node-resize-grip"
						title="Drag corner to resize"
						aria-label={label}
					>
						<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false">
							<path d="M2 10 L10 10 L10 2" />
							<path d="M5.5 10 L10 5.5" />
						</svg>
					</span>
				</NodeResizeControl>
			))}
		</>
	)
}
