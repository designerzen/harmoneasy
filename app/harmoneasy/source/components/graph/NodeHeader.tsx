import React, { useEffect, useRef } from "react"
import { createNodeMenu, type NodeMenuAction } from "./node-menu"
import { createNodeInfo } from "./node-info"
import type { NodeInfoEntry } from "./node-info-guide"

export function NodeHeader({
	title,
	removeLabel,
	onRemove,
	onSwap,
	onMove,
	isMoving = false,
	actions = [],
	children,
	enabled,
	description,
	info
}: {
	title: React.ReactNode
	removeLabel: string
	onRemove: () => void
	onSwap?: () => void
	onMove?: () => void
	isMoving?: boolean
	actions?: NodeMenuAction[]
	children: React.ReactNode
	enabled?: boolean
	description?: string
	info?: NodeInfoEntry
}) {
	const menuHost = useRef<HTMLDivElement>(null)
	const menuView = useRef<ReturnType<typeof createNodeMenu> | null>(null)
	const infoHost = useRef<HTMLDivElement>(null)
	const infoView = useRef<ReturnType<typeof createNodeInfo> | null>(null)
	const hasInfo = Boolean(info || description)
	const controls = React.Children.toArray(children)
	const controlClass = (child: React.ReactNode) =>
		React.isValidElement<{ className?: string }>(child) ? child.props.className : undefined
	useEffect(() => {
		const menu = createNodeMenu([])
		menuView.current = menu
		menuHost.current?.append(menu.element)
		return () => {
			menu.destroy()
			menuView.current = null
		}
	}, [])
	useEffect(() => {
		if (!hasInfo) {
			infoView.current?.destroy()
			infoView.current = null
			return
		}
		if (!infoView.current) {
			const view = createNodeInfo(info ?? description)
			infoView.current = view
			infoHost.current?.append(view.element)
		}
		return () => {
			infoView.current?.destroy()
			infoView.current = null
		}
	}, [hasInfo])
	useEffect(() => {
		infoView.current?.setInfo(info ?? description)
	}, [info, description])
	useEffect(() => {
		menuView.current?.setActions([
			...(onMove
				? [
						{
							label: isMoving ? "Cancel move" : "Move on canvas",
							className: "device-move",
							run: onMove
						}
					]
				: []),
			...(onSwap ? [{ label: "Swap", className: "device-swap", run: onSwap }] : []),
			...actions,
			{ label: removeLabel, className: "device-remove", run: onRemove }
		])
	}, [onMove, isMoving, onSwap, onRemove, removeLabel, actions])
	return (
		<header className="device-node-header node-actions" data-enabled={enabled}>
			<div className="device-title-controls nodrag nopan">
				<div className="node-actions-left">
					{controls.filter((child) =>
						["device-toggle", "device-connection"].includes(controlClass(child) ?? "")
					)}
				</div>
				<div className="node-actions-right">
					{onMove && (
						<button
							type="button"
							className="device-move-trigger"
							aria-pressed={isMoving}
							onClick={onMove}
							title={
								isMoving
									? "Cancel moving node on canvas"
									: "Click to move node on canvas (2-click placement)"
							}
							aria-label={isMoving ? "Cancel move on canvas" : "Move node on canvas"}
						>
							<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
								<path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3" />
							</svg>
						</button>
					)}
					{controls.filter(
						(child) =>
							!["device-toggle", "device-connection", "device-expand"].includes(
								controlClass(child) ?? ""
							)
					)}
					<div ref={menuHost} className="node-menu-host" />
					{controls.filter((child) => controlClass(child) === "device-expand")}
				</div>
			</div>
			{hasInfo ? (
				<div className="node-title-row">
					<h3 className="node-title-heading">{title}</h3>
					<div ref={infoHost} className="node-info-host nodrag nopan" />
				</div>
			) : (
				<h3 className="node-title-heading">{title}</h3>
			)}
		</header>
	)
}