import type IOChain from "audiobus/io/IO-chain"
import type IOChainManager from "audiobus/io/IO-chain-manager"
import type { Transformer } from "audiobus/io/transformers/abstract-transformer"
import { supportsSessionKey, usesSessionKey } from "audiobus/io/transformers/apply-key"
import { gadgetSwitch } from "audiobus/io/device-controls"
import { openNodeSettings, type NodeMenuAction } from "./node-menu"
import { element } from "./dom"

/** Node ☰ menu action choosing between the session key and the transformer's own. */
export function keyMenuActions(
	name: string,
	chain: IOChain,
	transformer: Transformer<any>,
	manager: IOChainManager
): NodeMenuAction[] {
	if (!supportsSessionKey(transformer)) {
		return []
	}
	const session = usesSessionKey(transformer)
	return [
		{
			label: `Key: ${session ? "Session" : "Own"}`,
			icon: "Key",
			run() {
				const host = element("div", "global-setting")
				const toggle = gadgetSwitch("Follow the session key", session, (next) => {
					if (next !== usesSessionKey(transformer)) {
						manager.setTransformerKeySource(chain, transformer, next)
					}
				})
				host.append(
					toggle.host,
					element(
						"p",
						"global-setting-hint",
						"While on, the session key replaces this transformer's own key settings."
					)
				)
				openNodeSettings(`${name}: key`, host)
			}
		}
	]
}