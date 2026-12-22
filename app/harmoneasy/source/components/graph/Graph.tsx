import { GraphControls } from "./GraphControls"
import {
	EVENT_CONTROL_SURFACE_MINIMISE,
	EVENT_VISIBILITY_CHANGE
} from "audiobus/events/event-constants"
import { ChainContext, GraphVisibilityContext, useChain } from "./ChainContext"
import type IOChainManager from "audiobus/io/IO-chain-manager"
import "@xyflow/react/dist/style.css"

import React, { useState, useCallback, useEffect, useRef, useMemo, useLayoutEffect } from "react"
import { createPortal } from "react-dom"
import {
	ReactFlow,
	ReactFlowProvider,
	NodeChangeset,
	EdgeChangeset,
	type Edge,
	type Connection,
	useReactFlow,
	useReactFlowStoreApi,
	useNodesInitialized
} from "@xyflow/react"

import { AnimatedSVGEdge } from "./AnimatedSVGEdge.tsx"
import { StartNode } from "./nodes/StartNode.tsx"
import { EndNode } from "./nodes/EndNode.tsx"
import { SpeakerNode } from "./nodes/SpeakerNode.tsx"
import { AudioSignalEdge } from "./AudioSignalEdge.tsx"
import { SectionDividers } from "./SectionDividers.tsx"
import { InputNode } from "./nodes/InputNode.tsx"
import { OutputNode } from "./nodes/OutputNode.tsx"
import { TransformerNode } from "./nodes/TransformerNode.tsx"
import { AddTransformerNode } from "./nodes/AddTransformerNode.tsx"
import { ControlSurfaceNode } from "./nodes/ControlSurfaceNode"
import { AddControlSurfaceNode } from "./nodes/AddControlSurfaceNode"
import {
	CONTROL_HANDLE,
	SURFACE_HANDLE,
	controlComponentId,
	disconnectSurface,
	removeSurface,
	selectSurfaceControls
} from "./control-surfaces"
import {
	bezierPreviewPath,
	buildConnectionCandidate,
	describeConnectionStory,
	describeHandleAction,
	handleKey,
	inferConnectionIntent,
	nudgePosition,
	type HandleDescriptor,
	type PendingConnection,
	type PendingNodeMove
} from "./graph-interactions"
import { announceLive } from "../../libs/dialog-utils"
import { loadDialogGadget, onDialogClose } from "control-surface/dialog"

import {
	DEFAULT_GRAPH_OPTIONS,
	DEFAULT_VIEWPORT_OPTIONS,
	DEFAULT_LAYOUT_MODE,
	READABLE_FIT_OPTIONS,
	FIT_TOP_MARGIN
} from "./options.ts"

import { reconcileGraphNodes, reuseGraphItems, watchGraphStructure } from "./graph-updates"

import {
	getStructure,
	layoutMeasuredNodes,
	initialEdges,
	initialNodes,
	type GraphNode
} from "./layout.ts"

const nodeTypes = {
	start: StartNode,
	end: EndNode,
	speaker: SpeakerNode,
	input: InputNode,
	output: OutputNode,
	transformer: TransformerNode,
	addTransformer: AddTransformerNode,
	controlSurface: ControlSurfaceNode,
	addControlSurface: AddControlSurfaceNode
}

const edgeTypes = {
	animatedSvg: AnimatedSVGEdge,
	audioSignal: AudioSignalEdge
}

function FlowComponent({ isFront, focusRequest }: { isFront: boolean; focusRequest: number }) {
	const { chain, chainId, manager } = useChain()
	const [nodes, setNodes] = useState(initialNodes)
	const currentNodes = useRef(nodes)
	useLayoutEffect(() => {
		currentNodes.current = nodes
	}, [nodes])
	const [edges, setEdges] = useState(initialEdges)
	const [layoutMode, setLayoutMode] = useState(chain.options.graphLayout ?? DEFAULT_LAYOUT_MODE)
	const { fitView, getNodes, getNodesBounds, getViewport, setViewport, screenToFlowPosition } =
		useReactFlow()
	const { viewportStore } = useReactFlowStoreApi()
	const flowWrapperRef = useRef<HTMLDivElement | null>(null)
	const handlePointerStart = useRef<{ x: number; y: number } | null>(null)
	const handleDragged = useRef(false)
	const savedViewport = useRef<ReturnType<typeof getViewport> | null>(null)
	const fittedLayout = useRef<string | null>(null)
	const fittedFocusRequest = useRef(-1)
	const nodesInitialized = useNodesInitialized()
	const [fullscreenNodeId, setFullscreenNodeId] = useState<string | null>(null)
	const [compactNodeIds, setCompactNodeIds] = useState<Set<string>>(() => new Set())
	const [pendingConnection, setPendingConnection] = useState<PendingConnection | null>(null)
	const [wireOrigin, setWireOrigin] = useState<{ x: number; y: number } | null>(null)
	const [wireTarget, setWireTarget] = useState<{ x: number; y: number } | null>(null)
	const [pendingMoveNode, setPendingMoveNode] = useState<PendingNodeMove | null>(null)
	const [movePointer, setMovePointer] = useState<{ x: number; y: number } | null>(null)
	const controlDialogs = useRef(new Set<{ destroy(): void }>())
	useEffect(() => {
		const minimise = (event: Event) => {
			const surfaceId = (event as CustomEvent<string>).detail
			setCompactNodeIds(
				(previous) => new Set([...previous, `${chainId}:control-surface-${surfaceId}`])
			)
		}
		chain.addEventListener(EVENT_CONTROL_SURFACE_MINIMISE, minimise)
		return () => chain.removeEventListener(EVENT_CONTROL_SURFACE_MINIMISE, minimise)
	}, [chain, chainId])
	useEffect(
		() => () => {
			for (const dialog of controlDialogs.current) {
				dialog.destroy()
			}
		},
		[]
	)

	useEffect(() => {
		if (!isFront) {
			return
		}
		return watchGraphStructure(chain, () => {
			const mode = chain.options.graphLayout ?? DEFAULT_LAYOUT_MODE
			setLayoutMode(mode)
			const structure = getStructure(chain, true, true, mode, chainId, false)
			setNodes((previous) => reconcileGraphNodes(previous, structure.nodes, mode))
			setEdges((previous) => reuseGraphItems(previous, structure.edges))
		})
	}, [chain, chainId, isFront])

	const measuredSizes = nodes
		.map((node) => `${node.id}:${node.measured?.width}:${node.measured?.height}`)
		.join("|")
	useEffect(() => {
		if (!nodesInitialized || fullscreenNodeId || !isFront) {
			return
		}
		if (savedViewport.current) {
			void setViewport(savedViewport.current)
			savedViewport.current = null
			return
		}
		// Preserve the user's pan and zoom during structure and size updates.
		if (fittedLayout.current === layoutMode && fittedFocusRequest.current === focusRequest) {
			return
		}
		const frame = requestAnimationFrame(() => {
			fittedLayout.current = layoutMode
			fittedFocusRequest.current = focusRequest
			void fitView(READABLE_FIT_OPTIONS).then(() => {
				const { x, zoom } = getViewport()
				const bounds = getNodesBounds(getNodes())
				if (bounds.height * zoom > viewportStore.getState().height) {
					void setViewport({ x, y: FIT_TOP_MARGIN - bounds.y * zoom, zoom })
				}
			})
		})
		return () => cancelAnimationFrame(frame)
	}, [
		nodesInitialized,
		layoutMode,
		fitView,
		setViewport,
		measuredSizes,
		fullscreenNodeId,
		isFront,
		focusRequest
	])

	const onNodesChange = useCallback(
		(changes: NodeChangeset<GraphNode>) => {
			const list = changes.toArray()
			const filtered = new NodeChangeset(list.filter((change) => change.type !== "remove"))
			const activelyResizing = list.some(
				(change) => change.type === "dimensions" && change.resizing === true
			)
			const resized = list.some(
				(change) => change.type === "dimensions" && change.resizing !== true
			)
			setNodes((snapshot) => {
				const next = filtered.applyTo(snapshot)
				return resized && !activelyResizing && !fullscreenNodeId
					? layoutMeasuredNodes(next, layoutMode)
					: next
			})
		},
		[layoutMode, fullscreenNodeId]
	)
	const onEdgesChange = useCallback((changes: EdgeChangeset) => {
		const filtered = new EdgeChangeset(
			changes.toArray().filter((change) => change.type !== "remove")
		)
		setEdges((snapshot) => filtered.applyTo(snapshot))
	}, [])
	const detachEdges = (edges: Edge[]) => {
		for (const edge of edges) {
			if (edge.data?.controlSurfaceId) {
				disconnectSurface(
					chain,
					String(edge.data.controlSurfaceId),
					String(edge.data.componentId)
				)
				continue
			}
			const source = nodes.find((node) => node.id === edge.source)
			const target = nodes.find((node) => node.id === edge.target)
			if (source?.data.input) {
				manager.removeDevice(chain, source.data.input, "input")
			}
			if (target?.data.output) {
				manager.removeDevice(chain, target.data.output, "output")
			}
		}
	}
	const removeNodes = (removed: GraphNode[]) => {
		for (const node of removed) {
			if (node.data.surface) {
				removeSurface(chain, node.data.surface.id)
				continue
			}
			if (node.data.input) {
				manager.removeDevice(chain, node.data.input, "input")
			}
			if (node.data.output) {
				manager.removeDevice(chain, node.data.output, "output")
			}
			if (node.data.element) {
				manager.removeTransformer(chain, node.data.element)
			}
		}
	}
	const validConnection = (connection: Connection | Edge) => {
		const source = nodes.find((node) => node.id === connection.source)
		const target = nodes.find((node) => node.id === connection.target)
		if (
			connection.sourceHandle === CONTROL_HANDLE ||
			connection.targetHandle === SURFACE_HANDLE ||
			target?.type === "controlSurface"
		) {
			return Boolean(
				connection.sourceHandle === CONTROL_HANDLE &&
				connection.targetHandle === SURFACE_HANDLE &&
				target?.data.surface &&
				(source?.data.input || source?.data.output || source?.data.element)
			)
		}
		if (connection.sourceHandle === "audio-out" || connection.targetHandle === "audio-in") {
			return Boolean(
				connection.sourceHandle === "audio-out" &&
				connection.targetHandle === "audio-in" &&
				source?.data.output &&
				target?.data.output?.audioInput &&
				source !== target
			)
		}
		return Boolean(
			source &&
			target &&
			edges.some(
				(edge) =>
					(source.type === "input" &&
						edge.target === target.id &&
						nodes.some((node) => node.id === edge.source && node.type === "input")) ||
					(target.type === "output" &&
						edge.source === source.id &&
						nodes.some((node) => node.id === edge.target && node.type === "output"))
			)
		)
	}
	const onConnect = (connection: Connection) => {
		if (!validConnection(connection)) {
			return
		}
		const source = nodes.find((node) => node.id === connection.source)
		const target = nodes.find((node) => node.id === connection.target)
		if (connection.sourceHandle === CONTROL_HANDLE && target?.data.surface) {
			const component = source?.data.input ?? source?.data.output ?? source?.data.element
			if (component) {
				controlDialogs.current.add(
					selectSurfaceControls(
						chain,
						target.data.surface.id,
						controlComponentId(component)
					)
				)
			}
			return
		}
		if (connection.sourceHandle === "audio-out" && source?.data.output && target?.data.output) {
			chain.outputManager.moveAfter(target.data.output, source.data.output)
			return
		}
		if (source?.data.input) {
			chain.addInput(source.data.input)
		}
		if (target?.data.output) {
			chain.addOutput(target.data.output)
		}
	}

	const fullscreenTriggerRef = React.useRef<HTMLElement | null>(null)
	const fullscreenDialogRef = React.useRef<HTMLElement | null>(null)

	const handleFullscreenMode = useCallback(
		(nodeId: string) => {
			if (!fullscreenNodeId) {
				savedViewport.current = getViewport()
				fullscreenTriggerRef.current =
					document.activeElement instanceof HTMLElement &&
					document.activeElement !== document.body
						? document.activeElement
						: null
			}
			setFullscreenNodeId((current) => (current === nodeId ? null : nodeId))
		},
		[fullscreenNodeId, getViewport]
	)

	useEffect(() => {
		if (fullscreenNodeId && !nodes.some((node) => node.id === fullscreenNodeId)) {
			setFullscreenNodeId(null)
		}
	}, [nodes, fullscreenNodeId])

	useEffect(() => {
		void loadDialogGadget()
	}, [])

	// Escape, the only way the component closes the editor, leaves through the editor's own exit.
	useEffect(() => {
		const host = fullscreenDialogRef.current
		return host ? onDialogClose(host, exitFullscreenMode) : undefined
	}, [fullscreenNodeId])

	const exitFullscreenMode = () => {
		setFullscreenNodeId(null)
		const trigger = fullscreenTriggerRef.current
		fullscreenTriggerRef.current = null
		requestAnimationFrame(() => {
			if (trigger?.isConnected) {
				trigger.focus()
			}
		})
	}

	const handleMinimise = useCallback(
		(nodeId: string) => {
			setCompactNodeIds((previous) => {
				const next = new Set(previous)
				if (fullscreenNodeId === nodeId || !next.has(nodeId)) {
					next.add(nodeId)
				} else {
					next.delete(nodeId)
				}
				return next
			})
			if (fullscreenNodeId === nodeId) {
				setFullscreenNodeId(null)
			}
		},
		[fullscreenNodeId]
	)

	const cancelPendingConnection = useCallback((announce = false) => {
		setPendingConnection(null)
		setWireOrigin(null)
		setWireTarget(null)
		if (announce) {
			announceLive("Connection cancelled.")
		}
	}, [])

	const persistNodePosition = useCallback(
		(nodeId: string, positionKey: string, position: { x: number; y: number }) => {
			setNodes((snapshot) =>
				snapshot.map((item) => (item.id === nodeId ? { ...item, position } : item))
			)
			chain.setGraphOptions({
				positions: {
					...chain.options.positions,
					[positionKey]: position
				}
			})
		},
		[chain]
	)

	const cancelPendingMove = useCallback((revert = true, announce = false) => {
		setPendingMoveNode((current) => {
			if (current && revert) {
				setNodes((snapshot) =>
					snapshot.map((item) =>
						item.id === current.nodeId ? { ...item, position: current.origin } : item
					)
				)
			}
			if (current && announce) {
				announceLive(`Cancelled moving ${current.label}.`)
			}
			return null
		})
		setMovePointer(null)
	}, [])

	const handleStartNodeMove = useCallback(
		(nodeId: string) => {
			cancelPendingConnection(false)
			if (pendingMoveNode?.nodeId === nodeId) {
				cancelPendingMove(true, true)
				return
			}
			const node = currentNodes.current.find((item) => item.id === nodeId)
			if (!node || !node.data.positionKey) {
				return
			}
			const label = String(
				node.data.label ||
					node.data.surface?.name ||
					node.data.input?.name ||
					node.data.output?.name ||
					"node"
			)
			setPendingMoveNode({
				nodeId: node.id,
				positionKey: String(node.data.positionKey),
				label,
				origin: { ...node.position },
				width: node.measured?.width ?? 220,
				height: node.measured?.height ?? 140
			})
			setMovePointer(null)
			announceLive(
				`Moving ${label}. Click anywhere on the canvas to place it, use arrow keys to nudge and Enter to confirm, or press Escape to cancel.`
			)
		},
		[pendingMoveNode, cancelPendingConnection, cancelPendingMove]
	)

	const commitMoveAtPosition = useCallback(
		(position: { x: number; y: number }) => {
			if (!pendingMoveNode) {
				return
			}
			persistNodePosition(pendingMoveNode.nodeId, pendingMoveNode.positionKey, position)
			announceLive(`Placed ${pendingMoveNode.label}.`)
			setPendingMoveNode(null)
			setMovePointer(null)
		},
		[pendingMoveNode, persistNodePosition]
	)

	const centerRelativeToWrapper = useCallback((el: Element | null) => {
		const wrapper = flowWrapperRef.current
		if (!wrapper || !el) {
			return null
		}
		const wrapRect = wrapper.getBoundingClientRect()
		const rect = el.getBoundingClientRect()
		return {
			x: rect.left - wrapRect.left + rect.width / 2,
			y: rect.top - wrapRect.top + rect.height / 2
		}
	}, [])

	const readHandleDescriptor = (el: HTMLElement): HandleDescriptor | null => {
		const nodeId = el.getAttribute("data-nodeid")
		const handleType = el.getAttribute("data-handletype")
		if (!nodeId || (handleType !== "source" && handleType !== "target")) {
			return null
		}
		return {
			nodeId,
			handleId: el.getAttribute("data-handleid"),
			handleType
		}
	}

	const validPartnerHandleElements = useCallback(
		(descriptor: HandleDescriptor): HTMLElement[] => {
			const wrapper = flowWrapperRef.current
			if (!wrapper) {
				return []
			}
			const matches: HTMLElement[] = []
			for (const el of wrapper.querySelectorAll<HTMLElement>(".react-flow__handle")) {
				if (
					el.style.visibility === "hidden" ||
					el.classList.contains("connectable-false")
				) {
					continue
				}
				const other = readHandleDescriptor(el)
				if (!other) {
					continue
				}
				const candidate = buildConnectionCandidate(descriptor, other)
				if (candidate && validConnection(candidate)) {
					matches.push(el)
				}
			}
			return matches
		},
		[nodes, edges]
	)

	const activateHandle = useCallback(
		(handleEl: HTMLElement) => {
			const descriptor = readHandleDescriptor(handleEl)
			if (!descriptor) {
				return
			}
			if (pendingMoveNode) {
				cancelPendingMove(true, false)
			}
			const node = nodes.find((item) => item.id === descriptor.nodeId)
			const nodeLabel = String(
				node?.data.label ||
					node?.data.surface?.name ||
					node?.data.input?.name ||
					node?.data.output?.name ||
					"component"
			)

			// Click 2: try to complete connection or cancel/re-arm.
			if (pendingConnection) {
				if (handleKey(pendingConnection) === handleKey(descriptor)) {
					cancelPendingConnection(true)
					return
				}
				const candidate = buildConnectionCandidate(pendingConnection, descriptor)
				if (candidate && validConnection(candidate)) {
					onConnect(candidate)
					cancelPendingConnection(false)
					announceLive(`Connected ${pendingConnection.nodeLabel} and ${nodeLabel}.`)
					return
				}
			}

			// Click 1: arm a new 2-click connection if at least one valid partner exists.
			const partners = validPartnerHandleElements(descriptor)
			const intent = inferConnectionIntent(descriptor.handleId)
			if (!partners.length) {
				if (intent === "controls" && descriptor.handleType === "source") {
					announceLive(`Add a Control Surface to connect ${nodeLabel} controls.`)
				} else {
					announceLive(`No compatible ports available for ${nodeLabel}.`)
				}
				return
			}
			const nextPending: PendingConnection = {
				...descriptor,
				nodeLabel,
				portLabel: handleEl.getAttribute("aria-label") || `${nodeLabel} port`,
				intent
			}
			setPendingConnection(nextPending)
			const origin = centerRelativeToWrapper(handleEl)
			setWireOrigin(origin)
			setWireTarget(centerRelativeToWrapper(partners[0]) ?? origin)
			announceLive(describeConnectionStory(nextPending))
		},
		[
			nodes,
			pendingConnection,
			pendingMoveNode,
			validPartnerHandleElements,
			centerRelativeToWrapper,
			cancelPendingConnection,
			cancelPendingMove
		]
	)

	// Sync visual storytelling classes/attributes onto React Flow handles and nodes while armed.
	useEffect(() => {
		const wrapper = flowWrapperRef.current
		if (!wrapper) {
			return
		}
		const clear = () => {
			for (const el of wrapper.querySelectorAll<HTMLElement>("[data-connect-role]")) {
				delete el.dataset.connectRole
				delete el.dataset.connectBadge
			}
			for (const el of wrapper.querySelectorAll<HTMLElement>("[data-connect-node]")) {
				delete el.dataset.connectNode
			}
		}
		if (!pendingConnection) {
			clear()
			return
		}
		const sourceKey = handleKey(pendingConnection)
		const actionBadge = describeHandleAction(pendingConnection)
		const validTargets = new Set(
			validPartnerHandleElements(pendingConnection).map((el) => {
				const desc = readHandleDescriptor(el)
				return desc ? handleKey(desc) : ""
			})
		)
		const targetNodes = new Set<string>()
		let sourceEl: HTMLElement | null = null
		for (const el of wrapper.querySelectorAll<HTMLElement>(".react-flow__handle")) {
			const desc = readHandleDescriptor(el)
			if (!desc) {
				continue
			}
			const key = handleKey(desc)
			if (key === sourceKey) {
				el.dataset.connectRole = "source"
				delete el.dataset.connectBadge
				sourceEl = el
			} else if (validTargets.has(key)) {
				el.dataset.connectRole = "valid-target"
				el.dataset.connectBadge = actionBadge
				targetNodes.add(desc.nodeId)
			} else {
				el.dataset.connectRole = "dimmed"
				delete el.dataset.connectBadge
			}
		}
		if (sourceEl) {
			setWireOrigin(centerRelativeToWrapper(sourceEl))
		}
		for (const nodeEl of wrapper.querySelectorAll<HTMLElement>(".react-flow__node")) {
			const id = nodeEl.getAttribute("data-id")
			if (!id) {
				continue
			}
			if (id === pendingConnection.nodeId) {
				nodeEl.dataset.connectNode = "source"
			} else if (targetNodes.has(id)) {
				nodeEl.dataset.connectNode = "target"
			} else {
				nodeEl.dataset.connectNode = "dimmed"
			}
		}
		return clear
	}, [pendingConnection, nodes, edges, validPartnerHandleElements, centerRelativeToWrapper])

	useEffect(() => {
		if (pendingConnection && !nodes.some((n) => n.id === pendingConnection.nodeId)) {
			cancelPendingConnection(false)
		}
		if (pendingMoveNode && !nodes.some((n) => n.id === pendingMoveNode.nodeId)) {
			cancelPendingMove(false, false)
		}
	}, [nodes, pendingConnection, pendingMoveNode, cancelPendingConnection, cancelPendingMove])

	// Pass fullscreen & 2-click move handlers to node data
	const projectedNodes = useRef<GraphNode[]>([])
	const nodesWithFullscreen = useMemo(() => {
		const next = nodes.map((node) => ({
			...node,
			data: {
				...node.data,
				onFullscreen: handleFullscreenMode,
				onMinimise: handleMinimise,
				onMoveNode: node.draggable !== false ? handleStartNodeMove : undefined,
				isMoving: pendingMoveNode?.nodeId === node.id,
				isCompact: compactNodeIds.has(node.id),
				isFullscreen: false,
				layoutMode
			}
		}))
		projectedNodes.current = reuseGraphItems(projectedNodes.current, next)
		return projectedNodes.current
	}, [
		nodes,
		handleFullscreenMode,
		handleMinimise,
		handleStartNodeMove,
		pendingMoveNode?.nodeId,
		compactNodeIds,
		layoutMode
	])

	const isFullscreenActive = fullscreenNodeId !== null
	const selectedNode = nodesWithFullscreen.find((n) => n.id === fullscreenNodeId)
	const ExpandedNode =
		selectedNode?.type === "transformer"
			? TransformerNode
			: selectedNode?.type === "input"
				? InputNode
				: selectedNode?.type === "output"
					? OutputNode
					: null

	const movingNodeCenter = pendingMoveNode
		? centerRelativeToWrapper(
				flowWrapperRef.current?.querySelector(
					`.react-flow__node[data-id="${CSS.escape(pendingMoveNode.nodeId)}"]`
				) ?? null
			)
		: null
	const activeViewportZoom = getViewport().zoom || 1

	return (
		// oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- Delegates pointer and keyboard events from React Flow handles; the shell is not a separate control.
		<div
			ref={flowWrapperRef}
			className="graph-flow-shell"
			data-connect-state={pendingConnection ? "armed" : undefined}
			data-move-state={pendingMoveNode ? "armed" : undefined}
			onPointerDownCapture={(event) => {
				const target = event.target as HTMLElement | null
				if (target?.closest(".react-flow__handle")) {
					handlePointerStart.current = { x: event.clientX, y: event.clientY }
					handleDragged.current = false
				} else {
					handlePointerStart.current = null
				}
			}}
			onPointerMove={(event) => {
				if (handlePointerStart.current) {
					const moved = Math.hypot(
						event.clientX - handlePointerStart.current.x,
						event.clientY - handlePointerStart.current.y
					)
					if (moved > 5) {
						handleDragged.current = true
						if (pendingConnection) {
							cancelPendingConnection(false)
						}
					}
				}
				const wrapper = flowWrapperRef.current
				if (!wrapper) {
					return
				}
				if (pendingConnection) {
					const rect = wrapper.getBoundingClientRect()
					setWireTarget({ x: event.clientX - rect.left, y: event.clientY - rect.top })
				}
				if (pendingMoveNode) {
					const rect = wrapper.getBoundingClientRect()
					setMovePointer({ x: event.clientX - rect.left, y: event.clientY - rect.top })
				}
			}}
			onClickCapture={(event) => {
				const target = event.target as HTMLElement | null
				const handleEl = target?.closest<HTMLElement>(".react-flow__handle")
				if (!handleEl) {
					return
				}
				handlePointerStart.current = null
				if (handleDragged.current) {
					handleDragged.current = false
					return
				}
				event.preventDefault()
				event.stopPropagation()
				activateHandle(handleEl)
			}}
			onFocusCapture={(event) => {
				if (!pendingConnection) {
					return
				}
				const target = event.target as HTMLElement | null
				const handleEl = target?.closest<HTMLElement>(
					'.react-flow__handle[data-connect-role="valid-target"]'
				)
				if (handleEl) {
					setWireTarget(centerRelativeToWrapper(handleEl))
				}
			}}
			onKeyDown={(event) => {
				const target = event.target as HTMLElement | null
				if (event.key === "Escape") {
					if (pendingConnection) {
						event.preventDefault()
						event.stopPropagation()
						cancelPendingConnection(true)
						return
					}
					if (pendingMoveNode) {
						event.preventDefault()
						event.stopPropagation()
						cancelPendingMove(true, true)
						return
					}
				}
				if (
					(event.key === "Enter" || event.key === " ") &&
					target?.classList.contains("react-flow__handle")
				) {
					event.preventDefault()
					event.stopPropagation()
					activateHandle(target)
					return
				}
				if (pendingMoveNode) {
					const moving = nodes.find((item) => item.id === pendingMoveNode.nodeId)
					if (!moving) {
						return
					}
					const nextPos = nudgePosition(moving.position, event.key, event.shiftKey)
					if (nextPos) {
						event.preventDefault()
						event.stopPropagation()
						setNodes((snapshot) =>
							snapshot.map((item) =>
								item.id === pendingMoveNode.nodeId
									? { ...item, position: nextPos }
									: item
							)
						)
						return
					}
					if (event.key === "Enter" && !target?.closest(".graph-story-banner button")) {
						event.preventDefault()
						event.stopPropagation()
						commitMoveAtPosition(moving.position)
					}
				}
			}}
		>
			{pendingConnection && (
				<div className="graph-story-banner nodrag nopan">
					<span className="graph-story-step">Step 2 of 2</span>
					<output>{describeConnectionStory(pendingConnection)}</output>
					<div className="graph-story-actions">
						<button
							type="button"
							className="secondary"
							onClick={() => cancelPendingConnection(true)}
						>
							Cancel
						</button>
					</div>
				</div>
			)}
			{pendingMoveNode && (
				<>
					<div className="graph-story-banner nodrag nopan">
						<span className="graph-story-step">Step 2 of 2</span>
						<output>
							Moving {pendingMoveNode.label} — click anywhere on the canvas to place
							it, or use Arrow keys then Place here.
						</output>
						<div className="graph-story-actions">
							<button
								type="button"
								className="primary"
								onClick={() => {
									const current = nodes.find(
										(item) => item.id === pendingMoveNode.nodeId
									)
									if (current) {
										commitMoveAtPosition(current.position)
									}
								}}
							>
								Place here
							</button>
							<button
								type="button"
								className="secondary"
								onClick={() => cancelPendingMove(true, true)}
							>
								Cancel
							</button>
						</div>
					</div>
					<button
						type="button"
						className="graph-move-overlay nodrag nopan"
						aria-label={`Click to place ${pendingMoveNode.label} on canvas`}
						onClick={(event) => {
							if (event.detail === 0) {
								const moving = nodes.find(
									(item) => item.id === pendingMoveNode.nodeId
								)
								if (moving) {
									commitMoveAtPosition(moving.position)
								}
								return
							}
							const flowPoint = screenToFlowPosition({
								x: event.clientX,
								y: event.clientY
							})
							commitMoveAtPosition({
								x: Math.round(flowPoint.x - pendingMoveNode.width / 2),
								y: Math.round(flowPoint.y - pendingMoveNode.height / 2)
							})
						}}
					>
						{movePointer && (
							<span
								className="graph-move-ghost"
								aria-hidden="true"
								style={{
									left:
										movePointer.x -
										(pendingMoveNode.width * activeViewportZoom) / 2,
									top:
										movePointer.y -
										(pendingMoveNode.height * activeViewportZoom) / 2,
									width: pendingMoveNode.width * activeViewportZoom,
									height: pendingMoveNode.height * activeViewportZoom
								}}
							>
								Place {pendingMoveNode.label} here
							</span>
						)}
					</button>
				</>
			)}
			{((pendingConnection && wireOrigin && wireTarget) ||
				(pendingMoveNode && movingNodeCenter && movePointer)) && (
				<svg className="graph-story-wire" aria-hidden="true">
					{pendingConnection && wireOrigin && wireTarget && (
						<>
							<path d={bezierPreviewPath(wireOrigin, wireTarget)} />
							<circle cx={wireOrigin.x} cy={wireOrigin.y} r={5} />
							<circle cx={wireTarget.x} cy={wireTarget.y} r={6} />
						</>
					)}
					{pendingMoveNode && movingNodeCenter && movePointer && (
						<>
							<path d={bezierPreviewPath(movingNodeCenter, movePointer)} />
							<circle cx={movingNodeCenter.x} cy={movingNodeCenter.y} r={5} />
							<circle cx={movePointer.x} cy={movePointer.y} r={5} />
						</>
					)}
				</svg>
			)}
			<ReactFlow
				className={ExpandedNode ? "node-expanded" : undefined}
				panOnScroll={false}
				zoomOnScroll={false}
				zoomActivationKeyCode={["Control", "Meta"]}
				preventScrolling={false}
				panOnDrag={!isFullscreenActive}
				selectionOnDrag={!isFullscreenActive}
				nodesFocusable={true}
				edgesFocusable={true}
				disableKeyboardA11y={false}
				nodes={nodesWithFullscreen}
				edges={edges}
				edgeTypes={edgeTypes}
				nodeTypes={nodeTypes}
				minZoom={DEFAULT_GRAPH_OPTIONS.minZoom}
				maxZoom={DEFAULT_GRAPH_OPTIONS.maxZoom}
				defaultViewport={DEFAULT_VIEWPORT_OPTIONS}
				onNodesChange={onNodesChange}
				onEdgesChange={onEdgesChange}
				onConnect={onConnect}
				isValidConnection={validConnection}
				onNodesDelete={removeNodes}
				onEdgesDelete={detachEdges}
				onPaneClick={() => {
					if (pendingConnection) {
						cancelPendingConnection(true)
					}
				}}
				onEdgeClick={(_, edge) => {
					if (edge.data?.controlSurfaceId) {
						controlDialogs.current.add(
							selectSurfaceControls(
								chain,
								String(edge.data.controlSurfaceId),
								String(edge.data.componentId)
							)
						)
					}
				}}
				onNodeDragStop={(_, node) => {
					if (pendingMoveNode) {
						cancelPendingMove(false, false)
					}
					chain.setGraphOptions({
						positions: {
							...chain.options.positions,
							[node.data.positionKey as string]: node.position
						}
					})
				}}
			>
				<GraphControls layoutMode={layoutMode} />
				<SectionDividers layoutMode={layoutMode} />
				{selectedNode &&
					ExpandedNode &&
					createPortal(
						<ag-dialog mode="bare" ref={fullscreenDialogRef}>
							{/* The editor's own popups are appended to the body, so the page stays live. */}
							<ui-dialog open modal="trap-focus" close-on-outside-press="false">
								<ui-dialog-backdrop hidden />
								<ui-dialog-content
									hidden
									initial-focus=".device-expand"
									className="node-viewport-editor nodrag nopan nowheel"
								>
									<ui-dialog-title slot="title">
										{`${selectedNode.data.label || selectedNode.data.input?.name || selectedNode.data.output?.name} settings`}
									</ui-dialog-title>
									<ExpandedNode
										key={selectedNode.id}
										id={selectedNode.id}
										data={{ ...selectedNode.data, isFullscreen: true }}
									/>
								</ui-dialog-content>
							</ui-dialog>
						</ag-dialog>,
						document.body
					)}
			</ReactFlow>
		</div>
	)
}

export default function Graph({
	chain,
	chainId,
	manager,
	isFront,
	focusRequest
}: {
	chain: import("audiobus/io/IO-chain").default
	chainId: string
	manager: IOChainManager
	isFront: boolean
	focusRequest: number
}) {
	const [pageVisible, setPageVisible] = useState(!document.hidden)
	useEffect(() => {
		const changed = () => setPageVisible(!document.hidden)
		document.addEventListener(EVENT_VISIBILITY_CHANGE, changed)
		changed()
		return () => document.removeEventListener(EVENT_VISIBILITY_CHANGE, changed)
	}, [])
	const context = useMemo(() => ({ chain, chainId, manager }), [chain, chainId, manager])
	const visible = isFront && pageVisible

	return (
		<ChainContext.Provider value={context}>
			<GraphVisibilityContext.Provider value={visible}>
				<ReactFlowProvider>
					<FlowComponent isFront={visible} focusRequest={focusRequest} />
				</ReactFlowProvider>
			</GraphVisibilityContext.Provider>
		</ChainContext.Provider>
	)
}
// The dialog's custom elements, as the fullscreen editor writes them.
declare module "react" {
	namespace JSX {
		interface IntrinsicElements {
			"ag-dialog": React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
				mode?: "standard" | "confirm" | "bare"
			}
			"ui-dialog": React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
				open?: boolean
				modal?: "true" | "trap-focus" | "false"
				"close-on-outside-press"?: "true" | "false"
			}
			"ui-dialog-backdrop": React.DetailedHTMLProps<
				React.HTMLAttributes<HTMLElement>,
				HTMLElement
			> & { hidden?: boolean }
			"ui-dialog-content": React.DetailedHTMLProps<
				React.HTMLAttributes<HTMLElement>,
				HTMLElement
			> & { hidden?: boolean; "initial-focus"?: string }
			"ui-dialog-title": React.DetailedHTMLProps<
				React.HTMLAttributes<HTMLElement>,
				HTMLElement
			> & {
				slot?: string
			}
		}
	}
}