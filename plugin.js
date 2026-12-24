import * as sdk from '@hermes/plugin-sdk'
import { host, ListRow, ToggleRow } from '@hermes/plugin-sdk'
import { Component, memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

/** Customize chat presentation without changing preview documents or stored messages. */
const ID = 'hermes-wide-previews'
const NAME = 'Hermes UI Tweaks'
const defaultPreferences = { expandWorkedFor: true, expandToolCalls: true, toolLayout: 'ledger', foldFileEdits: true, tallerToolDetails: true, foldStatusStack: true, expandQueuedPrompts: true, expandQueuedPromptText: true, tallerPromptEditor: true, autoResync: true, fullWidth: true, protectEscape: false }

// Mirror the expanded tree's first row and branches, and the ledger's single row of equal items.
const toolLayouts = [
	{ id: 'ledger', label: 'Ledger', description: 'Show calls and file edits on one compact line with custom icons.', icon: jsx('svg', {
		'aria-hidden': true, viewBox: '0 0 24 24', fill: 'currentColor', shapeRendering: 'crispEdges',
		children: jsx('path', { d: 'M1 9h6v6H1zM9 9h6v6H9zM17 9h6v6h-6z' })
	}) },
	{ id: 'tree', label: 'Tree', description: 'Group calls into collapsible trees with custom icons.', icon: ledgerPath('M1 1h8v8H1zM5 9v12h5M5 13h5M15 5h6M15 13h6M15 21h6') },
	{ id: 'off', label: 'Off', description: 'Keep Desktop’s original rows and icons.' }
]

function readPreferences(storage) {
	const saved = storage.get('preferences', {})
	const preferences = { ...defaultPreferences }
	for (const key of Object.keys(preferences)) {
		if (typeof preferences[key] === 'boolean' && typeof saved?.[key] === 'boolean') preferences[key] = saved[key]
	}
	// Keep the visible layout of older installs. Only the single choice is persisted on the next settings change.
	if (toolLayouts.some(option => option.id === saved?.toolLayout)) preferences.toolLayout = saved.toolLayout
	else if (saved?.activityLedger === true) preferences.toolLayout = 'ledger'
	else if (saved?.treeToggle === false) preferences.toolLayout = 'off'
	else if (saved?.treeToggle === true || saved?.activityLedger === false) preferences.toolLayout = 'tree'
	return preferences
}

// Desktop's shell icons: Tabler in classic, pixel icons in the redesign. The codicon font is only a fallback for hosts without `icons`; its `clippy` is a clipboard with paste arrows, and classic draws it as such.
function shellIcon(name, codicon, props = {}) {
	if (sdk.icons?.[name]) return jsx(sdk.icons[name], { 'aria-hidden': true, ...props })
	return sdk.Codicon ? jsx(sdk.Codicon, { name: codicon, 'aria-hidden': true, ...props }) : null
}

// Desktop draws its grouped-row cards only in the redesign (`SettingsGroup`/`PageCard`, not in the SDK): there the plugin uses their classes, which also shrink the control column to the switch. Classic gets the same icon heading as Desktop's own `SectionHeading` and a bordered card whose rows get the same columns.
const usePortalShell = () => typeof sdk.usePortalShell === 'function' ? sdk.usePortalShell() : false

function SettingsGroup({ title, icon, portal, toolSettings, children }) {
	const heading = [shellIcon(...icon, { className: 'size-4 shrink-0 text-muted-foreground' }), jsx('span', { children: title })]
	if (portal) {
		return jsxs('section', {
			'aria-label': title, 'data-hermes-tool-settings': toolSettings,
			className: 'portal-section global-settings-section',
			'data-slot': 'portal-section',
			children: [
				jsx('div', { className: 'portal-section-head global-settings-section-head', 'data-slot': 'portal-section-head', children: jsxs('h3', { className: 'flex items-center gap-2', children: heading }) }),
				jsx('div', { className: 'portal-card global-settings-card', 'data-slot': 'portal-card', children })
			]
		})
	}
	return jsxs('section', {
		'aria-label': title, 'data-hermes-tool-settings': toolSettings,
		className: 'mb-6',
		children: [
			jsxs('h3', { className: 'mb-2.5 flex items-center gap-2 pt-2 text-[length:var(--conversation-text-font-size)] font-medium', children: heading }),
			jsx('div', { 'data-hermes-settings-card': '', className: 'rounded-lg border border-border/60 px-3', children })
		]
	})
}

// Classic card rows are divided in the card's own border colour, and the control column fits the switch, as in the redesign's card.
const settingsCardCss = `
[data-hermes-settings-card] > * + * { border-top: 1px solid; border-top-color: inherit }
@container (min-width: 32rem) {
	[data-hermes-settings-card] [data-slot="settings-row"]:not([data-wide]) > div { grid-template-columns: minmax(0, 1fr) auto; align-items: center }
	[data-hermes-settings-card] [data-slot="settings-row"]:not([data-wide]) > div > div:last-child:not(:first-child) { justify-self: end }
}
[data-hermes-layouts] { padding-block: .75rem; min-width: 0; font-size: var(--conversation-text-font-size) }
[data-hermes-layouts] label { display: flex; align-items: flex-start; gap: .625rem; padding: .5rem .375rem; margin-inline: -.375rem; border-radius: .375rem; cursor: pointer }
[data-hermes-layouts] label:hover { background: var(--ui-control-hover-background) }
[data-hermes-layouts] input[type=radio] { flex: none; width: 1rem; height: 1rem; margin: .125rem 0 0; accent-color: var(--ui-accent) }
[data-hermes-layouts] label > span > span { display: flex; align-items: center; gap: .375rem; font-weight: 500 }
[data-hermes-layouts] label svg { width: 1rem; height: 1rem; color: var(--ui-text-secondary) }
[data-hermes-layouts] small { display: block; color: var(--ui-text-tertiary); font-size: var(--conversation-caption-font-size) }
[data-hermes-tree-options] { margin-inline-start: 1.625rem; padding-inline-start: .875rem; border-inline-start: 1px solid var(--ui-stroke-secondary) }
[data-hermes-tree-options] [data-slot=settings-row] > div { padding-block: .25rem }
[data-hermes-empty-switch] { display: block; width: 2.25rem; height: 1.25rem; border-radius: 1rem; background: var(--ui-text-tertiary); opacity: .48 }
[data-hermes-unavailable] { opacity: .7 }
[data-hermes-tool-settings] [data-slot=settings-row]:not([data-wide]) > div { grid-template-columns: minmax(0, 1fr) auto; align-items: center }
[data-hermes-tool-settings] [data-slot=settings-row]:not([data-wide]) > div > div:last-child { justify-self: end }
`

// Splitting a turn into batches reads each call's start time, which Hermes draws only while timestamps are on. Desktop has no settings row for them: `display.timestamps` in config.yaml keeps them on, and the `/timestamps` command switches them for the window it is typed in until that window reloads or closes. The plugin leaves the choice to the user: it says which applies and offers the config command, to copy or as a prompt the user sends to the agent.
function timestampsOn(value) {
	return value === true || value === 'true' || value === 1
}

// Since Desktop 1.0.3 `profile` follows tile focus and pinned drafts, not the gateway that supplies the window's display config.
const gatewayProfile = state => state?.gatewayProfile ?? state?.profile

// What this window draws, as the tree controller last saw it: a chat call with a time means timestamps are on here, one without means off. Null until a chat call has been seen.
export const drawnTimestamps = {
	value: null,
	listeners: new Set(),
	set(value) {
		if (this.value === value) return
		this.value = value
		for (const listener of this.listeners) listener(value)
	}
}

function configCommand(profile) {
	return `hermes ${profile && profile !== 'default' ? `--profile ${profile} ` : ''}config set display.timestamps true`
}

// Desktop reads config.yaml again when a new chat opens; Ctrl+R reloads only the in-app browser page.
function agentPrompt(command) {
	return `Run \`${command}\` on the Hermes host, then remind me to open a new chat.`
}

// The chat the user was last in and its route (which names its profile or connection): Settings has no focused chat, so the plugin keeps the last one it saw.
export const lastChat = { id: null, route: null }

function rememberChat(id) {
	if (!id) return
	if (lastChat.id !== id) lastChat.route = null
	lastChat.id = id
	const route = globalThis.location?.hash?.slice(1) || ''
	if (route.startsWith(`/${encodeURIComponent(id)}`)) lastChat.route = route
}

function chatStore() {
	return host.state?.focusedStoredSessionId || host.state?.activeSessionId || null
}

// Back to the chat the user was in, with the prompt in its composer for them to read and send. A draft already typed there is never replaced: the prompt goes to a new chat instead.
async function preparePrompt(prompt) {
	const composer = host.composer
	if (!host.navigate || !composer?.getDraft || !composer.setDraft) throw new Error('this Desktop cannot type into the chat; copy the command instead')
	function belongsToDraft(element, address) {
		const anchor = composerSurface(element)?.dataset.sessionAnchor
		return !anchor || anchor === 'workspace' || anchor === `session-tile:${address}`
	}
	// Changing scope stashes the draft from before a queued edit, not the current edit. Even an emptied edit still targets the queue.
	function editingQueue(address) {
		for (const fade of document.querySelectorAll('[data-slot="composer-fade"]')) {
			if (!committedProps(fade)?.children?.some?.(child => child?.props?.queueEdit) || !belongsToDraft(fade, address)) continue
			host.notify?.({ kind: 'warning', message: 'Kept your queued edit. Copy the timestamp command from UI Tweaks instead.' })
			return true
		}
		return false
	}
	// The SDK returns only text. Never turn a pending reply or a pasted image into part of the setup prompt.
	function hasDraftContext(address) {
		return [...document.querySelectorAll('[data-slot="composer-attachments"], [data-slot="composer-reply-bar"]')].some(el => belongsToDraft(el, address))
	}
	async function fillEmpty(address) {
		// A mounted empty editor answers ''. Null can mean the composer has not mounted yet. Recheck before every replacement, including retries and the new-chat fallback.
		for (let attempt = 0; attempt < 20; attempt += 1) {
			const draft = await composer.getDraft(address)
			if (editingQueue(address)) return true // Handled without writing or navigating to a fallback.
			if (draft) return draft === prompt
			if (draft === '' && hasDraftContext(address)) return false
			if (draft === '' && await composer.setDraft(address, prompt)) return true
			await new Promise(resolve => setTimeout(resolve, 150))
		}
		throw new Error('the chat did not open; copy the command instead')
	}
	const stored = chatStore()?.get?.() || lastChat.id
	if (editingQueue(stored)) return
	if (stored) {
		host.navigate(lastChat.id === stored && lastChat.route ? lastChat.route : `/${encodeURIComponent(stored)}`)
		if (await fillEmpty(stored) || editingQueue(stored)) return
	}
	// Unlike newChat(), the / route restores the existing sessionless draft without rotating its key.
	host.navigate('/')
	if (await fillEmpty('new')) return
	host.notify?.({ kind: 'warning', message: 'Kept your draft. Copy the timestamp command from UI Tweaks instead.' })
}

// A late config reply can add a line while opening; retarget from the current frame instead of restarting from zero or jumping to the new height.
function useTimestampReveal(active, state, failure) {
	const box = useRef(null)
	const height = useRef(0)
	const motion = useRef(null)
	const [retained, retain] = useState(false)
	useLayoutEffect(() => {
		const el = box.current
		if (!el) return
		if (active) retain(true)
		const finish = () => { if (!active) retain(false) }
		const previous = motion.current
		const from = previous || !active ? el.getBoundingClientRect().height : height.current
		const opacity = previous ? getComputedStyle(el).opacity : from ? 1 : 0
		previous?.cancel()
		motion.current = null
		const to = active ? el.firstElementChild.getBoundingClientRect().height : 0
		height.current = to
		if (from === to || !canAnimate(el)) { finish(); return }
		const animation = el.animate([{ height: `${from}px`, opacity }, { height: `${to}px`, opacity: active ? 1 : 0 }], { duration: 210, easing: 'ease-in-out', fill: 'both' })
		motion.current = animation
		animation.onfinish = () => {
			if (motion.current !== animation) return
			motion.current = null
			if (active) animation.cancel()
			finish()
		}
	}, [active, state, failure])
	useLayoutEffect(() => () => { motion.current?.cancel(); motion.current = null }, [])
	return active || retained ? box : null
}

function TimestampsStatus({ active }) {
	const [config, setConfig] = useState(typeof host.request === 'function' ? 'checking' : 'unknown')
	const [target, setTarget] = useState(null)
	const [drawn, setDrawn] = useState(drawnTimestamps.value)
	const [failure, setFailure] = useState('')
	const [copied, setCopied] = useState(false)
	// Late clipboard, draft and config completions belong only to the selection that started them.
	const selection = useRef(0)
	useEffect(() => {
		if (!active) return
		setDrawn(drawnTimestamps.value)
		const listener = value => setDrawn(value)
		drawnTimestamps.listeners.add(listener)
		const profile = gatewayProfile(host.state)
		const connection = host.state?.connectionId
		async function read(changed = false) {
			const current = ++selection.current
			setCopied(false)
			setFailure('')
			if (changed) { setConfig('checking'); setDrawn(null); setTarget(null) }
			const name = profile?.get?.() || 'default'
			const id = connection?.get?.()
			try {
				// A shared socket needs an explicit route, and a remote profile can have a different name on the host.
				let route
				if (host.profileRoutes && host.requestProfile) {
					if (!id) throw new Error('No gateway connection')
					const routes = await host.profileRoutes(id)
					if (current !== selection.current) return
					route = routes.find(r => r.connectionId === id && r.profile === name)
					if (!route?.targetProfile) throw new Error('No matching gateway route')
				}
				const backend = route?.targetProfile || name
				setTarget(!sdk.PROFILE_ID_ARG_RE || sdk.PROFILE_ID_ARG_RE.test(backend) ? backend : null)
				if (!route && !host.request) { setConfig('unknown'); return }
				const result = route ? await host.requestProfile(route, 'config.get', { key: 'full' }) : await host.request('config.get', { key: 'full' })
				if (current === selection.current) setConfig(timestampsOn(result?.config?.display?.timestamps) ? 'on' : 'off')
			} catch {
				if (current === selection.current) { setTarget(null); setConfig('unknown') }
			}
		}
		const stop = [profile, connection].map(atom => atom?.listen?.(() => read(true)))
		read()
		return () => {
			selection.current++
			for (const unsubscribe of stop) unsubscribe?.()
			drawnTimestamps.listeners.delete(listener)
		}
	}, [active])
	// The window's own choice outranks config.yaml until it reloads, as in Desktop.
	const state = config === 'checking' ? 'checking'
		: drawn === true ? (config === 'on' ? 'on' : 'window')
		: drawn === false ? 'off'
		: config === 'on' ? 'on' : config
	const box = useTimestampReveal(active, state, failure)
	// Only clear a resolved status after closing fully: a reversal refreshes it in place.
	useEffect(() => {
		if (!box && typeof host.request === 'function') setConfig('checking')
	}, [box])
	if (!box) return null
	const command = configCommand(target)
	// Orange, not red: without timestamps trees still work, only coarser.
	const warning = 'var(--color-ds-warning, var(--ui-status-warning, #b45309))'
	const status = {
		checking: ['var(--ui-text-secondary)', 'Hermes timestamps: checking…'],
		on: ['var(--color-ds-success, var(--ui-green, #15803d))', 'Hermes timestamps on: calls can be grouped by batch.'],
		window: ['var(--color-ds-success, var(--ui-green, #15803d))', 'Hermes timestamps on in this window only: calls can be grouped by batch until it reloads.'],
		off: [warning, 'Hermes timestamps off: calls are only grouped by adjacency, not by batch.'],
		unknown: [warning, 'Hermes timestamps: unknown. Without them, calls are only grouped by adjacency, not by batch.']
	}[state]
	const Button = sdk.Button || 'button'
	const look = sdk.Button ? { size: 'sm', variant: 'outline' } : {}
	const prompt = async () => {
		const current = selection.current
		setFailure('')
		try { await preparePrompt(agentPrompt(command)) } catch (error) { if (selection.current === current) setFailure(String(error?.message || error)) }
	}
	const copy = async () => {
		const current = selection.current
		setFailure('')
		try {
			await (sdk.writeClipboardText ? sdk.writeClipboardText(command) : navigator.clipboard.writeText(command))
			if (selection.current === current) setCopied(true)
		} catch {
			if (selection.current === current) setFailure('copy failed; select the command instead')
		}
	}
	const persistent = target && state !== 'on' && state !== 'checking'
	// The command is a read-only field the user can select from; only the clipboard button inside it copies. The Desktop field and button when the SDK has them, plain ones otherwise.
	// Desktop's field draws its suffix as a passive unit label (no pointer events); the button opts back in, and its negative margins keep the field at its own height. The `xs` field is as tall as the `sm` buttons beside it.
	const copyButton = jsx(Button, { ...(sdk.Button ? { size: 'icon-xs', variant: 'ghost' } : {}), type: 'button', onClick: copy, style: { display: 'flex', pointerEvents: 'auto', marginBlock: '-0.25rem', marginInlineEnd: '-0.375rem' }, 'aria-label': copied ? 'Copied' : 'Copy command', title: copied ? 'Copied' : 'Copy command', children: shellIcon(copied ? 'Check' : 'Clipboard', copied ? 'check' : 'clippy') ?? (copied ? 'Copied' : 'Copy') })
	const fieldProps = { readOnly: true, value: command, 'aria-label': 'Command to run on the Hermes host', 'data-hermes-timestamps-command': '', style: { fontFamily: 'var(--font-mono, ui-monospace, monospace)', userSelect: 'text', cursor: 'text' } }
	const field = sdk.Input
		? jsx(sdk.Input, { ...fieldProps, size: 'xs', suffix: copyButton })
		: jsxs('span', { style: { display: 'inline-flex', alignItems: 'center', width: '100%' }, children: [jsx('input', { ...fieldProps, style: { ...fieldProps.style, flex: 1, minWidth: 0 } }), copyButton] })
	return jsx('div', {
		'data-hermes-timestamps-row': '', ref: box, inert: !active,
		style: { overflow: 'clip' },
		children: jsx(ListRow, {
			wide: true,
			title: jsx('span', { 'data-hermes-timestamps-status': state, style: { color: status[0] }, children: status[1] }),
			below: persistent
				? jsxs('div', { style: { marginTop: '0.5rem' }, children: [
					jsxs('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem' }, children: [
						jsx('span', { style: { fontSize: 'var(--conversation-caption-font-size)', color: 'var(--ui-text-tertiary)' }, children: state === 'window' ? 'Keep them on' : 'Turn them on' }),
						jsx('span', { style: { display: 'inline-flex', width: `min(100%, calc(${command.length}ch + 3rem))`, fontFamily: 'var(--font-mono, ui-monospace, monospace)', fontSize: '0.75rem' }, children: field }),
						jsxs(Button, { ...look, type: 'button', onClick: prompt, children: [shellIcon('Play', 'play'), 'Prompt the agent to run it'] })
					] }),
					failure ? jsx('span', { role: 'alert', style: { display: 'block', marginTop: '0.25rem', color: warning }, children: `Could not do it: ${failure}` }) : null
				] })
				: null
		})
	})
}

// A saved preference is not an effective on/off state in a layout that never uses it.
function LayoutToggle({ unavailable, label, description, checked, onChange }) {
	if (!unavailable) return jsx(ToggleRow, { label, description, checked, onChange })
	return jsx('div', { 'data-hermes-unavailable': '', children: jsx(ListRow, {
		title: label, description,
		action: jsx('span', { 'data-hermes-empty-switch': '', role: 'img', 'aria-label': unavailable, title: unavailable })
	}) })
}

function ToolCallSettings({ preferences, change, portal }) {
	const { toolLayout, tallerToolDetails, expandToolCalls, foldFileEdits } = preferences
	const ledger = toolLayout === 'ledger'
	return jsxs(SettingsGroup, {
		title: 'Tool calls',
		portal,
		toolSettings: true,
		icon: ['Wrench', 'tools'],
		children: [
			jsx(ToggleRow, {
				label: 'Taller output and diff boxes', description: 'Show more lines before scrolling.',
				checked: tallerToolDetails, onChange: change('tallerToolDetails')
			}),
			jsxs('div', { 'data-hermes-layouts': '', role: 'group', 'aria-label': 'Tool call layout', children: [
				jsx('div', { className: 'font-medium', children: 'Layout and icons' }),
				...toolLayouts.map(({ id, label, description, icon }) => jsxs('div', { children: [
					jsxs('label', { children: [
						jsx('input', { type: 'radio', name: `${ID}-layout`, value: id, 'aria-label': label, checked: toolLayout === id, onChange: () => change('toolLayout')(id) }),
						jsxs('span', { children: [jsxs('span', { children: [icon, label] }), jsx('small', { children: description })] })
					] }),
					id === 'tree' && jsxs('div', { 'data-hermes-tree-options': '', children: [
						jsx(TimestampsStatus, { active: toolLayout === 'tree' }),
						jsx(LayoutToggle, {
							label: 'Expand trees by default', description: 'Leave individual calls closed.',
							unavailable: toolLayout !== 'tree' && 'Available in Tree only',
							checked: expandToolCalls, onChange: change('expandToolCalls')
						})
					] })
				] }, id))
			] }),
			jsx(LayoutToggle, {
				label: 'Fold file diffs by default', description: 'Keep diffs closed until you open them.',
				unavailable: ledger && 'Available in Tree and Off',
				checked: foldFileEdits, onChange: change('foldFileEdits')
			}),
			jsx('div', { 'data-hermes-unavailable': ledger || undefined, children: jsx(ListRow, {
				title: 'Compact rows', description: 'Use smaller text with no gaps between calls.',
				action: jsx('span', { className: 'text-sm text-(--ui-text-secondary)', children: ledger ? 'Not used' : 'Built in' })
			}) })
		]
	})
}

function SettingsPage({ getPreferences, updatePreference }) {
	const [preferences, setPreferences] = useState(getPreferences)
	const change = key => on => setPreferences(updatePreference(key, on))
	const portal = usePortalShell()
	return jsxs('div', {
		// The redesign spaces its sections through this native wrapper.
		className: portal ? 'global-settings-overview' : undefined,
		children: [
			jsx('style', { children: settingsCardCss }),
			// Groups run top-down like the chat: the conversation, then the calls a turn's work holds, then the composer below it. The “Worked for” line closes the conversation group, just above the calls it opens onto.
			jsxs(SettingsGroup, {
				title: 'Conversation',
				portal,
				icon: ['MessageSquareText', 'comment'],
				children: [
					jsx(ToggleRow, {
						label: 'Long messages: taller edit box',
						description: 'Sent prompts stay folded. Clicking one opens an edit box that shows up to three times more lines before scrolling, within the window height.',
						checked: preferences.tallerPromptEditor,
						onChange: change('tallerPromptEditor')
					}),
					jsx(ToggleRow, {
						label: 'Duplicated messages: resync automatically',
						description: 'When a finished turn shows repeated blocks, rebuild the chat from the server. The broom next to the model picker does the same on demand and turns orange on duplicates.',
						checked: preferences.autoResync,
						onChange: change('autoResync')
					}),
					jsx(ListRow, {
						title: 'Timestamps: share existing lines',
						description: 'With Hermes timestamps on, a text block’s time sits at the end of its first line and the message’s time in its action row, instead of each taking a line.',
						action: jsx('span', { className: 'text-sm text-(--ui-text-secondary)', children: 'Always on' })
					}),
					jsx(ToggleRow, {
						label: 'Previews and cards: full width',
						description: 'HTML previews, audio players, approval and subagent cards, artifact cards and MCP launch commands use the full message width. Preview content and state are unchanged.',
						checked: preferences.fullWidth,
						onChange: change('fullWidth')
					}),
					jsx(ToggleRow, {
						label: 'Finished turns: expand work by default',
						description: 'Show thoughts and tool calls under “Worked for” or the single action’s label. A turn you fold stays folded for as long as Desktop remembers it.',
						checked: preferences.expandWorkedFor,
						onChange: change('expandWorkedFor')
					})
				]
			}),
			jsx(ToolCallSettings, { preferences, change, portal }),
			jsxs(SettingsGroup, {
				title: 'Composer',
				portal,
				icon: ['PanelBottom', 'layout-panel'],
				children: [
					jsx(ToggleRow, {
						label: 'Status stack: fold by default',
						description: 'Start the branch and activity drawer folded when no prompt is queued. Queue expansion is controlled separately below.',
						checked: preferences.foldStatusStack,
						onChange: change('foldStatusStack')
					}),
					jsx(ToggleRow, {
						label: 'Queued prompts: expand list by default',
						description: 'Open the queue list when prompts are added or updated, revealing its drawer if necessary. Background-task and subagent results waiting in the queue do not open it. Works independently of status-stack folding.',
						checked: preferences.expandQueuedPrompts,
						onChange: change('expandQueuedPrompts')
					}),
					jsx(ToggleRow, {
						label: 'Queued prompts: expand long text by default',
						description: 'Use each queued prompt’s native expanded text view, without opening a closed queue list.',
						checked: preferences.expandQueuedPromptText,
						onChange: change('expandQueuedPromptText')
					}),
					jsx(ToggleRow, {
						label: 'Escape: keep replies running',
						description: 'Use Escape to close menus and dialogs without stopping the reply. Use the Stop button to interrupt it.',
						checked: preferences.protectEscape,
						onChange: change('protectEscape')
					})
				]
			}),
			jsx('p', {
				className: 'mt-4 text-sm text-(--ui-text-secondary)',
				children: 'Changes apply without reloading. Turning a default off leaves already open or folded items as they are. Manual choices are retained; queue updates can reopen the status drawer.'
			})
		]
	})
}

// Desktop uses srcdoc; the browser workspace uses a served document instead.
// The size-message marker distinguishes native previews from unrelated srcdoc frames.
const frame = 'iframe[sandbox="allow-scripts"]:is([srcdoc*="hermes-inline-preview-size"], [src*="/assets/webapp-preview.html"])'
const scope = '[data-slot="aui_assistant-message-content"]'

export const previewStyles = `
${scope} span:has(> span > ${frame}),
${scope} span:has(> ${frame}) {
	width: 100% !important;
	max-width: none !important;
	min-width: 0 !important;
	box-sizing: border-box;
}
`

// Native caps that only cut or wrap content: an audio player's seek bar (28rem), the approval card's command (36rem, rendered after the messages), a subagent's one-line goal and activity (75%), an artifact's one-line title (28rem), and an MCP setup card's launch command (32rem). The MCP card shares its markup with connector cards, so only one showing its launch command widens. Images and videos stay capped: they keep their ratio, so width would cost height, and images already open in a full-window viewer.
export const wideCardStyles = `
${scope} .aui-md span:has(> audio),
[data-slot="tool-approval-stack"],
${scope} [data-slot="aui_artifact-card"],
${scope} [data-connector-offer]:has([data-slot="mcp-launch-target"]) {
	max-width: none !important;
}
${scope} [data-slot="tool-block"][data-delegate-card] {
	max-width: 100% !important;
}
`

const toolList = `${scope} [data-tool-group] > [data-tool-summary] ~ div:not([data-tool-ticker])`
const toolTicker = `${scope} [data-tool-group] > [data-tool-summary] ~ [data-tool-ticker]`

// Keep a concrete attribute at the end of row/group selectors so Chromium can skip unrelated elements during style recalculation.
// Keep connectors inside each row's clipping boundary; a gapless list joins their vertical strokes.
// The last branch stops at its header, even when its result is open.
// Tool lines run one native step smaller (11→10px text, 18→16px lines at 100% chat text scale) and touch each other, so a run of calls and the cards around it read as one tree. Overriding the native tokens rather than sizes keeps the ticker window, reel stride and connector midpoints on one value; the message captures the native values so opened results get them back. Hermes 1.0's redesigned shell sets its own size on every closed row of a chat list, which outranks the list's tokens, so those rows take the reduced tokens themselves.
export const toolLayoutStyles = `
${scope} {
	--hermes-ui-tweaks-tool-font-size: var(--conversation-tool-font-size);
	--hermes-ui-tweaks-line-height: var(--conversation-line-height);
}
${scope} > [data-tool-row],
${scope} > [data-tool-group] {
	--conversation-tool-font-size: calc(var(--hermes-ui-tweaks-tool-font-size) * 10 / 11);
	--conversation-line-height: calc(var(--hermes-ui-tweaks-line-height) * 8 / 9);
}
${scope} [data-tool-group]:not([data-tool-summarized]) [data-tool-row] {
	--conversation-tool-font-size: calc(var(--hermes-ui-tweaks-tool-font-size) * 10 / 11) !important;
	--conversation-line-height: calc(var(--hermes-ui-tweaks-line-height) * 8 / 9) !important;
}
${scope} [data-tool-row] > :not(:first-child, [data-hermes-tree-head]) {
	--conversation-tool-font-size: var(--hermes-ui-tweaks-tool-font-size);
	--conversation-line-height: var(--hermes-ui-tweaks-line-height);
	font-size: var(--hermes-ui-tweaks-tool-font-size);
}
${scope} [data-tool-group] {
	--tool-row-gap: 0;
	row-gap: 0 !important;
}
${toolList}:has(> [data-tool-row]) {
	row-gap: 0 !important;
}
${toolList} > [data-tool-row],
${toolTicker} {
	position: relative;
	padding-inline-start: 1rem;
	box-sizing: border-box;
	min-width: 0;
}
${toolList} > [data-tool-row]::before,
${toolList} > [data-tool-row]::after,
${toolTicker}::before {
	content: '';
	position: absolute;
	inset-inline-start: 0.375rem;
	pointer-events: none;
	border-color: var(--ui-text-quaternary, var(--ui-text-tertiary, currentColor));
	border-style: solid;
	border-width: 0;
}
${toolList} > [data-tool-row]::before {
	inset-block: 0;
	border-inline-start-width: 1px;
}
${toolList} > [data-tool-row]:last-child::before {
	block-size: calc(var(--conversation-line-height, 1.5em) / 2);
	inset-block-end: auto;
}
${toolList} > [data-tool-row]::after {
	inset-block-start: calc(var(--conversation-line-height, 1.5em) / 2);
	inline-size: 0.5rem;
	border-block-start-width: 1px;
}
${toolTicker}::before {
	inset-block-start: 0;
	block-size: calc(var(--conversation-line-height, 1.5em) / 2);
	inline-size: 0.5rem;
	border-inline-start-width: 1px;
	border-block-end-width: 1px;
}
${scope} > :is([data-tool-row], [data-tool-group]) + [data-tool-row],
${scope} > :is([data-tool-row], [data-tool-group]) + [data-tool-group] {
	margin-block-start: 0 !important;
}
${scope} > [data-tool-row]:has(+ :is([data-tool-row], [data-tool-group])),
${scope} > [data-tool-group]:has(+ :is([data-tool-row], [data-tool-group])) {
	margin-block-end: 0 !important;
}
`

// With Hermes `display.timestamps`, a prose block's time takes its own line above the text, the message's time a line below it, and a fold summary's time hugs its label. Tool rows already show theirs at the end of their line: put the others in that column instead of spending lines on them.
// The prose time floats into the text's first line; `overflow: clip` keeps the text's clipping without the formatting context `hidden` starts, so only that line makes room. The time no longer separates the text from the block before it, so the text takes the native block gap back as a collapsing margin. A float sits below the previous block's own margin rather than the collapsed one, so it carries the gap itself, except after an opened diff whose margin already is that gap.
// Only running text can share its first line with the time. A code card or table wrapper starts a formatting context and would shrink as a whole beside the float, and a preview or display math would run under it, so any other opening block clears the time and keeps the full width (the native layout, time on its own line).
const stamp = '[data-slot="timeline-timestamp"]'
const scaffoldBlock = ':is([data-slot="tool-block"], [data-slot="aui_thinking-disclosure"], [data-slot="aui_turn-activity"])'
const flowText = ':is(p, h1, h2, h3, h4, h5, h6, ul, ol, blockquote)'
export const timestampStyles = `
${scope} > ${stamp}:has(+ .aui-md) {
	float: inline-end;
	margin: 0;
	margin-inline-start: 0.75rem;
	line-height: calc(var(--conversation-text-font-size) * var(--dt-line-height, 1.5));
}
${scope} > ${stamp} + .aui-md {
	overflow: clip;
	margin-block-start: 0 !important;
}
${scope} > ${stamp} + .aui-md > :first-child:not(div, ${flowText}),
${scope} > ${stamp} + .aui-md > div:first-child > :first-child:not(${flowText}) {
	clear: inline-end;
}
${scope} > ${scaffoldBlock} + ${stamp}:has(+ .aui-md) {
	margin-block-start: var(--turn-block-gap);
}
${scope} > ${scaffoldBlock} + ${stamp} + .aui-md {
	margin-block-start: var(--turn-block-gap) !important;
}
${scope} > .aui-md + ${stamp}:has(+ .aui-md) {
	margin-block-start: var(--paragraph-gap);
}
${scope} > .aui-md + ${stamp} + .aui-md {
	margin-block-start: var(--paragraph-gap) !important;
}
${scope} > [data-file-edit] + ${stamp}:has(+ .aui-md) {
	margin-block-start: 0;
}
[data-slot="aui_assistant-message-root"] > ${stamp}:has(+ .min-h-6) {
	position: relative;
	z-index: 1;
	block-size: 0;
	padding-block-start: 0;
	overflow: visible;
	translate: 0 0.25rem;
}
${scope} [data-conversation-scaffold] button + span:has(> ${stamp}, > span > ${stamp}) {
	margin-inline-start: auto;
}
`

// An open list's calls already say what the summary line summarizes. Draw its native toggle as a small box at the top of the rail instead (minus when open, plus when folded), so the button, its accessible name and the native state stay Hermes's own.
const runSummary = `${scope} [data-tool-group] > [data-tool-summary]`
// Test expansion on the summary alone. A group-wide :has() invalidates the whole list when any individual call opens.
const openSummary = `${runSummary}:has(button[aria-expanded="true"])`
const toggleBox = 'var(--hermes-ui-tweaks-toggle)'
export const treeToggleStyles = `
${scope} [data-tool-group] {
	--hermes-ui-tweaks-toggle: 0.5625rem;
}
${runSummary} button[aria-expanded] {
	position: relative;
}
${runSummary} button[aria-expanded]::before {
	content: '';
	position: absolute;
	inset-inline-start: calc(0.375rem + 0.5px - ${toggleBox} / 2);
	inset-block-start: calc(var(--conversation-line-height) / 2 - ${toggleBox} / 2);
	inline-size: ${toggleBox};
	block-size: ${toggleBox};
	box-sizing: border-box;
	border: 1px solid currentColor;
	border-radius: 2px;
	background: linear-gradient(currentColor, currentColor) center / 5px 1px no-repeat;
}
${runSummary} button[aria-expanded="false"] {
	padding-inline-start: 1rem;
}
${runSummary} button[aria-expanded="false"]::before {
	background:
		linear-gradient(currentColor, currentColor) center / 5px 1px no-repeat,
		linear-gradient(currentColor, currentColor) center / 1px 5px no-repeat;
}
${runSummary}:has(~ [data-tool-ticker]) button[aria-expanded="false"]::after {
	content: '';
	position: absolute;
	inset-inline-start: 0.375rem;
	inset-block: calc(var(--conversation-line-height) / 2 + ${toggleBox} / 2) 0;
	border-inline-start: 1px solid var(--ui-text-quaternary, var(--ui-text-tertiary, currentColor));
	pointer-events: none;
}
${openSummary} {
	position: relative;
	z-index: 1;
	block-size: 0;
	overflow: visible;
}
${openSummary} > * {
	pointer-events: none;
}
${openSummary} > * > :not(button) {
	visibility: hidden;
}
${runSummary} button[aria-expanded="true"] {
	position: absolute;
	inset-block-start: 0;
	inset-inline-start: 0;
	inline-size: 1rem;
	max-inline-size: none;
	block-size: var(--conversation-line-height);
	pointer-events: auto;
}
${runSummary} button[aria-expanded="true"] > * {
	position: absolute;
	inline-size: 1px;
	block-size: 1px;
	overflow: hidden;
	clip-path: inset(50%);
	white-space: nowrap;
}
${openSummary} ~ div:not([data-tool-ticker]) > [data-tool-row]:first-child::before {
	inset-block-start: calc(var(--conversation-line-height) / 2 + ${toggleBox} / 2);
}
${openSummary} ~ div:not([data-tool-ticker]) > [data-tool-row]:first-child::after {
	inset-inline-start: calc(0.375rem + 0.5px + ${toggleBox} / 2);
	inline-size: calc(0.5rem - 0.5px - ${toggleBox} / 2);
}
`

// Hermes 1.0 draws a chat's calls as a flat work log and folds a finished turn as a whole under "Worked for". Give each batch a fold of its own. History shares one timestamp per model reply; live calls get individual times, so only the gateway's step boundaries tell us which calls the model requested together.
const treeHead = '[data-hermes-tree-head]'
const treeRow = `${scope} [data-hermes-tree]`
const treeFirst = `${scope} [data-hermes-tree="first"]`
const foldedHead = `${scope} [data-hermes-tree="first"][data-hermes-tree-folded]`
const railColor = 'var(--ui-text-quaternary, var(--ui-text-tertiary, currentColor))'
// A call's line is at least as tall as its glyph, which Hermes 1.0's redesigned shell sets to 1rem in lists whatever the line height. An opened call is a bordered card whose header line sits below its padding. The rail's joints follow that line.
const rowLine = 'var(--hermes-ui-tweaks-row-line)'
const lineTop = 'var(--hermes-ui-tweaks-line-top, 0px)'
const lineMiddle = `calc(${lineTop} + ${rowLine} / 2)`
export const toolTreeStyles = `
${scope} [data-hermes-tree-icon] {
	display: inline-flex;
	flex: none;
	gap: 4px;
	align-items: center;
}
${scope} [data-hermes-tree-icon] > svg { width: .875rem; height: .875rem; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round }
${scope} [data-hermes-tree-icon] > span { height: .875rem; background: currentColor; mask: center / contain no-repeat }
/* Running, error and warning glyphs carry a label. They take precedence in either insertion order when Desktop updates a mounted row. */
${scope} [data-slot="tool-glyph"]:has(+ [data-hermes-tree-icon]):not(:has([aria-label], [role="status"])),
${scope} [data-slot="tool-glyph"]:has([aria-label], [role="status"]) + [data-hermes-tree-icon],
${scope} [data-hermes-tree-icon]:has(+ [data-slot="tool-glyph"]) {
	display: none !important;
}
${scope} {
	--hermes-ui-tweaks-toggle: 0.5625rem;
}
${treeRow} {
	--hermes-ui-tweaks-row-line: max(var(--conversation-line-height), 1rem);
	position: relative;
	padding-inline-start: 1rem;
	box-sizing: border-box;
	min-width: 0;
}
${treeRow}[data-tool-open] {
	--hermes-ui-tweaks-line-top: calc(0.375rem + 1px);
}
${treeRow}::before,
${treeRow}::after {
	content: '';
	position: absolute;
	inset-inline-start: 0.375rem;
	pointer-events: none;
	border: 0 solid ${railColor};
}
${treeRow}::before {
	inset-block: 0;
	border-inline-start-width: 1px;
}
${treeFirst}::before {
	inset-block-start: calc(${lineMiddle} + ${toggleBox} / 2);
}
${scope} [data-hermes-tree="last"]::before {
	inset-block-end: auto;
	block-size: ${lineMiddle};
}
${treeRow}::after {
	inset-block-start: ${lineMiddle};
	inline-size: 0.5rem;
	border-block-start-width: 1px;
}
${treeFirst}::after {
	inset-inline-start: calc(0.375rem + 0.5px + ${toggleBox} / 2);
	inline-size: calc(0.5rem - 0.5px - ${toggleBox} / 2);
}
${scope} > [data-tool-row]:is([data-hermes-tree="middle"], [data-hermes-tree="last"]),
${scope} > [data-tool-group]:has([data-tool-steps] > [data-tool-row]:first-child:is([data-hermes-tree="middle"], [data-hermes-tree="last"])) {
	margin-block-start: 0 !important;
}
${scope} ${treeHead} {
	position: absolute;
	inset-block-start: ${lineTop};
	inset-inline-start: 0;
	z-index: 1;
	inline-size: 1rem;
	block-size: ${rowLine};
}
${scope} ${treeHead} > button {
	position: relative;
	display: block;
	box-sizing: border-box;
	inline-size: 100%;
	block-size: 100%;
	margin: 0;
	padding: 0;
	border: 0;
	background: none;
	color: inherit;
	font: inherit;
	line-height: ${rowLine};
	text-align: start;
	cursor: pointer;
}
${scope} ${treeHead} > button:hover {
	color: var(--ui-text-secondary, currentColor);
}
${scope} ${treeHead} > button::before {
	content: '';
	position: absolute;
	inset-inline-start: calc(0.375rem + 0.5px - ${toggleBox} / 2);
	inset-block-start: calc(${rowLine} / 2 - ${toggleBox} / 2);
	inline-size: ${toggleBox};
	block-size: ${toggleBox};
	box-sizing: border-box;
	border: 1px solid currentColor;
	border-radius: 2px;
	background: linear-gradient(currentColor, currentColor) center / 5px 1px no-repeat;
}
${scope} ${treeHead} > button > span {
	position: absolute;
	inline-size: 1px;
	block-size: 1px;
	overflow: hidden;
	clip-path: inset(50%);
	white-space: nowrap;
}
${scope} [data-hermes-tree][data-hermes-tree-folded]:not([data-hermes-tree="first"]),
${foldedHead} > :not(:first-child, ${treeHead}) {
	display: none !important;
}
${foldedHead} {
	border-color: transparent !important;
	background: none !important;
}
${foldedHead} > :first-child {
	visibility: hidden;
}
${foldedHead}::before,
${foldedHead}::after {
	content: none;
}
${foldedHead} > ${treeHead} {
	inset: 0;
	inline-size: auto;
	block-size: auto;
}
${foldedHead} > ${treeHead} > button {
	display: flex;
	align-items: center;
	padding-inline-start: 1rem;
}
${foldedHead} > ${treeHead} > button::before {
	inset-block-start: calc(50% - ${toggleBox} / 2);
	background:
		linear-gradient(currentColor, currentColor) center / 5px 1px no-repeat,
		linear-gradient(currentColor, currentColor) center / 1px 5px no-repeat;
}
${foldedHead} > ${treeHead} > button > span {
	position: static;
	display: block;
	inline-size: auto;
	block-size: auto;
	overflow: hidden;
	clip-path: none;
	text-overflow: ellipsis;
}
`

const streamingMarker = '[data-slot="aui_message-streaming-marker"][data-message-streaming="true"]'
// Commentary can seal one bubble while the next streams in the same response.
const turnOf = node => node.closest('[data-slot="aui_response-group"]') || node.closest('[data-slot="aui_assistant-message-root"]')
const treeChoiceLimit = 512

// The call's own start time: the first time in its header line, never one inside its opened result.
function startTime(row) {
	return row.querySelector(':scope > div:first-child [data-slot="timeline-timestamp"] > time')?.getAttribute('datetime') || null
}

// The chat's own call rows: not those of a list with a native summary line (older Hermes, or a record shown outside a chat), which the summary restyle above serves, nor a card's records, a live ticker's reel, rows folded under an approval or rows nested in another row.
function chatRows(content) {
	const rows = []
	let group, summary
	for (const row of content.querySelectorAll('[data-tool-row]')) {
		if (row.closest(scope) !== content || row.closest('[inert], [aria-hidden="true"], [data-tool-summarized], [data-tool-records], [data-tool-ticker]') || row.parentElement.closest('[data-tool-row]')) continue
		// A list without a native summary used to search its entire subtree for every row in the list.
		const parent = row.closest('[data-tool-group]')
		if (parent !== group) {
			group = parent
			summary = group?.querySelector(':scope > [data-tool-summary]')
		}
		if (!summary) rows.push(row)
	}
	return rows
}

// Rows sit in a list or stand alone as cards; either way their block is a child of the message content. Two rows are adjacent when they share a block or only boxless elements separate theirs, so text, a thought or another card ends the run.
function runsOf(content, rows, ledger = false) {
	const blockOf = row => {
		let node = row
		while (node.parentElement !== content) node = node.parentElement
		return node
	}
	const runs = []
	let previous = null
	for (const row of rows) {
		const block = blockOf(row)
		let adjacent = previous !== null
		if (adjacent && block !== previous) {
			for (let between = previous.nextElementSibling; between && between !== block; between = between.nextElementSibling) {
				if (ledger ? !ledgerSpacer(between) : !between.hasAttribute('data-hermes-ledger') && between.getClientRects().length) { adjacent = false; break }
			}
		}
		if (adjacent) runs.at(-1).push(row)
		else runs.push([row])
		previous = block
	}
	return runs
}

function liveToolBatches() {
	const turns = new Map()
	let primary = null
	const key = (connection, profile, session) => JSON.stringify([connection, profile, session])
	function receive(event) {
		const { type, session_id: session, connectionId, profile, admission_id: admission, seq, payload } = event
		if (!session) return
		const route = key(connectionId, profile, session)
		if (type === 'session.replay_gap') { turns.delete(route); return }
		if (!admission) return
		const turn = turns.get(route)
		if (event.replayed) {
			if (turn?.admission === admission && seq > turn.seq) turns.delete(route)
			return
		}
		if (type === 'message.start') {
			if (session === host.state?.activeSessionId?.get?.()) rememberPrimary()
			if (turn && (turn.admission === admission || (turn.epoch === event.replay_epoch && seq <= turn.seq))) return
			turns.delete(route)
			turns.set(route, { admission, seq, epoch: event.replay_epoch, step: null, ids: new Set(), calls: [] })
			// A disconnected chat need never send a completion.
			if (turns.size > 64) turns.delete(turns.keys().next().value)
			return
		}
		if (turn?.admission !== admission || seq <= turn.seq) return
		turn.seq = seq
		if (type === 'message.complete') { turns.delete(route); return }
		if (type === 'agent.step') {
			turn.step = payload?.iteration
			turn.ids.clear()
			return
		}
		const id = payload?.tool_id
		if (!turn.step || !id || turn.ids.has(id)) return
		if (turn.calls.length >= 4096) { turns.delete(route); return }
		turn.ids.add(id)
		// The plugin sees tool.start immediately before Desktop stamps the row. Bracket that synchronous dispatch in case the clock ticks between the two reads. Never compare the time between calls.
		const stamped = Number.isFinite(payload.timestamp)
		const start = stamped ? Math.trunc(payload.timestamp * 1000) : Date.now()
		const call = { step: turn.step, start, end: start }
		turn.calls.push(call)
		if (!stamped) queueMicrotask(() => { call.end = Date.now() })
	}
	const events = ['message.start', 'agent.step', 'tool.start', 'message.complete', 'session.replay_gap']
	const off = events.map(type => host.onEvent?.(type, receive))
	function rememberPrimary() {
		const state = host.state
		const session = state?.activeSessionId?.get?.()
		if (session && session === state.focusedSessionId?.get() && state.focusedStoredSessionId?.get()) {
			primary = { session, owner: state.focusedSessionOwner?.get() }
		}
	}
	rememberPrimary()

	function forContent(content, rows, starts) {
		if (!turns.size || !rows.length) return null
		const anchor = content.closest('[data-chat-surface]')?.dataset.sessionAnchor
		const state = host.state
		const main = anchor === 'workspace'
		if (!main && (!anchor?.startsWith(tileAnchor) || state.focusedStoredSessionId?.get() !== anchor.slice(tileAnchor.length))) return null
		const session = main ? state.activeSessionId?.get() : state.focusedSessionId?.get()
		// In All Profiles the primary can itself be a guest on this gateway. Remember only its last resolved owner, never the newly focused tile's.
		const owner = main ? (primary?.session === session ? primary.owner : null) : state.focusedSessionOwner?.get()
		if (!session || !owner) return null
		const calls = turns.get(key(owner.connectionId, owner.profile, session))?.calls
		if (!calls?.length) return null
		// An exact ordered match disambiguates two calls on opposite sides of a step that share a millisecond. Rows omit IDs, so a partial view must also account for hidden calls.
		const times = rows.map(row => Date.parse(starts.get(row)))
		const complete = calls.length === rows.length && calls.every(({ start, end }, i) => start <= times[i] && times[i] <= end)
		let index = 0
		let latest = 0
		const steps = new Map()
		for (const [i, time] of times.entries()) {
			if (complete) { steps.set(rows[i], calls[i].step); continue }
			while (index < calls.length && calls[index].end < time) index++
			const call = calls[index]
			if (!call || !Number.isFinite(time) || time < call.start) continue
			// If different steps could own this timestamp, a hidden row could shift the boundary.
			while (calls[latest + 1]?.start <= time) latest++
			index++
			if (calls[latest].step === call.step) steps.set(rows[i], call.step)
		}
		return steps
	}
	return {
		forContent,
		rememberPrimary,
		forgetPrimary() { primary = null },
		dispose() {
			for (const unsubscribe of off) unsubscribe?.()
			turns.clear()
		}
	}
}

// Keep call counts independent of writes: a failed patch is still work, and one patch can touch many files.
function ledgerObject(value) {
	if (typeof value === 'string') {
		if (!/^\s*\{/.test(value)) return {}
		try { value = JSON.parse(value) } catch { return {} }
	}
	return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

const ledgerText = value => typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? ''
const leaf = path => path.split(/[/\\]/).pop()

function ledgerEdits(name, args, result, failed) {
	if (failed || result.no_change || !['patch', 'write_file', 'skill_manage'].includes(name)) return []
	const paths = [...new Set([result.files_modified, result.files_created, result.files_deleted].flatMap(list => Array.isArray(list) ? list.filter(path => typeof path === 'string') : []))]
	const single = result.resolved_path || result.path || args.path
	const diff = result.diff || result.inline_diff
	const edits = new Map()
	if (typeof diff === 'string') {
		// Parse the returned unified diff, not the requested patch. Hunk lengths distinguish a removed "-- ..." line from a file header.
		const lines = diff.split(/\r?\n/)
		let path, edit, before = 0, after = 0, start = 0
		const finish = end => {
			if (!path) return
			const section = lines.slice(start, end).join('\n')
			if (edit) edit.diff = edit.diff ? `${edit.diff}\n${section}` : section
			if (before || after || !edit) edits.set(path, { path, unknown: true, diff: section })
		}
		for (let i = 0; i < lines.length; i++) {
			const line = lines[i]
			if (before || after) {
				if (line.startsWith('\\')) continue
				if (line.startsWith('+')) { edit.plus++; after-- }
				else if (line.startsWith('-')) { edit.minus++; before-- }
				else if (line.startsWith(' ')) { before--; after-- }
				else break
				if (before < 0 || after < 0) break
			} else if (line.startsWith('--- ') && lines[i + 1]?.startsWith('+++ ')) {
				finish(i)
				start = i
				const next = lines[++i].slice(4).split('	')[0]
				const file = (next === '/dev/null' ? line.slice(4).split('	')[0] : next).replace(/^[ab]\//, '')
				path = paths.find(p => p === file) || (paths.length === 1 ? paths[0] : paths.find(p => p.endsWith(`/${file}`))) || single || file
				edit = null
				// Hermes emits new V4A files as a /dev/null header and added lines, without a hunk header.
				if (line === '--- /dev/null' && lines[i + 1]?.startsWith('+')) {
					edit = { path, plus: 0, minus: 0 }
					while (lines[i + 1]?.startsWith('+')) { edit.plus++; i++ }
					edits.set(path, edit)
				}
			} else if (line.startsWith('@@ ')) {
				const match = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line)
				path ||= paths[0] || single
				if (!match || !path) { edit = null; break }
				before = Number(match[1] ?? 1)
				after = Number(match[2] ?? 1)
				edit = edits.get(path) || { path, plus: 0, minus: 0 }
				edits.set(path, edit)
			}
		}
		finish(lines.length)
		if (/^…/m.test(diff)) for (const edit of edits.values()) Object.assign(edit, { unknown: true, plus: 0, minus: 0 })
	}
	// Whole-file writes can overwrite existing files. Bytes written alone are not lines added.
	if (result.success || result.verified || result.bytes_written != null || paths.length) {
		for (const path of paths.length ? paths : [single]) {
			if (typeof path === 'string' && path && !edits.has(path)) edits.set(path, { path, unknown: true })
		}
	}
	return [...edits.values()]
}

function innerCall(part) {
	// Desktop leaves the envelope on an unnamed bridge row when `calls` was a single object or JSON string, not an array.
	if (part.toolName !== 'tool_call') {
		const labels = part.args?.hermes_tool_labels
		if (part.innerToolName !== '' || labels?.length !== 1 || labels[0]?.name !== '' || !part.args.calls) return null
	}
	// Match Desktop's effectiveToolCall, including legacy history. A batch has no single owner.
	const args = ledgerObject(part.args)
	let calls = args.calls ?? args
	if (typeof calls === 'string') {
		try { calls = JSON.parse(calls) } catch { return null }
	}
	const entry = Array.isArray(calls) ? calls.length === 1 && calls[0] : calls
	const name = typeof entry?.name === 'string' && entry.name.trim()
	return name && name !== 'tool_call' ? { name, arguments: entry.arguments } : null
}

function toolName(part, inner) {
	return part.innerToolName || inner?.name || part.toolName
}

// Only Hermes's validation bullets identify the rejected file. Match excerpts and hints can mention unrelated paths.
function rejectedPatchPath(error) {
	if (typeof error !== 'string' || !error.startsWith('Patch validation failed (no files were modified):')) return null
	let path = null
	for (const [, diagnostic] of error.matchAll(/^  • (.*)$/gm)) {
		// A POSIX filename can contain “: ”. Prefer the parser's hunk marker; otherwise require a unique boundary.
		const hunk = diagnostic.search(/: (?:hunk \d+ (?:\(no hint\)|')|addition-only hunk )/)
		const separator = hunk < 0 ? diagnostic.indexOf(': ') : hunk
		if (separator <= 0 || (hunk < 0 && separator !== diagnostic.lastIndexOf(': '))) return null
		const file = diagnostic.slice(0, separator)
		if (path && path !== file) return null
		path = file
	}
	return path
}

function requestedEditPath(args, error) {
	if (typeof args.patch !== 'string') return typeof args.path === 'string' && args.path.trim() ? args.path : null
	const rejected = rejectedPatchPath(error)
	const paths = new Set()
	for (const [, action, target] of args.patch.matchAll(/^\*\*\*[ 	]*(Update|Add|Delete|Move)[ 	]+File:(.*)$/gm)) {
		if (action === 'Move') {
			if (!rejected) return null
			for (const file of target.split('->')) paths.add(file.trim())
		} else paths.add(target.trim())
		if (paths.size > 1 && !rejected) return null
	}
	// Keep the gateway's validated path for both single and batch failures so mixed retries share one history.
	if (rejected) {
		const reported = rejected.replaceAll('\\', '/')
		for (const path of paths) {
			const file = path.replaceAll('\\', '/').replace(/^\.\//, '')
			if (file && (reported === file || reported.endsWith(`/${file}`))) return rejected
		}
	}
	return paths.size === 1 ? paths.values().next().value : null
}

// Match Desktop's tool-result-summary error fields, not arbitrary errors inside stdout or returned data.
function meaningfulError(value, depth = 0) {
	if (!value || depth > 5) return false
	if (typeof value === 'string') {
		const text = value.trim()
		if (/^[\[{"]/.test(text)) {
			try { return meaningfulError(JSON.parse(text), depth + 1) } catch { /* Plain diagnostic. */ }
		}
		return !/^(?:0|false|none|null|nil|ok|success|n\/?a)?$/i.test(text)
	}
	if (Array.isArray(value)) return value.some(item => meaningfulError(item, depth + 1))
	return typeof value !== 'object' || Object.keys(value).length > 0
}

// A schedule checkbox is a choice, not a failed save. Like Desktop's isLeftOut, only exempt a batch if every unsuccessful result was declined.
function leftOut(name, result) {
	if (result.declined === true && (name === 'cronjob' || name === 'cronjob_manage' || name === 'tool_call')) return true
	if (name !== 'tool_call' || !Array.isArray(result.results)) return false
	const failed = result.results.map(ledgerObject).filter(item => item.success === false || item.error)
	return failed.length > 0 && failed.every(item => item.declined === true)
}

// Count attempts, not unresolved problems. A nonzero terminal exit alone can mean “no matches”.
function ledgerFailed(part, name, result) {
	if (part.interrupted) return true
	// Desktop can retain an earlier error flag when it receives the saved result.
	if (result.success === true || result.ok === true) return false
	if (part.isError || result.success === false || result.ok === false) return true
	if (meaningfulError(result.error) || meaningfulError(result.errors) || meaningfulError(result.failure) || meaningfulError(result.exception)) return true
	if (typeof result.status === 'string' && /^(error|failed|failure|fatal|exception)$/i.test(result.status.trim())) return true
	return name === 'web_extract' && Array.isArray(result.results) && result.results.some(page => meaningfulError(page?.error))
}

export function ledgerCall(part) {
	const inner = innerCall(part)
	const name = toolName(part, inner)
	const args = ledgerObject(inner ? inner.arguments : part.args)
	const result = { ...part.toolResultMetadata, ...ledgerObject(part.result) }
	// Gateway write snapshots are CLI-rendered. Normalize their color escapes and file headers before counting or passing them to Shiki.
	if (typeof result.inline_diff === 'string' && !result.diff) {
		result.inline_diff = result.inline_diff.replace(/\x1b\[[\d;]*m/g, '').replace(/^(a\/.+|\/dev\/null) → (b\/.+|\/dev\/null)$/gm, '--- $1\n+++ $2')
	}
	// An unanswered app action may already have taken effect. Never present it as a definite failure that is safe to retry.
	const unknown = result.success !== true && result.ok !== true && result.error?.code === 'OUTCOME_UNKNOWN'
	const skipped = leftOut(name, result)
	const failed = !unknown && !skipped && ledgerFailed(part, name, result)
	const image = failed ? null : ledgerImage(name, args, result)
	const target = name === 'patch' || name === 'write_file' ? requestedEditPath(args, result.error) : null
	return { id: part.toolCallId, name, args, result, part, failed, unknown, skipped, image, target, edits: ledgerEdits(name, args, result, failed) }
}

// NUL cannot occur in a file path. Keep the device in selection and retry keys, never in the displayed path or raw receipt.
const fileKey = (call, path) => call.args.device === 'user' && (call.name === 'patch' || call.name === 'write_file') ? `\0${path}` : path

export function ledgerSummary(calls) {
	const groups = new Map(), files = new Map(), attempts = new Map()
	// A retry can resolve the rejected request's relative path. Only trust an unambiguous single-file mapping in this run.
	const resolved = new Map()
	for (const call of calls) {
		if (!call.target || call.edits.length !== 1) continue
		const target = fileKey(call, call.target)
		const path = fileKey(call, call.edits[0].path)
		resolved.set(target, resolved.has(target) && resolved.get(target) !== path ? null : path)
	}
	function fileFor(key) {
		if (!files.has(key)) {
			const user = key.startsWith('\0')
			files.set(key, { key, user, path: user ? key.slice(1) : key, plus: 0, minus: 0, calls: [], edits: new Map() })
		}
		return files.get(key)
	}
	for (const call of calls) {
		if (!call.edits.length) {
			if (call.name === 'patch' || call.name === 'write_file') {
				if (call.failed && call.target) {
					const target = fileKey(call, call.target)
					fileFor(resolved.get(target) || target).calls.push(call)
					continue
				}
				const state = call.failed ? 'failed' : call.part.result == null && !call.part.completedAt ? 'pending' : 'unconfirmed'
				if (!attempts.has(state)) attempts.set(state, [])
				attempts.get(state).push(call)
				continue
			}
			const family = toolFamily(call.name)
			const key = family ? `family:${family}` : call.name
			if (!groups.has(key)) groups.set(key, { family, calls: [], counts: new Map() })
			const group = groups.get(key)
			group.calls.push(call)
			if (!group.counts.has(call.name)) group.counts.set(call.name, { total: 0, failed: 0 })
			const count = group.counts.get(call.name)
			count.total++
			if (call.failed) count.failed++
			if (call.unknown) count.unknown = true
		}
		for (const edit of call.edits) {
			const file = fileFor(fileKey(call, edit.path))
			file.plus += edit.plus ?? 0
			file.minus += edit.minus ?? 0
			file.unknown ||= edit.unknown
			file.calls.push(call)
			file.edits.set(call, edit)
		}
	}
	return { groups, files, attempts, resolved }
}

// Inline Tabler outlines and custom variants keep the same geometry in both shells, independent of SDK aliases.
/* @tabler/icons 3.49.0 · https://tabler.io/icons
MIT License

Copyright (c) 2020-2026 Paweł Kuna

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
// Share silhouettes between actions. Only icons with a separately styled inset need multiple paths.
const fileOutline = 'M14 3v4a1 1 0 0 0 1 1h4M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2'
const canvasOutline = 'M2 4H22M4 4V19H20V4M2 19H22M9 19L7 22M15 19L17 22'
const slackGrid = 'M10 21H5a2 2 0 0 1 -2 -2V5a2 2 0 0 1 2 -2H19a2 2 0 0 1 2 2v3M3 9H15M9 3V21'
const slackRow = 'M3 4H21V10H3zM8 4V10M15 4V10'
const commentBubble = 'M3 20l1.3 -3.9c-2.324 -3.437 -1.426 -7.872 2.1 -10.374c3.526 -2.501 8.59 -2.296 11.845 .48c3.255 2.777 3.695 7.266 1.029 10.501c-2.666 3.235 -7.615 4.215 -11.574 2.293l-4.7 1'
const toolWrench = 'M17.2 2.8a5.6 5.6 0 0 0 -7.3 7l-7 7a2.5 2.5 0 0 0 3.5 3.5l6.5 -6.5M17.2 2.8L14 6v3.5h3.5l3.2 -3.2a5.6 5.6 0 0 1 -.5 5'
const clipboardOutline = 'M9 5h-2a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-12a2 2 0 0 0 -2 -2h-2M9 5a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2'
const cornerPencil = 'M12 22l.7 -3.4l7 -7a1.9 1.9 0 0 1 2.7 2.7l-7 7z'
const cornerPadlock = 'M17 16h5.5v5.5H17zM18 16v-2a1.75 1.75 0 1 1 3.5 0v2'
const globeWithBadge = 'M21 12a9 9 0 1 0 -9 9M3.6 9h16.8M3.6 15h7.9M11.5 3a17 17 0 0 0 0 18M12.5 3a16.984 16.984 0 0 1 2.574 8.62'
// Shorter grid lines leave room for the pointer tip at 14 px.
const browserIcon = [
	{ d: 'M21 12a9 9 0 1 0 -9 9M3.6 9h16.8M3.6 15h6.9M11.5 3a17 17 0 0 0 0 18M12.5 3Q14.3 6 14.8 9' },
	{ d: 'M12.6 11.6l3.25 10.1 1.94 -3.55 3.8 3.83 1.42 -1.42 -3.8 -3.83 3.38 -1.74Z', style: { stroke: 'none', fill: 'currentColor' } }
]
const fileTextIcon = fileOutline + 'M9 9l1 0M9 13l6 0M9 17l6 0'
const fileLinkIcon = [
	{ d: fileOutline },
	{ d: 'M0 0C0 -2 -1.65 -2.2 -3.1 -2.2a2.2 2.2 0 0 0 0 4.4C-1.65 2.2 0 2 0 0C0 -2 1.65 -2.2 3.1 -2.2a2.2 2.2 0 0 1 0 4.4C1.65 2.2 0 2 0 0Z', transform: 'translate(12 12.35) rotate(45)', style: { strokeWidth: 1.7 } }
]
const resourceTop = { d: 'M12 3L2.5 8L12 13L21.5 8Z' }
const resourceLayers = { d: 'M2.5 12.25L12 17.25L21.5 12.25M2.5 16.5L12 21.5L21.5 16.5' }
const resourceStack = [resourceTop, resourceLayers]
const resourceRead = [resourceTop, { ...resourceLayers, style: { opacity: 0.3 } }]
// Anchor the lens cutout to the SVG view box, not the X's own bounds. No mask IDs to collide across calls.
const xSearchIcon = [
	{ d: 'M4 4l11.733 16h4.267l-11.733 -16l-4.267 0M4 20l6.768 -6.768m2.46 -2.46l6.772 -6.772', style: { clipPath: "view-box path(evenodd, 'M0 0H24V24H0ZM11.5 17.4a5.9 5.9 0 1 0 11.8 0a5.9 5.9 0 1 0 -11.8 0Z')" } },
	{ d: 'M13.75 17.4a3.65 3.65 0 1 0 7.3 0a3.65 3.65 0 1 0 -7.3 0M20 20L22.5 22.5' }
]

const ledgerIcons = {
	// Code & files
	terminal: 'M4 5l7 7l-7 7M13 19h8', // wide-prompt
	process_manage: 'M3 12h4l3 8l4 -16l3 8h4', // activity
	execute_code: 'M7 8l-4 4l4 4M17 8l4 4l-4 4M14 4l-4 16', // code
	read_file: fileTextIcon, // file-text
	search_files: 'M11 19h-6a2 2 0 0 1 -2 -2v-11a2 2 0 0 1 2 -2h4l3 3h7a2 2 0 0 1 2 2v2.5M15 18a3 3 0 1 0 6 0a3 3 0 1 0 -6 0M20.2 20.2l1.8 1.8', // folder-search
	patch: 'M14 3v4a1 1 0 0 0 1 1h4M10 21H7a2 2 0 0 1 -2 -2V5a2 2 0 0 1 2 -2h7l5 5v3M8 12h5M13 17.5h9M17.5 13v9', // patch-corner
	write_file: 'M4 20h4l10.5 -10.5a2.828 2.828 0 1 0 -4 -4l-10.5 10.5v4M13.5 6.5l4 4', // pencil
	// Skills & memory
	skill_view: 'M3 19a9 9 0 0 1 9 0a9 9 0 0 1 9 0M3 6a9 9 0 0 1 9 0a9 9 0 0 1 9 0M3 6l0 13M12 6l0 13M21 6l0 13', // book
	skill_manage: 'M3 19a9 9 0 0 1 8 0M3 6a9 9 0 0 1 9 0a9 9 0 0 1 9 0v3M3 6v13M12 6v8' + cornerPencil, // open-book-edit
	skills_list: 'M5 5a1 1 0 0 1 1 -1h2a1 1 0 0 1 1 1v14a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1l0 -14M9 5a1 1 0 0 1 1 -1h2a1 1 0 0 1 1 1v14a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1l0 -14M5 8h4M9 16h4M13.803 4.56l2.184 -.53c.562 -.135 1.133 .19 1.282 .732l3.695 13.418a1.02 1.02 0 0 1 -.634 1.219l-.133 .041l-2.184 .53c-.562 .135 -1.133 -.19 -1.282 -.732l-3.695 -13.418a1.02 1.02 0 0 1 .634 -1.219l.133 -.041M14 9l4 -1M16 16l3.923 -.98', // books
	hindsight_reflect: 'M16 18a2 2 0 0 1 2 2a2 2 0 0 1 2 -2a2 2 0 0 1 -2 -2a2 2 0 0 1 -2 2m0 -12a2 2 0 0 1 2 2a2 2 0 0 1 2 -2a2 2 0 0 1 -2 -2a2 2 0 0 1 -2 2m-7 12a6 6 0 0 1 6 -6a6 6 0 0 1 -6 -6a6 6 0 0 1 -6 6a6 6 0 0 1 6 6', // sparkles
	hindsight_recall: 'M12 8l0 4l2 2M3.05 11a9 9 0 1 1 .5 4m-.5 5v-5h5', // history
	hindsight_retain: 'M18 7v14l-6 -4l-6 4v-14a4 4 0 0 1 4 -4h4a4 4 0 0 1 4 4', // bookmark
	hindsight_list_pages: 'M9 6l11 0M9 12l11 0M9 18l11 0M5 6l0 .01M5 12l0 .01M5 18l0 .01', // list
	hindsight_read_page: 'M3 6a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2l0 -12M7 8h10M7 12h10M7 16h10', // article
	hindsight_search_pages: 'M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0M21 21l-6 -6', // search
	memory: 'M15.5 13a3.5 3.5 0 0 0 -3.5 3.5v1a3.5 3.5 0 0 0 7 0v-1.8M8.5 13a3.5 3.5 0 0 1 3.5 3.5v1a3.5 3.5 0 0 1 -7 0v-1.8M17.5 16a3.5 3.5 0 0 0 0 -7h-.5M19 9.3v-2.8a3.5 3.5 0 0 0 -7 0M6.5 16a3.5 3.5 0 0 1 0 -7h.5M5 9.3v-2.8a3.5 3.5 0 0 1 7 0v10', // brain
	session_search: 'M8 9h8M8 13h5M11.008 19.195l-3.008 1.805v-3h-2a3 3 0 0 1 -3 -3v-8a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v4.5M15 18a3 3 0 1 0 6 0a3 3 0 1 0 -6 0M20.2 20.2l1.8 1.8', // message-search
	// Web & browser
	web_search: globeWithBadge + 'M15 18a3 3 0 1 0 6 0a3 3 0 1 0 -6 0M20.2 20.2l1.8 1.8', // world-search
	web_extract: 'M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0M3.6 9h16.8M3.6 15h16.8M11.5 3a17 17 0 0 0 0 18M12.5 3a17 17 0 0 1 0 18', // world
	x_search: xSearchIcon, // x-overlay
	browser_exec: browserIcon, // world-pointer
	browser_vault: globeWithBadge + cornerPadlock, // world-lock
	browser_cdp: 'M3 8h18M3 6a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2H5a2 2 0 0 1 -2 -2zM10 11l-3 3l3 3M14 11l3 3l-3 3', // browser-code
	browser_dialog: 'M8 9h8M8 13h6M14 18h-1l-5 3v-3h-2a3 3 0 0 1 -3 -3v-8a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v4.5M19 22v.01M19 19a2.003 2.003 0 0 0 .914 -3.782a1.98 1.98 0 0 0 -2.414 .483', // message-question
	// Agent & tools
	delegate_task: 'M10 13a2 2 0 1 0 4 0a2 2 0 0 0 -4 0M8 21v-1a2 2 0 0 1 2 -2h4a2 2 0 0 1 2 2v1M15 5a2 2 0 1 0 4 0a2 2 0 0 0 -4 0M17 10h2a2 2 0 0 1 2 2v1M5 5a2 2 0 1 0 4 0a2 2 0 0 0 -4 0M3 13v-1a2 2 0 0 1 2 -2h2', // users-group
	clarify: 'M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0M12 16v.01M12 13a2 2 0 0 0 .914 -3.782a1.98 1.98 0 0 0 -2.414 .483', // help-circle
	todo_list: 'M3.5 5.5l1.5 1.5l2.5 -2.5M3.5 11.5l1.5 1.5l2.5 -2.5M3.5 17.5l1.5 1.5l2.5 -2.5M11 6l9 0M11 12l9 0M11 18l9 0', // list-check
	cronjob_manage: 'M21 12a9 9 0 1 0 -9.002 9M17.001 19a2 2 0 1 0 4 0a2 2 0 1 0 -4 0M19.001 15.5v1.5M19.001 21v1.5M22.032 17.25l-1.299 .75M17.27 20l-1.3 .75M15.97 17.25l1.3 .75M20.733 20l1.3 .75M12 7v5l2 2', // clock-cog
	manage_catalog: 'M7 16.5l-5 -3l5 -3l5 3v5.5l-5 3l0 -5.5M2 13.5v5.5l5 3M7 16.545l5 -3.03M17 16.5l-5 -3l5 -3l5 3v5.5l-5 3l0 -5.5M12 19l5 3M17 16.5l5 -3M12 13.5v-5.5l-5 -3l5 -3l5 3v5.5M7 5.03v5.455M12 8l5 -3', // packages
	manage_connections: 'M7 12l5 5l-1.5 1.5a3.536 3.536 0 1 1 -5 -5l1.5 -1.5M17 12l-5 -5l1.5 -1.5a3.536 3.536 0 1 1 5 5l-1.5 1.5M3 21l2.5 -2.5M18.5 5.5l2.5 -2.5M10 11l-2 2M13 14l-2 2', // plug-connected
	tool_call: 'M17.2 2.8a5.6 5.6 0 0 0 -7.3 7l-7 7a2.5 2.5 0 0 0 3.5 3.5l7 -7a5.6 5.6 0 0 0 7.3 -7L17.5 9.5H14V6z', // wrench-plain
	tool_describe: toolWrench + 'M15 14h7M12 18h10M12 22h7', // wrench-details
	tool_search: 'M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0M21 21l-6 -6M8 8l-2 2l2 2M12 8l2 2l-2 2', // zoom-code
	hermes_tool_search: toolWrench + 'M13.5 17a3.75 3.75 0 1 0 7.5 0a3.75 3.75 0 1 0 -7.5 0M20 19.7l2.5 2.5', // wrench-search
	setup_beat: 'M19.5 13.572l-7.5 7.428l-2.896 -2.868m-6.117 -8.104a5 5 0 0 1 9.013 -3.022a5 5 0 1 1 7.5 6.572M3 13h2l2 3l2 -6l1 3h3', // heartbeat
	show_tip: 'M3 12h1m8 -9v1m8 8h1m-15.4 -6.4l.7 .7m12.1 -.7l-.7 .7M9 16a5 5 0 1 1 6 0a3.5 3.5 0 0 0 -1 3a2 2 0 0 1 -4 0a3.5 3.5 0 0 0 -1 -3M9.7 17l4.6 0', // bulb
	gui_tour: 'M3 19a2 2 0 1 0 4 0a2 2 0 0 0 -4 0M19 7a2 2 0 1 0 0 -4a2 2 0 0 0 0 4M11 19h5.5a3.5 3.5 0 0 0 0 -7h-8a3.5 3.5 0 0 1 0 -7h4.5', // route
	// Desktop
	desktop_project: 'M5 4h4l3 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-11a2 2 0 0 1 2 -2', // folder
	desktop_preview: 'M4 6a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2l0 -12M15 4l0 16', // layout-sidebar-right
	drive_preview: 'M7.904 17.563a1.2 1.2 0 0 0 2.228 .308l2.09 -3.093l4.907 4.907a1.067 1.067 0 0 0 1.509 0l1.047 -1.047a1.067 1.067 0 0 0 0 -1.509l-4.907 -4.907l3.113 -2.09a1.2 1.2 0 0 0 -.309 -2.228l-13.582 -3.904l3.904 13.563', // pointer
	annotate_preview: 'M3 19h4l10.5 -10.5a2.828 2.828 0 1 0 -4 -4l-10.5 10.5v4M12.5 5.5l4 4M4.5 13.5l4 4M21 15v4h-8l4 -4l4 0', // highlight
	focus_pane: 'M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0M4 8v-2a2 2 0 0 1 2 -2h2M4 16v2a2 2 0 0 0 2 2h2M16 4h2a2 2 0 0 1 2 2v2M16 20h2a2 2 0 0 0 2 -2v-2', // focus-centered
	close_terminal: 'M11 20H5a2 2 0 0 1 -2 -2V6a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v5M7 9l3 3l-3 3M15 15l6 6M21 15l-6 6', // terminal-close
	read_terminal: 'M3 6a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2zM7 8l2.5 2.5L7 13M13 11h4M7 16h10', // terminal-lines
	read_window_below: 'M8 5a2 2 0 0 1 2 -2h9a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-9a2 2 0 0 1 -2 -2zM8 7h13M5 9H4a1 1 0 0 0 -1 1v9a2 2 0 0 0 2 2h10a1 1 0 0 0 1 -1v-1', // windows
	set_theme: 'M12 21a9 9 0 0 1 0 -18c4.97 0 9 3.582 9 8c0 1.06 -.474 2.078 -1.318 2.828c-.844 .75 -1.989 1.172 -3.182 1.172h-2.5a2 2 0 0 0 -1 3.75a1.3 1.3 0 0 1 -1 2.25M7.5 10.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0M11.5 7.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0M15.5 10.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0', // palette
	computer_use: 'M3 5a1 1 0 0 1 1 -1h16a1 1 0 0 1 1 1v10a1 1 0 0 1 -1 1h-16a1 1 0 0 1 -1 -1v-10M7 20h10M9 16v4M15 16v4', // device-desktop
	// Media
	vision_analyze: 'M10 12a2 2 0 1 0 4 0a2 2 0 0 0 -4 0M21 12c-2.4 4 -5.4 6 -9 6c-3.6 0 -6.6 -2 -9 -6c2.4 -4 5.4 -6 9 -6c3.6 0 6.6 2 9 6', // eye
	image_generate: 'M15 8h.01M12 21h-6a3 3 0 0 1 -3 -3v-12a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v6M3 16l5 -5c.928 -.893 2.072 -.893 3 0l3.993 3.993M14 14l1 -1c.47 -.452 .995 -.675 1.52 -.67M19 22.5a4.75 4.75 0 0 1 3.5 -3.5a4.75 4.75 0 0 1 -3.5 -3.5a4.75 4.75 0 0 1 -3.5 3.5a4.75 4.75 0 0 1 3.5 3.5', // photo-spark
	text_to_speech: 'M15 8a5 5 0 0 1 0 8M17.7 5a9 9 0 0 1 0 14M6 15h-2a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1h2l3.5 -4.5a.8 .8 0 0 1 1.5 .5v14a.8 .8 0 0 1 -1.5 .5l-3.5 -4.5', // volume
	video_generate: 'M15 10l4.553 -2.276a1 1 0 0 1 1.447 .894v6.764a1 1 0 0 1 -1.447 .894l-4.553 -2.276v-4M3 8a2 2 0 0 1 2 -2h8a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-8a2 2 0 0 1 -2 -2l0 -8', // video
	video_analyze: 'M4 6a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2l0 -12M8 4l0 16M16 4l0 16M4 8l4 0M4 16l4 0M4 12l16 0M16 8l4 0M16 16l4 0', // movie
	xai_video_edit: 'M4 17a3 3 0 1 0 6 0a3 3 0 1 0 -6 0M14 17a3 3 0 1 0 6 0a3 3 0 1 0 -6 0M9.15 14.85l8.85 -10.85M6 4l8.85 10.85', // cut
	xai_video_extend: 'M10 19H4a1 1 0 0 1 -1 -1V6a1 1 0 0 1 1 -1h15a1 1 0 0 1 1 1v4M3 9H20M8 5v4M14 5v4M3 15h7M8 15v4M13 17h9M17.5 12.5v9', // film-extend
	// Kanban
	kanban_create: clipboardOutline + 'M8.6 14H15.4M12 10.6V17.4', // clip-add
	kanban_list: 'M9 6l11 0M9 12l11 0M9 18l11 0M5 6l0 .01M5 12l0 .01M5 18l0 .01', // list
	kanban_show: clipboardOutline + 'M9 12h6M9 16h6', // clipboard-text
	kanban_schedule: 'M11.795 21h-6.795a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v4M14 18a4 4 0 1 0 8 0a4 4 0 1 0 -8 0M15 3v4M7 3v4M3 11h16M18 16.496v1.504l1 1', // calendar-time
	kanban_block: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0M5.7 5.7l12.6 12.6', // ban
	kanban_unblock: 'M5 13a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v6a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2l0 -6M11 16a1 1 0 1 0 2 0a1 1 0 1 0 -2 0M8 11v-5a4 4 0 0 1 8 0', // lock-open
	kanban_complete: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0M9 12l2 2l4 -4', // circle-check
	kanban_comment: commentBubble, // message-circle
	kanban_heartbeat: 'M3 5a1 1 0 0 1 1 -1h16a1 1 0 0 1 1 1v10a1 1 0 0 1 -1 1h-16a1 1 0 0 1 -1 -1l0 -10M7 20h10M9 16v4M15 16v4M7 10h2l2 3l2 -6l1 3h3', // heart-rate-monitor
	kanban_link: 'M3 3h7v7H3zM14 14h7v7h-7zM6.5 10v5.5a2 2 0 0 0 2 2H14', // tasks-joined
	kanban_request_changes: 'M10 21H6a2 2 0 0 1 -2 -2V7a2 2 0 0 1 2 -2h2M16 5h2a2 2 0 0 1 2 2v1M9 3h6v4H9zM8 12h5' + cornerPencil, // clipboard-edit
	kanban_request_review: 'M9 5h-2a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h4.5m7.5 -10v-4a2 2 0 0 0 -2 -2h-2M9 5a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2M15 18a3 3 0 1 0 6 0a3 3 0 1 0 -6 0M20.2 20.2l1.8 1.8', // clipboard-search
	kanban_attach: 'M15 7l-6.5 6.5a1.5 1.5 0 0 0 3 3l6.5 -6.5a3 3 0 0 0 -6 -6l-6.5 6.5a4.5 4.5 0 0 0 9 9l6.5 -6.5', // paperclip
	kanban_attach_url: fileLinkIcon, // file-url
	kanban_attachments: 'M15 3v4a1 1 0 0 0 1 1h4M18 17h-7a2 2 0 0 1 -2 -2v-10a2 2 0 0 1 2 -2h4l5 5v7a2 2 0 0 1 -2 2M16 17v2a2 2 0 0 1 -2 2h-7a2 2 0 0 1 -2 -2v-10a2 2 0 0 1 2 -2h2', // files
	// Generic connector operations
	connector__get: 'M12 5l0 14M18 13l-6 6M6 13l6 6', // arrow-down
	connector__post: 'M12 5l0 14M18 11l-6 -6M6 11l6 -6', // arrow-up
	connector__search_operations: 'M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0M21 21l-6 -6', // search
	connector__list_resources: resourceStack, // stack-three
	connector__read_resource: resourceRead, // stack-selected
	// Slack
	mcp__slack__list_resources: resourceStack, // stack-three
	mcp__slack__read_resource: resourceRead, // stack-selected
	mcp__slack__slack_add_list_comment: commentBubble + 'M8 11.6h8M12 7.6v8', // round-add
	mcp__slack__slack_add_list_record: slackRow + 'M8 17.5h8M12 13.5v8', // one-row-add
	mcp__slack__slack_add_reaction: 'M20.985 12.528a9 9 0 1 0 -8.45 8.456M16 19h6M19 16v6M9 10h.01M15 10h.01M9.5 15c.658 .64 1.56 1 2.5 1s1.842 -.36 2.5 -1', // mood-plus
	mcp__slack__slack_complete_file_upload: fileOutline + 'M9 15l2 2l4 -4', // file-check
	mcp__slack__slack_create_canvas: canvasOutline + 'M8 12h8M12 8v8', // board-plus
	mcp__slack__slack_create_conversation: 'M18 4a3 3 0 0 1 3 3v8a3 3 0 0 1 -3 3h-5l-5 3v-3h-2a3 3 0 0 1 -3 -3v-8a3 3 0 0 1 3 -3h12M12 7.5v7M8.5 11h7', // chat-new
	mcp__slack__slack_create_list: slackGrid + 'M13 17.5H22M17.5 13V22', // grid-create
	mcp__slack__slack_get_file_upload_url: fileLinkIcon, // file-url
	mcp__slack__slack_get_reactions: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0M9 10l.01 0M15 10l.01 0M9.5 15a3.5 3.5 0 0 0 5 0', // mood-smile
	mcp__slack__slack_list_channel_members: 'M5 7a4 4 0 1 0 8 0a4 4 0 1 0 -8 0M3 21v-2a4 4 0 0 1 4 -4h4a4 4 0 0 1 4 4v2M16 3.13a4 4 0 0 1 0 7.75M21 21v-2a4 4 0 0 0 -3 -3.85', // users
	mcp__slack__slack_list_user_channels: 'M5 9l14 0M5 15l14 0M11 4l-4 16M17 4l-4 16', // hash
	mcp__slack__slack_read_canvas: canvasOutline + 'M7 8h10M7 12h10M7 16h6', // board-read
	mcp__slack__slack_read_channel: 'M8 9h8M8 13h6M18 4a3 3 0 0 1 3 3v8a3 3 0 0 1 -3 3h-5l-5 3v-3h-2a3 3 0 0 1 -3 -3v-8a3 3 0 0 1 3 -3h12', // message
	mcp__slack__slack_read_file: fileTextIcon, // file-text
	mcp__slack__slack_read_list: 'M3 5a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-14M3 10h18M10 3v18', // table
	mcp__slack__slack_read_list_comments: commentBubble + 'M8 12h.05M12 12h.05M16 12h.05', // round-read
	mcp__slack__slack_read_thread: 'M21 14l-3 -3h-7a1 1 0 0 1 -1 -1v-6a1 1 0 0 1 1 -1h9a1 1 0 0 1 1 1v10M14 15v2a1 1 0 0 1 -1 1h-7l-3 3v-10a1 1 0 0 1 1 -1h2', // messages
	mcp__slack__slack_read_user_profile: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0M9 10a3 3 0 1 0 6 0a3 3 0 1 0 -6 0M6.168 18.849a4 4 0 0 1 3.832 -2.849h4a4 4 0 0 1 3.834 2.855', // user-circle
	mcp__slack__slack_schedule_message: 'M11 18l-4 3v-3H5a2 2 0 0 1 -2 -2V6a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v4M7 9h6M13 17a4.5 4.5 0 1 0 9 0a4.5 4.5 0 1 0 -9 0M17.5 14.5V17l1.5 1', // message-clock
	mcp__slack__slack_search_channels: 'M4 8h16M3 15h8M10 3l-4 18M17 3l-2 8M14 17.5a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0 -7 0M20 20l2.5 2.5', // hash-search
	mcp__slack__slack_search_emojis: 'M21 12a9 9 0 1 0 -9 9M9 10h.01M15 10h.01M9.5 15c.658 .672 1.56 1 2.5 1M15 18a3 3 0 1 0 6 0a3 3 0 1 0 -6 0M20.2 20.2l1.8 1.8', // mood-search
	mcp__slack__slack_search_public: 'M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0M21 21l-6 -6', // search
	mcp__slack__slack_search_public_and_private: 'M2 9a6.9 6.9 0 1 0 13.8 0a6.9 6.9 0 1 0 -13.8 0M11.5 15.4L14.2 21' + cornerPadlock, // search-badge
	mcp__slack__slack_search_users: 'M8 7a4 4 0 1 0 8 0a4 4 0 0 0 -8 0M6 21v-2a4 4 0 0 1 4 -4h1.5M15 18a3 3 0 1 0 6 0a3 3 0 1 0 -6 0M20.2 20.2l1.8 1.8', // user-search
	mcp__slack__slack_send_message: 'M10 14l11 -11M21 3l-6.5 18a.55 .55 0 0 1 -1 0l-3.5 -7l-7 -3.5a.55 .55 0 0 1 0 -1l18 -6.5', // send
	mcp__slack__slack_send_message_draft: 'M7 7h-1a2 2 0 0 0 -2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2 -2v-1M20.385 6.585a2.1 2.1 0 0 0 -2.97 -2.97l-8.415 8.385v3h3l8.385 -8.415M16 5l3 3', // edit
	mcp__slack__slack_update_canvas: canvasOutline + 'M8 16h2.7l6 -6a1.91 1.91 0 0 0 -2.7 -2.7l-6 6z', // board-edit
	mcp__slack__slack_update_list: slackGrid + cornerPencil, // grid-edit
	mcp__slack__slack_update_list_comment: commentBubble + 'M8.2 15.5l.15 -2.75 5.85 -5.6a1.88 1.88 0 0 1 2.6 2.7l-5.8 5.6z', // round-edit
	mcp__slack__slack_update_list_record: slackRow + 'M6.5 21l.5 -3 8 -5.3a1.7 1.7 0 0 1 2 2.8L9 21z', // one-row-edit
	// Other integrations
	discord: 'M8 9h8M8 13h6M18 4a3 3 0 0 1 3 3v8a3 3 0 0 1 -3 3h-5l-5 3v-3h-2a3 3 0 0 1 -3 -3v-8a3 3 0 0 1 3 -3h12', // message
	discord_admin: 'M12 3a12 12 0 0 0 8.5 3a12 12 0 0 1 -8.5 15a12 12 0 0 1 -8.5 -15a12 12 0 0 0 8.5 -3', // shield
	react_to_message: 'M21 12a9 9 0 1 0 -8.012 8.946M9 10h.01M15 10h.01M9.5 15a3.59 3.59 0 0 0 2.774 .99M18.994 21.5l2.518 -2.58a1.74 1.74 0 0 0 .004 -2.413a1.627 1.627 0 0 0 -2.346 -.005l-.168 .172l-.168 -.172a1.627 1.627 0 0 0 -2.346 -.004a1.74 1.74 0 0 0 -.004 2.412l2.51 2.59', // mood-heart
}
const extensionIcon = 'M4 7h3a1 1 0 0 0 1 -1v-1a2 2 0 0 1 4 0v1a1 1 0 0 0 1 1h3a1 1 0 0 1 1 1v3a1 1 0 0 0 1 1h1a2 2 0 0 1 0 4h-1a1 1 0 0 0 -1 1v3a1 1 0 0 1 -1 1h-3a1 1 0 0 1 -1 -1v-1a2 2 0 0 0 -4 0v1a1 1 0 0 1 -1 1h-3a1 1 0 0 1 -1 -1v-3a1 1 0 0 1 1 -1h1a2 2 0 0 0 0 -4h-1a1 1 0 0 1 -1 -1v-3a1 1 0 0 1 1 -1'
const connectorIcon = 'M9.785 6l8.215 8.215l-2.054 2.054a5.81 5.81 0 1 1 -8.215 -8.215l2.054 -2.054M4 20l3.5 -3.5M15 4l-3.5 3.5M20 9l-3.5 3.5'

// Transparent masks keep the original artwork’s proportions and inherit the tool ink in either theme.
const ledgerBrands = {
	// https://a.slack-edge.com/80588/marketing/img/icons/icon_slack_hash_colored.png
	slack: { ratio: '96 / 96', mask: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgBAMAAAAQtmoLAAAAMFBMVEX///////////////////////////////////////////////////////////////9Or7hAAAAAEHRSTlMAESIzRFVmd4iZqrvM3e7/dpUBFQAAAylJREFUeNrtmL9rFEEUx783ubuoKGwjVsqBgoUIpwSxERKCraawE0wwVQJitBMLrUwaUSGt5P6DC4KlIXUMxiAEFTQnaCR6elfkh7nb26/F7s7OzM3e3YCFiK+a2X2fnd03b77zdgDdsk/5/XbcObnAd4PoaKJMMpgKO/01ko1CR+ASSbIRdsokyc+d/PtqJEmWAOBA2A6KHYCDoQ93AOBm1FnsAMQ+gQdkaiqdYiuRD8eAfNz29bBoHfm6g0BWflghHZCtgtFJATKy5RmdFKAX04DAFWhVHAHMuwKPXIGvrkDzviOABxVHoHl+pQuQNfqbA2c9ANWeAQTLTq/kGqW/AsgCEMNaxv9YsLsOFJbDWcrLlRwpwHMAwCF5YQQAMg9JfwwA+gx/ks8swDWS9ItS7PQxim1AP2MZFLV2gKttwGj0qEIsiLrtmYBUtZK4aAtI3pTsfBzHK2LEGkLzak42hH3DMK8el/Mm7PuFeVXOrOgxNZJUEHWrQx2g2pFGYV/EFVUGVZdA2LVrHmha9bAp5mz+wSLgx3576p1vYtMG/KoDjDXqpaGNZUtqPAaA/TJ9gMvRjUayu5qpBGCOJPkGClACgBumfytKjNw6yT1PAdaALDDbGteWaHUmilzz3PTQ+4k6APz8CIBLk/hvPVkGyEyMewB2TgOAuHO9OlOObh6eHlJ9uTRZVyZuCwAyc+bEabamFF4hcKE9NTQrIUm+LSSqpiafZg2pgSEQl3DbSMROtykcU4HYp+UBmXUb8An3VGBFUceczZ+7ic8WINSPs4oufU3IUko4bYsTXvcSTpvo5DnscRetpAH2ei4QslB+ZdzyrYCfKJ8pgU0r0JTRCzw19K/tqUSWZPpswwSOWvyDgghGw7Huto2+YdkJNirxxv4FbSPgVPs8F+PS4a1nAXDV2MP9sXA+xXDwIlxijXjo1fDH4MQZbYkum7uPOcK/XMKl/AQOAeCHjrW1FqWw/KnecgSkDPYMcNf1o/eNuEbpiStwxBXIuQKi6DrThT+XS+xewqX9vKaWcAYgF9qionydfmmdDxGcjymcD0Kcj1rcD3O6Hxf9BobV+Q+4OWJcAAAAAElFTkSuQmCC' },
	// https://raw.githubusercontent.com/vectorize-io/hindsight/main/hindsight-favicon.png
	hindsight: { ratio: '183 / 133', mask: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAALcAAACFBAMAAADr8nQKAAAAMFBMVEX///////////////////////////////////////////////////////////////9Or7hAAAAAEHRSTlMAESIzRFVmd4iZqrvM3e7/dpUBFQAAB5BJREFUeNqtWj2LG0cYfk7ei1egQ04RSJMmgdQpUpjgYkIEsUFGLtIEAiYEUqTKT1iIwGd8QVec4QwX5B+QIoUbQ4otZHIXZPYKp7hw5lK4SCDghSh4xa3yptid0Xzt7IztqWwx89w7z/v9zgL6+vx0vo3QNTiY77PWXdEZEVGRhGEPiYio9dCEiIioeAnsVnS+LQg95odKNykkVgAxE3Homd82WoQLTkQupVaXa9+nrKkEnjdv6xIRjYFrRESpL3hGROUA0cStqj4RzbgwixBWGFChM9cFC6HY0hO8K9jYct53TdqEiDzB+8K0Ihfpm0SUIDq9V53w1OiIqASip7vASCOzI1s5gBR33/t6Fyt/K2dACdx5950brewBJdEzbBHRrrclFoiInqfoEy2bJAewwmYHiFAGxZYSm8AlGPfVwC8AG5whz5UDwDmAFBfc4GDnu3m+jw4/1b5SIEZ5DCRgLWErQXwwrqzF3xRLIKYZMNU418EXQku+tPfWVuv064xDdgMi+lqkrjNyjbgBhsQWiFAxdaaBfh0Vhy3R04yKf9b8UFsiKjMKCrlTIqKjvWFbdpTj/q4v+KgxWah2/g1ecd1wgL+4/2rY/6aeyfY4nJaSOd2/6KoxI4iK1SB1x5Zikyvyg1BODGxH8RLiRP41Ws+nNjPVxLyDBflHxcDSNQuqFttrLZuf5iEkWh26Y/ntp/qYF/h3gZa7FaAi4XUIBE8D3NO7WYgCDmTB5Tx58yJYsd7SplDwmPWgFfyWVGA0tpGn2XxsEll6Cy7pM7o2V3rS6xrFPfJU6cRs/qJM9cAtfUdk6/0GOxkRlYdjW/OXa9hCX5HZHmaG6INsnUa2zTSRNN1l3R8W5immylNfaKxa1ZryWGtkpcZWCBCrf0/D5j/3TKn0RrZPRDS/OlFcIZPORUMy1zKRN6WKUPMdcZtJ3R9OZQWOqHXdy8zGuV9fP+Y0cMwok3bFFLIUVmZSTRoLqkeydUxDwBP5lOB1UWmlalNiGbwXgF3KQamQG8g+UQGcZIlWu2f+4LnsVDkwPOQyj4gWiIkK4EwG770EK92q7yH6AxERocOAEheBi1p8XXiXc0stk38KVDKyzjGPsEwLm96jom29uQMerS06R+8/KrmGLSMp51qqLXiCUd1SE6s4j4hmsq59HUmrKbpElCJ6Tmnd6o+IngHx2GzhNkMFF64z5nOELWH3fQ18y09y7UQhN7Lr8c5UA5/4gadaN8gkd4o45FBLPb7hZaGBC7C8dsViHH2hX7If7Py1CezVgiaGUTAEh67EOJIJOWM7g11v718YxRSPwx0USvH7If/HG/7jVuMfkuPGVgan4YGrb0sgE9vOgHi+cOEovxbhea60HJnVEzPg4dFfH4l4tZECwJ3LJrmPHzx+fNx52yxmP76vHVn9csVeUxZ2VnghhPjAnqDXgq8G7qLSYGUmy5FZVBpbQ5mZ18ZGXNEnBkbY2d5xP0hIyeHo1I3tDGqFs70x6ebY0VXWjp63jpOsTjIkovPWmJm0vprYfGSoBJI4iJUmXkoFjbXRnnuM2cxrTjS5GkRn7e9b5jVjQ65RS17yEF0RXGnvohDBrTct1ESQtsiy8Hubs3dJuZvGkiEAvdCyXuGWJfF+IVQk7Uuc3m0qs2cB74+2fHIIdMsGz2gfi8RTa60mYMaDjOwqnXkk82hqqzIzq72N3Lo05y3ll7flZyPP9chn1qopyldy+wtOx/1nktZHv9ArSva7sKqOmfWbdwcFSwHWt9lQryXSdlzFH3AhFc+NUm+oT0O9x6damVhY4khuczgWzIpEZtYUhQPGp0YEKAx+S+e+Fs5vKf+7WMu5PlzY97FwVtaCjjR2u81dnX/U1cv4tKFWWIR5kFWBs8Ycx8JZkdGv/bDHlAltKC+xV4kWB9RarfWrhj4MqBKrae3AVQLuy+nkuqMGHWyPzfyTEZX7g2FzVyXOXG+erR0dZDI/G7X//eOh6l+zH/HWJ195TL1iGTw6x2tdNXqVQr6//HrB636zybCWAUPLPadZWvr8ZOSNvbRZZqI65Vxt0iNv8FSJM6uTMyXSdOvIECtxwntsweRgv6j9UEm+qeKds4BhbiGHyPVHF0zyeCVRliFz6ETOU7kYAR7XmegST+hlPRyeBQxzqzExHytXHyW8kN5HiShFvEqAm7IdRf6CC9GBeJ4ow3Ii2sXk95IPQZOAYa7aMy2BCRXAVIBXnxIREavAi5A5dKLUe0uA6ITxT9Hq7J9GAFj1+ZaYh5c3AgbzDwFU59/Xm7IEGZe88BlkWPJmVpnZlJbS54O1QkdUVBafazNr15I7lX4F3qXfZM6REaXAHiyfHE38tCk0xIS4XMYzsc14Y49cxKyYMfRIRZTlc9ab/E/GZg6PvSbE2nB/JIH35AihV/HNtD+xlRsJ/4fC1iGrHmsT31nZzDoMKveqR9/Cdr70rWSemBv71vJry11O3vaSW/Vo6eczdzVpaHX1WcswaGHTWkMdHO2oYrO2ORaz8Nr8iUJ8IJLNrLlW7qqMb3D0b9H2sdRg8Cbo7/RnZ438AgAeXdF+vvrD0z32Gsqh209PBMz/7qQH2JQI0NcAAAAASUVORK5CYII=' },
	// https://vitibot.fr/wp-content/uploads/2021/02/cropped-grappe-logo-vitibot-270x270.png
	myvitibot: { ratio: '208 / 266', mask: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAANAAAAEKBAMAAACRWMa6AAAAMFBMVEX///////////////////////////////////////////////////////////////9Or7hAAAAAEHRSTlMAESIzRFVmd4iZqrvM3e7/dpUBFQAACq9JREFUeNrtXUtwFMcZ/rt3MeTkndEiQKlU7a6QwNgHSSuSGOcgIShw7EqRgJNKILZxkgN+lQM5EZxKYicXG1wOiU/YuPyIDwhEXjYuWxLlGD8wWnEgsQNoV1VJTEDsziaXGNidzmFf8+ju6Z7unRBH/wl2eubr/5/u/90jgIgISY0202YmnQGAkpXP5wttAurIrl+bNpr/tUozb47ny9o5X/1Ejvio+Pp3UnphPn/AIlSyT/5AI1TPEwwYQgix378voQcGfzNHuFR8pV8HTvJJiwSQffY+9bfzhQkiQJcfVxQfur1AhMh+VWlNoK0WEaV3FZDQg0SCPuoLvdykcAj5S0gkvIdI0sW+9sutLr0Q7wl92ZIHIu/Ir/KVYXCI/RILKcb4vfNoqNWKbqlMSt0Qe46EpGtflZrYQyQ0XZQRxU1WeCDytrgpj3/A2hClfD5XKgNkzKyRYbx3suspUcHtY6joY98daD4cmat3T9HHXRUV3hrq7ed+5jNv5obDVBmfEMOJT9O4+RXVipobximDq98Pu+Ls99YynbD7CyFX3hJLzn5SbfCLAjrbv1UvBXgEyWf923YoEGiV38wMB+qRPZbYZnIyNBnGcOIHvEjVTQG33BzOxKCt3vv+HiCEyZCmzGcmbT5LC0MbZ/So59bf8ocfdC+eYXFF7FmulYB1t0x+hzdosUvsZ4LmNeYQ84tSxhJWOnREdUhiH33I0AfIYPx+B4chnz3ChxvLpbL+uO9ZhplNG+aNBZKfmbb84jiwvf4ve+S4sGqwf+GbVMc3RmdK9avFkz9f6+O4syD4hpxv6c/ex3Ts8Bi64ms+nX6b6BtqseRdnmgjLVh+OUWd5RmxDTFGCCEveDT0XrrZPvs197illjBDtb100S24Fcy4r/qYe+RDIqq7pR7sn7h++CIn7rNfdiEtKAQqhRZ1kQsJ8fjS/oML6U7BN1TbSy7dc2tAHOtGik8NiSuTHuedKwLjZXu/8+bBkAHm4ulgL7i6Uz2fIRZXyMUQKgHmP1RTT8JxRdDeiQW4x6+LzvRz/3pPRXAPi4dFV1SEt1QmIPudQqZOKpKtDIUGWiMXU/4p9BaalAOq3hsS6GbZMJnHEuZcI7IzIyET7C2HyPGsmVyuVDa7B7J+X0zE9RGMlarHNqfrE1y+O++9eib8fj3oCclcDkLSE34pLG+PJ+51edDGaakgj8fSGNsLAQDonZDxtsXeUnUX1RRPaHhDruDCfow+oHdaC0NNluzfszINt1o6GGqy9CHTBqBtWhiqs8TLT9RUvCpDNZb8EYw3VlFnCOAm4vZb/XSnDoYA0MGgLEhssqKBIYBlgQZt1ds6cAAFJjVwH8zTp4BcLjHKZJYtKgcuju7MZ8gnAYPMLvYgvGF0plQ8/8pafgJ1x/hMaSagcL1891SeOajncCN58Eu2IkDNKjOnxtuKeb3JAQCAFS2zbL/Dmi52uAnV/axBD7YGVXZycNgVNHdUVv2pwCAvUnyCF9E3yFP2q2ynpnHdg+aGuAlR+6WAxF8t8z4cOBlP1s8fQFLk0jktUA71TcZlzJz5zaZcvHF28ohAOZSWK3CUk1bRQoNLbpUc2ytQDo3TJtNKlNEY8pa+8aMCSRNGTqLJ0lJW/XE4gB8PT0lWJNpIlTFD77ldtYeg3iOcRNC7tVoZp5fj41p8FDvP1FvkjUO5Mupev4Wr2YqHRguo++ubmZrLzp4GBNDFK4wQq4wSRpBCtyxk8DylF+6BOMA6rk0wTQFjYwRMZR0ABrS9/VavMwEY4hG4MLEhwLAg0X4gtAlw6MykFI0AhuEogJKAYSgKoDhgnIoCCKcwTkQBhKIEisZRjRAIRQOUwEY0QEZEkgPAJBqcMraiAbKi48iOBmg2QqByFDhkFtuzUQDZs5icjgKoWsZwPAqgCmAYjwLoFGC4HAXQJGC4FsFqsI8ChurR9gNdOw0Y4Ej7gc4BxAFOltluQ2kmV0DZbJq/G/NTedw9wB5Enq05DmPsAwSbjQSAwT1lQIrPDBiADOaJB0Ku1jn5Eqtm1yyv8DoaLjVOM5jfYiH9sf6YBfSn2M7kE7NHwxHootvpSK0s88MCkf1KOpIrecJo3f64OeAG2nVv2WMNbZAn7eFsqmrN+N7WgG/7L/v6j/xNgZR2NVrvqTNt7u+BpfQn+DJTnhaQmrOzj1/Z9madaHkrf2KEVlTypow8BRRPI8YcPYBe7E5Z0ItKnRPctJQziUnmWPnSFTmBvlJnhdH2nw/BP2wicfKyvYe9mRn+oNcoTKON4yVCiM0/TdSxO2cRQkrnHk/xBuXrg1pycwYT5uBImsy8meP6RSgzOJIonRrnHnlD3esGAgfN0zx9aogflKPubD/YUxP8sNBYnk1BcSoXPi5J1nZ4kXvIEfUeyNc0Sug8WUs7Vtm1K4ffMhfyfKKzpMSo83iqOJVQHYqdLm+E0TmB7nBZzGqIRHBsLNBsQ6s/o+kq9kkDbRPp3PR3lp5QExyjc3Oxv11NVnjoRzRnccg9iFotuiCXaFxiBR/bZJSupE4m0DxKQghx+gkdezT0DcZYbb0fNXc/q9OcVGQW3mc5Z4bTAADmRvaB6d9IKNWnHuGEd6dy/+weybDf+ZVF4pITPKjMiN+osqOmOhemlJKajwgDKRZgRoSBFGtknaJAeEgNKJ4SBIqn1ICoE6UBJVUdkWFBoA5VoH5BoLQqkHm9AaVUgbDYb0gdKCEGnlAFQnCdAbWF/j+AyqoPJdcZEJlVBaKVimgcqQMJim5aFagoCJRXBcoLAinXXyYFgSqKy44cFwSqKq4G+7QgEHleDehqWVQFTagBnRfWdWfVgJ4TjiZQjhfjWBa/KayaFF9MX2HHCnPPjGQygzs4H2D6mwTziyzmF5XqPlvHA8whP5axxYwimSMnxKxdXZXyBG6j4+x3PAQxzuPKnRuknqzzlK7oZalrkkkaGksnPEJB2zQchKSw5C+uULpkZRmi9DFfojwidoRwq0VCC2+byGFhb9rpRAjnE+/lNks3kKZVv1LlTirNMeNnZwEs7LfE8P35RimbkwBONkrXxV+nJP3x1sXBu0aMhFU8NMorBJnr7+o3iHXq0Hg5LBAAMjKJUiGo7cowjRvzlrLfOU/zpJnkmzpRGoAU2g5krt4ykIDSB6MT7RVAT13f2MpfmOSTo/pvv9pGJFdxhVm7UiePlZP9bpH4uvG2k1Q2tQdolWoJR9TgUgojT7cDiNbhdSURDUPEfjqKN0QIIRf0Z7e+R/11ifaFF2eEQ2/pBmJ9T+MT3aLbwvj9hj69DGFmjex5vUALmaHxX/WKrod5pVMv0AB7OaZ0AiG2ky96Sl4QiPO0YZ1AMY58+nUC8Q4pGTqBzJDX5DmKCshQd0EFVx3vWkLnho2KIx1q+X8HiOgE4sX/pKwRyA55TRqoFJJbrRyVtAJx3kNeJxCv/jKtE4haEQq8FGYfsb/gTi0Whacuprv1b72aYY65Gs7pBaowBaT79NLdrI6wlGagLs43HrRq74uMnfSGdntyt3ofohjRi2QSH4MVHXjlKE0tPNkGW7zMEjikpMXo71Pu5xWkJQXpT8eHdOC2CpSu2iG8avs+J+Jqh2Z8aUkPOf6YwOWd0E5q/NGl6jHZswvSCfaOddlU4Gmo/yb9B39fa/4SpqzGAAAAAElFTkSuQmCC' },
	// https://www.elastic.co/apple-touch-icon.png
	elk: { ratio: '180 / 180', mask: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAALQAAAC0BAMAAADP4xsBAAAAMFBMVEX///////////////////////////////////////////////////////////////9Or7hAAAAAEHRSTlMAESIzRFVmd4iZqrvM3e7/dpUBFQAABl1JREFUeNrtWztvI1UUPjN+JLazO6ZBKxqnQVqBkFMimk0LTdyyIK0paIBVDBIVRfIDQLvSStuukSiRYgrqZIVEQbOuoHQkCkSB4rycjV+HYmbsuXNf37XHnU+TmZ2ZM2fOPd93HtdLtJa1rGW18h0z86iZuV7/BcfSylbzu5yQ2yw177Mou5lpPmBekW5Zc1a666yS7Qw031Fq5hvtAx4cdRPNhfOq7glU9WPdhWB7SasrV9pLN+XlrNZrplJnKauDvuHiuLCM1SbNlO8sYbXRaJ3ZGqtz3/Pk2fy0Y35z3oFh74XMFkdsiS1yBWt+K3piEunes6lm1NeFYXw03CAiIrYao4Kkytd/zI6KIXvYv7OELWNtxz1Ai9uIQ7zp/HhUBEJP5xHZoruJ4/AtCCUXEYecJLFAREQNWszZUngkYyr0BCPSsvtacGzoQUawIDtbckg7edLFAbxh9bXXkPyOkeOmVbX48i4RUQEz2xpHgUwNd6Bl5K7NapALEKvTzwmunrrUKXmbaqHQGruotoJGcN+1ttRDODsNGZZh0APLOs99jdCCsWlR3YVLBEkaFtUn2hOr7FpUd6STYlY9hYDGKhFRBQwQ7lusvvoh7et8dl2W90VsxlTBKg5WK+VheO9wBaqJPjxj5gFYOrmpJnq/x5dERPQic9VEb57gSVel2l5fM2pKOvH6tDKxqs6vTnUOVtUy+jo/dm1jDA2NYPXGiP9Z+Pu/NRZAzMz8r0j9Phh6A6Pb47uGu9psqRdjLno0v2+YyBgY0C9MmsvCreOWup5yacG0Hz79Jqr3F+UPzxBk11so0pWdtG/I3pXwz+GSgVfWr3qwYOD5pveGrDq0Gv1OfPCnKaZVEQUHXhBViYLV6l65jFU6cafp96nchQaPs2gNwMCrK1GpeaoNdBwjseO8RuJjZpCZoZ6miKJhao4SXBJe7iGBVxbq/dkytnRddfjnbcMafhQf/Bq/okEQcUbv9HtA4ClJ0Lev/rGF8XwNC5YAgj8AAi+SDrCKAlfu2QMvkktEtbAge/bAkx8LjIiZyXvWwIukaYW5RHkV3R7EsRJphpB9LqUdcehxGfNWsKuquDwiojPluH9QUQzGbhXJT95G8GZWq1nzE8W/DRNJ8Hy2BoYvPzDi7FFDCS914KUpas+EloKw4vM10wReaqITmNCyn1Qz/8iBiZD7RtUiCbwUdO8bAi+l+q588TS+FjVgf6eAeWGE2yXpF2IovVVMTHUzaQ4MfN2Wr6jrmLoNx+lLMxNrlv3WgpoiJnOgNzRo8U6TSBzLoH2oBsqtlvquVEYz83gHrAQG6S5GhZaUpHQfAylEA3H5oSYtlZ2MKfOpU7ZOgaafQktKfrEEHjPzoboSmcXklua53+IbelinVzehRQPjOtaPFaTN68Ba590xX49z4yiuSz6O0WJo+0shkq5114fK6L/WoEXpkiOsyIiCeNtMDli7oGQaE1pk5JTRXq+eeJ+te+6bgqivSuwWtEiGHcHzi5/tVTHg7IHTlEEHZaXfOqYRIjDKiuaFbBhWqMpJDxiSlUjXX52bHqs5jG0+cJrn5KCJ0Iy37/eMSNSNt7CRULEHhkcBG74Jc8zCETSTQ0fhYuWQeyKnTmnp0Ul4ut73H1s009kS8/sdo2Z4g4etu1j+wuPqtusmITyupjf6jlbj0qeVqQ5rleaCO3d2yNR4/DWqeh9V/Xp++7OMHTKa7+d+xT8hTzxwQ8zs9PcMfd1PZ7q/qlk5RBqe3j/NSvWJtKWcy9RqYYOsaAH61iW6BSzRwjRntnq8ODJ9yzn6E2J2fxU7IWbXiZ5AUp3IDfjEprqNqR7KVo8sEYLmAsXvuC6CTPnatEyS6hsHMOYdXYmxU1MeSFStqrHqSW61AbDVcNUCA5/bs8x/C67iPsA7eNJ9kJ5kWazmNoyYZI0HMSaSw0LHvjLGh6IDKwwXAGMaimo0jrruazgNMqugqqmRegs0IQeWTuTFzn4Jf94TtGz3wvboR9xzFbAfDVvS2x2sdIfS2AW0aGq+tpBYDS8nHM3GjNZlmeryRi/C2mgjpfu11qY2kY3B3whr0+5rbfXy+fIJ+pWJ85ZxiI4AbzcXLi8TBKj6zzuTe9nULPL8YlwlWo3u7DQTFc4UVJqVfDr/HdQhZS1fnjEzjz+jtaxlLSuV/wFI8UVlyHAi2QAAAABJRU5ErkJggg==' },
}
const ledgerSymbols = {
	kanban: 'M4 4l6 0M14 4l6 0M4 10a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2l0 -8M14 10a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v2a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2l0 -2', // layout-kanban
	discord: 'M8 12a1 1 0 1 0 2 0a1 1 0 0 0 -2 0M14 12a1 1 0 1 0 2 0a1 1 0 0 0 -2 0M15.5 17c0 1 1.5 3 2 3c1.5 0 2.833 -1.667 3.5 -3c.667 -1.667 .5 -5.833 -1.5 -11.5c-1.457 -1.015 -3 -1.34 -4.5 -1.5l-.972 1.923a11.913 11.913 0 0 0 -4.053 0l-.975 -1.923c-1.5 .16 -3.043 .485 -4.5 1.5c-2 5.667 -2.167 9.833 -1.5 11.5c.667 1.333 2 3 3.5 3c.5 0 2 -2 2 -3M7 16.5c3.5 1 6.5 1 10 0' // brand-discord
}

function toolFamily(name) {
	if (name.startsWith('hindsight_')) return 'hindsight'
	if (name.startsWith('kanban_')) return 'kanban'
	if (name === 'discord' || name === 'discord_admin') return 'discord'
	const server = /^mcp__(.+?)__/.exec(name)?.[1]
	return server && Object.hasOwn(ledgerBrands, server) ? server : null
}

const familyNames = { slack: 'Slack', hindsight: 'Hindsight', elk: 'Elastic', myvitibot: 'VitiBot', kanban: 'Kanban', discord: 'Discord' }

function actionName(name) {
	if (name === 'mcp__slack__slack_send_message_draft') return 'Draft message'
	const action = name.split('__').at(-1).replace(/^(hindsight|slack|kanban)_/, '').replaceAll('_', ' ')
	return action.charAt(0).toUpperCase() + action.slice(1)
}

function failureCount(failed, title) {
	return failed > 0 && jsxs('span', { className: 'hl-times hl-failed', title, children: ['!', number(failed)] })
}

function countLabel({ total, failed, unknown }) {
	const label = failed ? `${total}, ${failed} failed attempt${failed === 1 ? '' : 's'}` : String(total)
	return unknown ? `${label} · Outcome unknown` : label
}

function actionCount(name, count) {
	return [ledgerIcon(name), number(count.total), failureCount(count.failed), count.unknown && jsx('span', { children: 'Outcome unknown' })]
}

function familyMark(family) {
	const logo = ledgerBrands[family]
	return jsx('span', { className: 'hl-mark', 'aria-hidden': true, children: logo
		? jsx('span', { className: 'hl-logo', style: { aspectRatio: logo.ratio, maskImage: `url("${logo.mask}")` } })
		: ledgerPath(ledgerSymbols[family]) })
}

// One disclosure per service. The action counters are labels, not nested controls or filters.
function ledgerCounters(groups, selected, toggle) {
	return Array.from(groups, ([key, { family, calls, counts }]) => {
		const expanded = key === selected
		if (!family) {
			const count = counts.get(key)
			const label = `${key} · ${countLabel(count)}`
			return jsxs('button', { type: 'button', 'data-hl-tool': key, title: label, 'aria-label': label, 'aria-expanded': expanded, onClick: event => toggle(key, event.currentTarget), children: actionCount(key, count) }, key)
		}
		const label = `${familyNames[family]} · ${calls.length}`
		const actions = Array.from(counts, ([name, count]) => `${actionName(name)} ${countLabel(count)}`).join(', ')
		return jsxs('button', { type: 'button', className: 'hl-family', 'data-hl-family': family, title: `${label} — ${actions}`, 'aria-label': `${label} — ${actions}`, 'aria-expanded': expanded, onClick: event => toggle(key, event.currentTarget), children: [
			familyMark(family),
			jsx('span', { className: 'hl-operations', children: Array.from(counts, ([name, count]) => jsxs('span', {
				'data-hl-tool': name, title: `${name} · ${countLabel(count)}`, children: actionCount(name, count)
			}, name)) })
		] }, key)
	})
}

function operationPath(name) {
	const key = Object.hasOwn(ledgerIcons, name) ? name : name.replace(/^mcp__.+?__/, 'connector__')
	return Object.hasOwn(ledgerIcons, key) ? ledgerIcons[key] : null
}

function toolPath(name) {
	return operationPath(name) || (name.startsWith('mcp__') ? connectorIcon : extensionIcon)
}

function ledgerIcon(name) {
	return ledgerPath(toolPath(name))
}

function ledgerPath(path, className) {
	return jsx('svg', {
		className, 'aria-hidden': true, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2,
		strokeLinecap: 'round', strokeLinejoin: 'round',
		children: Array.isArray(path) ? path.map(layer => jsx('path', layer, layer.d)) : jsx('path', { d: path })
	})
}

const ledgerStrips = new Set(['patch', 'write_file', 'execute_code', 'browser_exec', 'hindsight_read_page', 'read_terminal', 'read_window_below', 'kanban_attachments', 'kanban_show', 'kanban_attach', 'kanban_attach_url', 'image_generate', 'video_generate', 'xai_video_edit', 'xai_video_extend', 'browser_cdp'])
const ledgerLabels = new Set(['skill_view', 'tool_describe', 'focus_pane', 'close_terminal', 'set_theme', 'browser_vault', 'kanban_heartbeat', 'react_to_message', 'gui_tour', 'show_tip'])
const isStrip = name => ledgerStrips.has(name) || /__(?:read_resource|slack_read_(?:file|canvas|list|user_profile))$/.test(name)
const isLabel = name => ledgerLabels.has(name) || name.endsWith('__slack_add_reaction')

const operationsOf = args => Array.isArray(args.operations) ? args.operations : [args]
const summary = (...fields) => fields.filter(Boolean).join(' · ')
const terms = (value, separator = ', ') => Array.isArray(value) ? value.join(separator) : typeof value === 'string' ? value : ''
const serviceRequest = name => /^mcp__(elk|myvitibot)__(get|post)$/.test(name)

// Render only the selected request fields. Headers, opaque cursors and interactive input belong in Raw.
function parameterJSON(value, indent) {
	return JSON.stringify(value, (key, item) => /password|passwd|secret|token|api[_-]?key|authorization|cookie|credential/i.test(key) ? '[hidden]' : item, indent)
}

function slackTime(value) {
	if (!/^\d{10}(\.\d+)?$/.test(value)) return value
	return new Date(Number(value) * 1000).toISOString().replace('T', ' ').replace('.000Z', 'Z')
}

function slackPreview(args) {
	const thread = args.thread_ts || args.message_ts
	const from = args.oldest || args.after, to = args.latest || args.before
	return summary(terms(args.keywords, ' '), args.filters, args.natural_language_query,
		args.channel_id, thread && `thread ${thread}`, args.reply_broadcast && 'broadcast',
		from && `from ${slackTime(from)}`, to && `to ${slackTime(to)}`, args.post_at && `at ${slackTime(args.post_at)}`,
		args.title, args.filename, args.file_id, terms(args.file_ids), args.channel_name, args.user_id, terms(args.user_ids),
		args.canvas_id, args.list_id || args.list_title, args.name_prefix, args.types, args.channel_types, args.content_types, args.cursor && 'next page')
}

function sessionPreview(args) {
	const session = [args.profile, args.session_id].filter(Boolean).join('/')
	const anchor = args.session_id && args.around_message_id != null
	return summary(session, anchor ? `message ${args.around_message_id} ±${args.window ?? 5}` : args.query || (!args.session_id && 'Recent sessions'),
		args.role_filter, args.after && `after ${args.after}`, args.before && `before ${args.before}`, args.limit && `limit ${args.limit}`)
}

// Match Desktop's device badge: unrelated tools can also have an argument named device.
const deviceTools = new Set(['terminal', 'read_file', 'write_file', 'patch', 'search_files', 'computer_use'])
function callPreview(call) {
	const label = requestLabel(call)
	const local = call.args.device === 'user' && (deviceTools.has(call.name) || call.name.startsWith('connectors__'))
	return call.unknown || call.skipped || local ? summary(call.unknown && 'Outcome unknown', call.skipped && 'Left out', local && 'Your computer', label) : label
}

function requestLabel({ name, args, edits, failed }) {
	if (name === 'session_search') return sessionPreview(args)
	if (name.startsWith('mcp__slack__slack_')) return slackPreview(args) || ledgerText(args.query) || actionName(name)
	if (serviceRequest(name)) return summary(args.operationId, args.path && parameterJSON(args.path), args.routeVariant) || actionName(name)
	if (/^mcp__(elk|myvitibot)__search_operations$/.test(name)) return terms(args.terms) || 'All operations'
	if (name === 'memory') return summary(args.target, operationsOf(args).map(op => op?.action).filter(Boolean).join(', ')) || name
	if (name === 'hindsight_retain' && typeof args.content === 'string' && args.content.trim()) return args.content
	if (name === 'process_manage') return [args.action, args.session_id].filter(Boolean).join(' ')
	if (name === 'read_file') return [args.path, args.offset && `from ${args.offset}`, args.limit && `${args.limit} lines`].filter(Boolean).join(' · ')
	if (name === 'search_files') return [args.pattern, args.path, args.file_glob].filter(Boolean).join(' · ')
	if (name === 'skill_view') return [args.name, args.file_path].filter(Boolean).join(' / ')
	if (name === 'web_extract' && Array.isArray(args.urls)) {
		// Hermes also accepts search result objects in place of URL strings.
		return args.urls.map(item => {
			const url = typeof item === 'string' ? item : item?.url || item?.href
			return typeof url === 'string' ? url.trim() : ''
		}).filter(Boolean).join(', ') || name
	}
	if (name === 'browser_vault') return args.action || name
	if (name === 'patch' || name === 'write_file') return edits.length > 1 ? `${edits.length} files` : leaf(edits[0]?.path || args.path || (failed ? 'Failed' : name))
	if (name === 'skill_manage') return operationsOf(args).filter(op => op?.action).map(op => `${op.action} ${op.name || args.name || ''}`.trim()).join(', ') || name
	if (name === 'execute_code' || name === 'browser_exec') return args.code?.split?.('\n')[0] || name
	return ledgerText(args.command ?? args.query ?? args.queries ?? args.names ?? args.name ?? args.question ?? args.prompt ?? args.operationId ?? args.action ?? args.path ?? args.urls ?? args.tasks?.[0]?.goal ?? args.text ?? args.task_id ?? args.uri ?? name)
}

function fileLanguage(path = '') {
	const ext = String(path).split('.').pop().toLowerCase()
	if (ext === 'md' || ext === 'markdown') return 'md'
	if (ext === 'jsonl' || ext === 'ndjson') return 'json'
	if (['j2', 'jinja', 'jinja2'].includes(ext)) return 'jinja'
	return ({ js: 'javascript', cjs: 'javascript', mjs: 'javascript', ts: 'typescript', py: 'python', sh: 'bash', yml: 'yaml', rs: 'rust', h: 'c', hpp: 'cpp', cc: 'cpp', cs: 'csharp', ps1: 'powershell', rb: 'ruby' })[ext] || (/^(tsx|jsx|yaml|json|css|html|sql|cpp|c|java|go|toml|xml|lua|php|vue|swift|diff|dockerfile)$/.test(ext) ? ext : '')
}

// Desktop treats Jinja as plain text. Color template spans without interpreting the surrounding document as markup.
function templateSource(text) {
	const parts = []
	let start = 0
	for (const match of text.matchAll(/\{\{|\{%|\{#/g)) {
		if (match.index < start) continue
		const close = { '{{': '}}', '{%': '%}', '{#': '#}' }[match[0]]
		const end = text.indexOf(close, match.index + 2)
		if (end < 0) break
		const className = match[0] === '{#' ? 'hl-comment' : match[0] === '{%' ? 'hl-patch-header' : 'hl-expression'
		parts.push(text.slice(start, match.index), jsx('span', { className, children: text.slice(match.index, end + 2) }, match.index))
		start = end + 2
	}
	return jsx('pre', { children: [...parts, text.slice(start)] })
}

// Desktop strips reasoning tags before protecting fences, and can unwrap Markdown lists. Color literal tokens in place, never rewriting the payload.
function literalSource(text, language) {
	const tokens = language === 'md'
		? /^[ 	]*(?:#{1,6}(?=\s)|[-+*>](?=\s)|\d+[.)](?=\s))|`+|\*\*|__|~~/gm
		: /"(?:[^"\\\r\n]|\\.)*"?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g
	const parts = []
	let start = 0
	for (const { 0: token, index } of text.matchAll(tokens)) {
		// Keep the remainder literal on dense numeric arrays instead of creating tens of thousands of spans.
		if (parts.length >= 4096) break
		const end = index + token.length
		const string = token.startsWith('"')
		const className = language === 'md' || (string && text[end] === ':') ? 'hl-patch-header' : string ? 'hl-expression' : 'hl-value'
		parts.push(text.slice(start, index), jsx('span', { className, children: token }, index))
		start = end
	}
	parts.push(text.slice(start))
	return jsx('pre', { className: 'hl-literal', children: parts })
}

// 'md' is literal file source; only 'markdown' is prose. Foreign results must not launch directives or resolve local media.
function richText(text, language) {
	if (!text) return null
	if (!sdk.MessageTextContent || !language || text.length > 100000) return jsx('pre', { children: text })
	if (language === 'md' || (language === 'json' && /^\s*<untrusted_tool_result\b/.test(text))) return literalSource(text, language)
	if (language === 'console-diff') return jsx(PatchPreview, { text })
	if (language === 'jinja') return templateSource(text)
	if (language !== 'markdown') {
		const fence = '`'.repeat(Math.max(3, ...[...text.matchAll(/^[ 	]*(`+)/gm)].map(match => match[1].length + 1)))
		text = `${fence}${language}\n${text}\n${fence}`
	}
	return jsx(sdk.MessageTextContent, { text, media: false, previewOnly: true })
}

// Only image tools supply a preview. Keep the destination inside a single link, even for paths containing spaces or parentheses.
function ledgerImage(name, args, result) {
	const source = name === 'vision_analyze' ? args.image_url || result.image_url || result.image_path
		: name === 'browser_exec' ? result.screenshot_path : null
	if (typeof source !== 'string') return null
	const path = source.trim()
	if (/^data:image\//i.test(path)) return path
	if (/[<>\x00-\x1f]/.test(path) || !/\.(?:png|jpe?g|gif|webp|bmp|svg)(?:[?#].*)?$/i.test(path)) return null
	return /^(?:https?:\/\/|\/(?![/\\]|%2f|%5c)|~\/|[a-z]:[\\/]|file:\/\/\/[^/\\])/i.test(path) ? path : null
}

// Only Desktop's native rows can resolve split-tile paths or display data URLs outside the message renderer.
function needsNativeImage(row, image) {
	return image && (/^data:/i.test(image) || row.closest('[data-chat-surface]')?.dataset.sessionAnchor !== 'workspace')
}

function imageCaption({ name, args, result }, output) {
	if (result.already_in_context) return ''
	// Live results can still carry image bytes. The gateway may cut the JSON inside the image, after the complete text part.
	if (result._multimodal && Array.isArray(result.content)) {
		output = result.content.filter(part => part?.type === 'text').map(part => part.text).join('\n')
	} else if (result.truncated && /^\s*\{\s*"_multimodal"\s*:\s*true/.test(result.output)) {
		const text = /"text"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(result.output)?.[1]
		if (!text) return ''
		try { output = JSON.parse(text) } catch { return '' }
	}
	const text = ledgerText(output).replace(/(?:^|\n)\[screenshot\]\s*$/, '')
	if (name === 'vision_analyze' && /^Image (?:loaded into your context|attached natively for the main model)/.test(text)) {
		// The echoed question can contain its own “Note:” lines before the tool's crop or scale note.
		const receipt = typeof args.question === 'string' ? text.replace(`Question: ${args.question.trim()}`, '') : text
		return receipt.match(/^Note: .+$/m)?.[0] || ''
	}
	return text
}

// One code block per file, not one renderer per match. Keep the original line numbers out of the lexer.
function sourceRows(numbers, lines, language) {
	return jsxs('div', { className: 'hl-source', children: [
		jsx('pre', { className: 'hl-lines', children: numbers.join('\n') }),
		jsx('div', { children: richText(lines.join('\n'), language) })
	] })
}

function searchResults(result) {
	// Each file mounts an independent Desktop renderer. Short matches across many paths can cost more than a single large file.
	const maxGroups = 32
	const groups = []
	function add(path, line, content) {
		if (groups.at(-1)?.path !== path) groups.push({ path, numbers: [], lines: [] })
		const group = groups.at(-1)
		group.numbers.push(line)
		group.lines.push(content)
	}
	if (typeof result.matches_text === 'string') {
		if (result.matches_text.length > 100000) return null
		let path, pending = false
		for (const row of result.matches_text.replace(/\r?\n$/, '').split(/\r?\n/)) {
			const match = /^  (\d+): (.*)$/.exec(row)
			if (match && path) {
				add(path, match[1], match[2])
				pending = false
			} else {
				if (!row || pending || match || groups.length >= maxGroups) return null
				path = row
				pending = true
			}
		}
		if (pending) return null
	} else if (Array.isArray(result.matches)) {
		for (const hit of result.matches) {
			if (typeof hit?.path !== 'string' || !Number.isInteger(hit.line) || typeof hit.content !== 'string' || hit.content.includes('\n')) return null
			if (groups.length >= maxGroups && groups.at(-1).path !== hit.path) return null
			add(hit.path, hit.line, hit.content)
		}
	}
	if (!groups.length) return null
	return jsxs('div', { children: [
		groups.map(({ path, numbers, lines }, i) => jsxs('div', { children: [
			jsx('div', { className: 'hl-path', children: path }), sourceRows(numbers, lines, fileLanguage(path))
		] }, i)),
		richText([result.warning, result.limit_reason, result.error].filter(Boolean).map(ledgerText).join('\n'))
	] })
}

function filePreview(text, path) {
	const lang = fileLanguage(path)
	if (!lang || text.length > 100000) return richText(text)
	if (!['md', 'jinja', 'json'].includes(lang)) return richText(text, lang)
	const rows = text.replace(/\r?\n$/, '').split(/\r?\n/).map(line => /^(\d+)\|(.*)$/.exec(line))
	if (!rows.every(Boolean)) return richText(text, lang === 'md' ? 'markdown' : lang)
	const lines = rows.map(row => row[2])
	if (lang !== 'md') return sourceRows(rows.map(row => row[1]), lines, lang)
	// Markdown paragraphs, tables and fences span lines. Keep their source mapping available without inserting numbers into the prose.
	const range = rows.length === 1 ? `Line ${rows[0][1]}` : `Lines ${rows[0][1]}–${rows.at(-1)[1]}`
	return jsxs('div', { children: [
		jsxs('details', { children: [jsx('summary', { children: `${range} · numbered source` }), jsx('pre', { children: text })] }),
		richText(lines.join('\n'), 'markdown')
	] })
}

function skillPreview(text, path) {
	if (path && fileLanguage(path) !== 'md') return richText(text, fileLanguage(path))
	const front = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(text)?.[0] || ''
	return jsxs('div', { children: [richText(front, 'yaml'), richText(text.slice(front.length), 'markdown')] })
}

function archivedSkill(text, path) {
	const marker = /^Preview \(first [\d,]+ chars\):\r?\n/m.exec(text)
	if (!marker) return richText(text)
	const archive = /^Full output saved to: (.+)$/m.exec(text)?.[1]
	const preview = text.slice(marker.index + marker[0].length).replace(/\r?\n<\/persisted-output>\s*$/, '')
	const body = preview.replace(/^<tool-result-metadata>\r?\n[\s\S]*?\r?\n<\/tool-result-metadata>\r?\n\r?\n/, '')
	return jsxs('div', { children: [
		jsx('div', { className: 'hl-path', children: summary('Archived · preview only', archive) }),
		body.startsWith('<tool-result-metadata>') ? richText(body, 'json') : skillPreview(body, path)
	] })
}

// These are display hints, not validation. Saved external results include a warning, and live JSON can stop mid-token.
function outputLanguage(text) {
	if (/^\s*<untrusted_tool_result\b/.test(text) || /^\s*(?:\{\s*["}]|\[\s*(?:[\[\]{"\d-]|true\b|false\b|null\b))/.test(text)) return 'json'
	if (/^--- [^\n]+\n\+\+\+ [^\n]+\n@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/m.test(text)) return 'console-diff'
	return ''
}

function ledgerResult(call, edit) {
	if (edit?.diff) return richText(edit.diff, 'diff')
	const { name, args, part, result } = call
	if (part.result === undefined && !result.error && !result.inline_diff && !result.diff) return part.interrupted ? 'Interrupted' : part.completedAt ? 'No output recorded' : 'Waiting for output…'
	if (name === 'memory' && !call.failed && result.success === true && !result.staged && typeof result.message === 'string' && result.message) {
		return jsx('pre', { children: summary(result.message, result.usage) })
	}
	if (name === 'skill_view' && typeof result.content === 'string') return skillPreview(result.content, args.file_path || result.file)
	if (name === 'search_files') {
		const matches = searchResults(result)
		if (matches) return matches
	}
	if (name === 'process_manage' && 'output_preview' in result) {
		const preview = ledgerText(result.output_preview || result.output || result.error || 'No output recorded')
		return jsxs('div', { children: [
			jsx('div', { children: [result.status, result.pid && `PID ${result.pid}`, result.uptime_seconds != null && `${result.uptime_seconds}s`].filter(Boolean).join(' · ') }),
			richText(preview, outputLanguage(preview)),
			richText(result.command, 'bash')
		] })
	}
	const value = result.diff || result.inline_diff || (result.result ?? part.result)
	const output = result.output != null ? [result.output, result.stderr, result.error].filter(Boolean).map(ledgerText).join('\n') : result.content ?? result.matches_text ?? result.analysis ?? result.error ?? value
	if (call.image) {
		// The SDK exposes Desktop's gateway-aware, zoomable viewer through MessageTextContent. Only the image goes through it, never the instructions or response.
		// Use Desktop's encoded file link so its citation cleanup cannot change chart[1].png into chart.png.
		const link = /^https?:/i.test(call.image) ? `![Tool image](<${call.image}>)`
			: `[Tool image](#media-image:${encodeURIComponent(call.image).replace(/~/g, '%7E').replace(/\(/g, '%28').replace(/\)/g, '%29')})`
		const image = jsx(sdk.MessageTextContent, { text: link, media: false })
		const text = imageCaption(call, output)
		return jsxs('div', { children: [image, text && jsx('pre', { children: text })] })
	}
	const text = ledgerText(output) || 'No output'
	if (result.diff || result.inline_diff) return richText(text, 'diff')
	if (name === 'read_file' && !call.failed && typeof output === 'string') return filePreview(text, args.path)
	if (name === 'skill_view' && text.startsWith('<persisted-output>')) return archivedSkill(text, args.file_path)
	if (name === 'web_extract' && !result.error) return richText(text, 'json')
	if (typeof output === 'object') return richText(text, 'json')
	if (name === 'hindsight_reflect' || name === 'hindsight_recall') return richText(text, 'markdown')
	return richText(text, outputLanguage(text) || (name === 'web_search' ? 'markdown' : ''))
}

function canAnimate(node) {
	return node.animate && !node.ownerDocument.defaultView.matchMedia('(prefers-reduced-motion: reduce)').matches
}

const rollTiming = { duration: 200, easing: 'cubic-bezier(.22,.72,.24,1)' }

// A fresh counter rolls in from an empty slot. Clip to its final bounds like the fixed window around an incrementing digit.
function rollIn(node, clip = false) {
	const frames = [{ transform: 'translateY(100%)' }, { transform: 'translateY(0)' }]
	if (clip) {
		frames[0].clipPath = 'inset(0 0 100% 0)'
		frames[1].clipPath = 'inset(0 0 0% 0)'
	}
	return node.animate(frames, rollTiming)
}

// Webapp UI scale changes viewport rectangles, not the CSS lengths used for layout and translation.
function ledgerScale(node, rect) {
	return node.currentCSSZoom || (node.offsetWidth && rect.width / node.offsetWidth) || 1
}

function ledgerHeight(node) {
	const rect = node.getBoundingClientRect()
	return rect.height / ledgerScale(node, rect)
}

// Snapshot the mounted row just before React inserts the new items. Relative offsets ignore transcript scrolling and avoid sliding a whole service and its actions twice.
function headerPositions(root) {
	const positions = new Map()
	const origin = root.getBoundingClientRect()
	const scale = ledgerScale(root, origin)
	for (const el of root.querySelectorAll('.hl-tools > button, .hl-operations > span, .hl-files, .hl-files > button, .hl-digit, .hl-times')) {
		const parent = el.parentElement.closest('button, .hl-files, .hl-operations > span, .hl-times')
		const box = el.getBoundingClientRect()
		const base = positions.get(parent)?.box || origin
		positions.set(el, { box, parent, x: (box.left - base.left) / scale, y: (box.top - base.top) / scale })
	}
	return positions
}

class LedgerHeader extends Component {
	getSnapshotBeforeUpdate(previous) {
		if (previous.calls === this.props.calls || !canAnimate(this.node)) return null
		// File edits and failures can add a counter without appending a call.
		if (previous.calls.length === this.props.calls.length && this.props.calls.every((call, i) => {
			const old = previous.calls[i]
			return call.name === old.name && call.failed === old.failed && (call.part === old.part || (!call.edits.length && !old.edits.length && call.name !== 'patch' && call.name !== 'write_file'))
		})) return null
		return headerPositions(this.node)
	}
	componentDidMount() {
		// Stored transcripts and a return from the native view are not new tool activity.
		if (this.props.live && canAnimate(this.node)) {
			for (const el of this.node.querySelectorAll('.hl-tools > button, .hl-files > button')) rollIn(el, true)
		}
	}
	componentDidUpdate(previous, state, before) {
		if (!before) return
		const after = headerPositions(this.node)
		for (const [el, { parent, x, y }] of after) {
			const old = before.get(el)
			if (!old) {
				// A new group already carries its own icons and digits. Animate only the outermost addition.
				if (!parent || before.has(parent)) rollIn(el, true)
			} else if (old.x !== x && old.y === y) {
				// Translate is independent of the vertical roll on the digit inside the slot.
				el.animate([{ translate: `${old.x - x}px 0` }, { translate: '0px 0' }], rollTiming)
			}
		}
	}
	render() {
		return jsx('div', { className: 'hl-main', ref: node => { this.node = node }, children: this.props.children })
	}
}

// Positions are keyed from the right, so 99 → 100 adds a hundreds place without remounting the tens and units.
function RollingDigit({ digit }) {
	const node = useRef(null)
	const last = useRef(digit)
	useLayoutEffect(() => {
		const current = node.current, previous = last.current
		last.current = digit
		if (digit === previous || !canAnimate(current)) return
		const old = current.cloneNode(false)
		old.textContent = previous
		old.setAttribute('aria-hidden', 'true')
		old.className = 'hl-old'
		current.after(old)
		const enter = rollIn(current)
		const leave = old.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-100%)' }], { ...rollTiming, fill: 'forwards' })
		leave.onfinish = () => old.remove()
		return () => { enter.cancel(); leave.cancel(); old.remove() }
	}, [digit])
	return jsx('span', { className: 'hl-digit', children: jsx('span', { ref: node, children: digit }) })
}

function number(value) {
	const digits = String(value)
	return jsx('span', { className: 'hl-number', children: Array.from(digits, (digit, index) => jsx(RollingDigit, { digit }, digits.length - index)) })
}

function delta(edit) {
	return jsxs('span', { className: 'hl-delta', children: [
		edit.unknown && jsx('span', { title: 'Some edits have no recorded line counts', children: '?' }),
		(!edit.unknown || edit.plus || edit.minus) ? jsxs('span', { className: 'hl-plus', children: ['+', number(edit.plus)] }) : null,
		(!edit.unknown || edit.plus || edit.minus) ? jsxs('span', { className: 'hl-minus', children: ['−', number(edit.minus)] }) : null
	] })
}

// Clip the full-size body rather than scaling the text. Keep it mounted during the closing animation only.
function LedgerFold({ children }) {
	const box = useRef(null)
	const last = useRef(null)
	const [retained, retain] = useState(false)
	const open = !!children
	useLayoutEffect(() => {
		if (open) last.current = children
	})
	useLayoutEffect(() => {
		const el = box.current
		if (!open && !retained) return
		if (open) retain(true)
		const finish = () => { if (!open) { last.current = null; retain(false) } }
		if (!canAnimate(el)) { finish(); return }
		const frames = [{ gridTemplateRows: '0fr' }, { gridTemplateRows: '1fr' }]
		const animation = el.animate(open ? frames : frames.reverse(), { duration: open ? 185 : 155, easing: 'cubic-bezier(.22,.72,.24,1)' })
		animation.onfinish = finish
		return () => { animation.onfinish = null; animation.cancel() }
	}, [open])
	return jsx('div', { className: 'hl-fold', ref: box, inert: !open, children: jsx('div', { children: children || (retained ? last.current : null) }) })
}

function ledgerExit(call) {
	const code = call.result.exit_code
	return Number.isInteger(code)
		? jsx('span', { className: code === 0 ? 'hl-plus' : 'hl-minus', title: `Exit code ${code}`, children: code })
		: jsx('span', { title: 'No recorded exit code', children: '—' })
}

// Desktop can classify an indented V4A patch as a Markdown list, bypassing its diff highlighter.
const PatchPreview = memo(function PatchPreview({ text }) {
	if (text.length > 100000) return jsx('pre', { children: text })
	return jsx('pre', { className: 'hl-patch', children: text.split(/(\n)/).map((line, index) => {
		const className = line.startsWith('+') ? 'hl-plus' : line.startsWith('-') ? 'hl-minus'
			: line.startsWith('***') || line.startsWith('@@') ? 'hl-patch-header' : null
		return className ? jsx('span', { className, children: line }, index) : line
	}) })
})

function committedProps(element) {
	if (element) return element[Object.keys(element).find(key => key.startsWith('__reactProps$'))]
}

// The SDK doesn't export loadFullToolOutput. Use the owning ToolEntry's Show all action, so Desktop handles the tile, profile, in-flight request and cache. Even a closed ToolDrawerBody receives its ToolEntryBody element.
function savedOutput(row, part) {
	if (!row.isConnected || !part.resultRowId) return null
	const body = committedProps(row)?.children?.[1]?.props?.children?.props
	const current = body?.part
	return current?.resultRowId === part.resultRowId && current.toolCallId === part.toolCallId && current.toolName === part.toolName && typeof body.isTruncatedPreview === 'boolean' ? body : null
}

function SavedCallDetails({ item, ...props }) {
	const { row, part } = props.call
	const loading = useRef(null)
	const [output, setOutput] = useState(null)
	const [attempt, retry] = useState(0)
	useLayoutEffect(() => {
		function loaded(fullPart) {
			const call = ledgerCall(fullPart)
			item.recordOutcome(props.call, call)
			// A screenshot path may appear only after the preview cutoff. Keep the text and Raw, but don't resolve it in another session.
			if (needsNativeImage(row, call.image)) call.image = null
			setOutput({ call })
		}
		const initial = savedOutput(row, part)
		if (!initial) { setOutput({ unavailable: true }); return }
		if (!initial.isTruncatedPreview) return loaded(initial.part)
		if (typeof initial.onShowAll !== 'function') { setOutput({ unavailable: true }); return }
		setOutput(null)
		if (!initial.previewLoading) initial.onShowAll()
		// Show all returns void and a closed drawer commits new props without a DOM mutation. Check only this row while the request is pending.
		const deadline = performance.now() + 60000
		let delay = 32
		function check() {
			// An outgoing fold retains its children until the animation finishes or reverses.
			if (loading.current?.closest('.hl-fold[inert]')) { timer = setTimeout(check, 100); return }
			const body = savedOutput(row, part)
			if (!body) setOutput({ unavailable: true })
			else if (!body.isTruncatedPreview) loaded(body.part)
			else if ((body !== initial && body.previewError) || performance.now() >= deadline) setOutput({ failed: true })
			else {
				delay = Math.min(delay * 2, 250)
				timer = setTimeout(check, delay)
			}
		}
		let timer = setTimeout(check, delay)
		return () => clearTimeout(timer)
	}, [item, row, part, attempt])
	if (!output) return jsx('div', { role: 'status', ref: loading, children: 'Loading full output…' })
	if (output.call) return jsx(CallDetails, { ...props, call: output.call })
	return jsxs('div', { children: [
		output.failed ? jsx('button', { type: 'button', onClick: () => retry(n => n + 1), children: 'Could not load full output · Retry' }) : jsx('div', { children: 'Full output unavailable' }),
		jsx(CallDetails, props)
	] })
}

// A replacement request isn't a file hunk. Keep shared context once and never use these lines for file totals.
function replacementPreview(before, after) {
	const oldLines = before ? before.split(/\r?\n/) : []
	const newLines = after ? after.split(/\r?\n/) : []
	const shared = Math.min(oldLines.length, newLines.length)
	let start = 0, end = 0
	while (start < shared && oldLines[start] === newLines[start]) start++
	while (end < shared - start && oldLines.at(-1 - end) === newLines.at(-1 - end)) end++
	return [
		...oldLines.slice(0, start).map(line => ' ' + line),
		...oldLines.slice(start, oldLines.length - end).map(line => '-' + line),
		...newLines.slice(start, newLines.length - end).map(line => '+' + line),
		...oldLines.slice(oldLines.length - end).map(line => ' ' + line)
	].join('\n')
}

function changeBlock(label, content, index) {
	return jsxs('div', { children: [jsx('div', { className: 'hl-patch-header', children: label }), content] }, index)
}

function requestedPatch(op, path, index) {
	if (typeof op.old_string !== 'string' || typeof op.new_string !== 'string') return null
	return changeBlock(summary('Requested patch', path, op.replace_all && 'replace all'), jsx(PatchPreview, { text: replacementPreview(op.old_string, op.new_string) }), index)
}

function skillInput(args) {
	return operationsOf(args).map((op, index) => {
		if (typeof op?.action !== 'string') return null
		const file = op.action === 'delete' ? null : op.file_path || 'SKILL.md'
		const path = [op.category, op.name || args.name, file].filter(Boolean).join('/')
		if (op.action === 'patch' && !op.content) return requestedPatch(op, path, index)
		const text = op.action === 'write_file' ? op.file_content : op.content
		const action = op.action === 'patch' ? 'rewrite' : op.action.replaceAll('_', ' ')
		return changeBlock(summary(`Requested ${action}`, path), typeof text === 'string' && jsx('pre', { children: text }), index)
	})
}

function memoryInput({ args, result, failed }) {
	// The receipt indexes full entries by operation number (including intervening adds), not patch number.
	const recorded = !failed && result.success === true && !result.staged ? result : {}
	const batch = Array.isArray(args.operations)
	return operationsOf(args).map((op, index) => {
		if (!['add', 'patch', 'replace', 'remove'].includes(op?.action)) return null
		const id = index + 1
		let before = op.action === 'add' ? '' : op.old_text
		let after = op.action === 'remove' ? '' : op.content ?? op.new_text
		let label = `Requested ${op.action}`
		if (op.action === 'patch') {
			const old = batch ? recorded.patched_entries?.[id] : recorded.patched_entry_before
			const next = batch ? recorded.patched_entries_after?.[id] : recorded.patched_entry_after
			if (typeof old === 'string' && typeof next === 'string') {
				before = old
				after = next
				label = 'Recorded patch'
			}
		} else if (op.action === 'replace' || op.action === 'remove') {
			// A legacy whole-entry selector can be only a fragment of the entry.
			const old = batch ? recorded[`${op.action}d_entries`]?.[id] : recorded[`${op.action}d_entry`]
			if (typeof old === 'string') {
				before = old
				if (op.action === 'remove') label = 'Recorded removal'
			} else label += ' · matching text'
		}
		if (typeof before !== 'string' || typeof after !== 'string') return null
		return changeBlock(label, jsx(PatchPreview, { text: replacementPreview(before, after) }), index)
	})
}

const LedgerInput = memo(function LedgerInput({ call }) {
	const { name, args, result } = call
	if (name === 'memory') return memoryInput(call)
	if (name === 'terminal') {
		const context = summary(args.workdir, result.session_id || (args.background && 'Background'), result.pid && `PID ${result.pid}`)
		return context && jsx('pre', { className: 'hl-patch-header', children: context })
	}
	if (name.startsWith('mcp__slack__slack_')) {
		const text = args.message ?? args.initial_comment
		return typeof text === 'string' && jsx('pre', { children: text })
	}
	if (serviceRequest(name)) {
		const { path, query, body, bodyEncoding } = args
		const json = parameterJSON({ path, query, body: bodyEncoding === 'base64' ? '[binary data]' : body }, 2)
		return json !== '{}' && richText(json, 'json')
	}
	if (result.diff || result.inline_diff) {
		// A completed write may have a diff but no other native way to inspect the submitted Markdown.
		if (name === 'write_file' && fileLanguage(args.path) === 'md' && typeof args.content === 'string') {
			return jsxs('details', { children: [jsx('summary', { children: 'Markdown source' }), richText(args.content, 'md')] })
		}
		return null
	}
	if (name === 'skill_manage') return skillInput(args)
	if (name === 'patch') return typeof args.patch === 'string' ? jsx(PatchPreview, { text: args.patch }) : requestedPatch(args, args.path)
	const input = args.code ?? args.patch ?? args.content
	if (isStrip(name) && typeof input === 'string') return richText(input, name === 'write_file' ? fileLanguage(args.path) : 'python')
	return null
})

const CallDetails = memo(function CallDetails({ call, edit, showOriginal }) {
	const [raw, setRaw] = useState(false)
	const { part } = call
	return jsxs('div', { className: 'hl-details', children: [
		jsx('div', { className: 'hl-body', children: raw
			? jsx('pre', { children: ledgerText({ args: part.args, result: part.result, metadata: part.toolResultMetadata }) })
			: jsxs('div', { children: [
				call.unknown && jsx('div', { children: 'The app may have acted without replying. Check before trying again.' }),
				jsx(LedgerInput, { call }),
				jsx('div', { className: 'hl-output', children: ledgerResult(call, edit) }),
				(call.result.truncated || call.result.stdout_truncated) && jsx('div', { children: 'Truncated by the tool' })
			] }) }),
		jsxs('div', { className: 'hl-actions', children: [
			jsx('button', { type: 'button', title: 'Raw input and output', 'aria-pressed': raw, onClick: () => setRaw(!raw), children: '{}' }),
			jsx('button', { type: 'button', title: 'Show original Desktop rows', onClick: () => showOriginal(true), children: '↳' })
		] })
	] })
})

// ResizeObserver delivers initial sizes before paint. Read the whole batch before toggling masks, including after a text-only change.
function measurePreviews(entries) {
	const overflow = entries.map(({ target }) => target.scrollWidth > target.clientWidth)
	entries.forEach(({ target }, i) => target.toggleAttribute('data-overflow', overflow[i]))
}

function LedgerPreview({ call, text, open, observer }) {
	const ref = useRef(null)
	useLayoutEffect(() => {
		const node = ref.current
		if (open) { node.removeAttribute('data-overflow'); return }
		observer.observe(node)
		return () => observer.unobserve(node)
	}, [observer, open, text])
	const user = call.args.device === 'user'
	const command = call.args.command ?? text
	return jsx('div', { className: 'hl-preview', ref, children: call.name === 'terminal' && open
		? jsxs('div', { children: [user && 'Your computer', richText(command, user && /^powershell/i.test(command) ? 'powershell' : 'bash')] })
		: text })
}

function LedgerCalls({ item, calls, file, name, family, showOriginal, selected, choose }) {
	const detail = call => call && jsx(call.part.resultTruncated ? SavedCallDetails : CallDetails, { item, call, edit: file?.edits.get(call), showOriginal }, call.id)
	const current = calls.find(call => call.id === selected)

	const strip = file || isStrip(name) || isLabel(name)
	const [observer] = useState(() => strip ? null : new ResizeObserver(measurePreviews))
	if (strip) {
		return jsxs('div', { className: 'hl-level', children: [
			jsx('div', { className: 'hl-strip', children: calls.map((call, index) => {
				const label = file && call.failed ? summary(file.user && 'Your computer', `Failed edit: ${file.path}`) : callPreview(call)
				const edit = file ? file.edits.get(call) : call.edits.length === 1 ? call.edits[0] : null
				const text = isLabel(name) ? label : index + 1
				const failure = call.failed && jsx('span', { className: 'hl-failed', role: 'img', 'aria-label': 'Failed', children: '!' })
				if (name === 'browser_vault' || (isLabel(name) && call.part.result == null && !call.failed)) return jsxs('span', { children: [text, failure] }, call.id)
				return jsxs('button', { type: 'button', title: label, 'aria-expanded': call === current, onClick: () => choose(call.id), children: [
					text, edit && delta(edit), name === 'execute_code' && ledgerExit(call), failure
				] }, call.id)
			}) }),
			jsx(LedgerFold, { children: detail(current) })
		] })
	}
	return jsx('div', { className: 'hl-level', 'data-hl-open-family': family || undefined, children: calls.map(call => {
		const open = call === current
		const process = name === 'process_manage'
		const command = name === 'terminal'
		const failed = call.failed
		const text = callPreview(call)
		return jsxs('div', { children: [
			jsxs('div', { className: 'hl-line', 'data-hl-operation': call.name, children: [
				jsx('button', { type: 'button', className: 'hl-toggle', 'aria-label': `#${call.index} ${family ? actionName(call.name) + ' ' : ''}${failed ? 'Failed: ' : ''}${text}`, title: family ? call.name : undefined, 'aria-expanded': open, onClick: () => choose(call.id) }),
				jsx('span', { className: 'hl-caret', 'aria-hidden': true, children: '›' }),
				jsx('span', { className: 'hl-ordinal', children: `#${call.index}` }),
				failed && jsx('span', { className: 'hl-failed', 'aria-hidden': true, children: '!' }),
				family && jsxs('span', { className: 'hl-operation', children: [ledgerIcon(call.name), jsx('span', { children: actionName(call.name) })] }),
				(command || process) && ledgerExit(call),
				jsx(LedgerPreview, { call, text, open, observer }),
				process && !open && jsx('span', { children: call.result.status })
			] }),
			jsx(LedgerFold, { children: detail(open && call) })
		] }, call.id)
	}) })
}

// Keep the outgoing calls mounted only until they slide out. The next group is measured at its natural height before paint, including when switching away from an expanded result.
function useLedgerSelection() {
	const [{ selected, opened }, setSelection] = useState({ selected: null, opened: null })
	const select = (selected, opened = null) => setSelection({ selected, opened })
	const panel = useRef(null)
	const moving = useRef(null)
	const incoming = useRef(null)
	const cancel = () => {
		const animation = moving.current
		if (animation) { animation.onfinish = null; animation.cancel() }
		moving.current = null
		incoming.current = null
	}
	useLayoutEffect(() => {
		const next = incoming.current
		const el = panel.current
		cancel()
		if (el && next?.key === selected && canAnimate(el)) {
			moving.current = el.animate([
				{ height: `${next.height}px`, opacity: 0, transform: `translateX(${10 * next.direction}px)` },
				{ height: `${ledgerHeight(el)}px`, opacity: 1, transform: 'translateX(0)' }
			], { duration: 108, easing: rollTiming.easing })
		}
	}, [selected])
	useLayoutEffect(() => cancel, [])

	function toggle(key, button) {
		const el = panel.current
		const from = button.closest('.hl-main').querySelector('[aria-expanded=true]')
		cancel()
		if (!selected || !el || !from || selected === key || !canAnimate(el)) {
			select(selected === key ? null : key)
			return
		}
		const direction = (from.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING) ? 1 : -1
		const animation = el.animate([
			{ opacity: 1, transform: 'translateX(0)' },
			{ opacity: 0, transform: `translateX(${-8 * direction}px)` }
		], { duration: 82, easing: 'ease-in', fill: 'forwards' })
		moving.current = animation
		animation.onfinish = () => {
			incoming.current = { key, direction, height: ledgerHeight(el) }
			select(key)
		}
	}
	function follow(key, id) {
		cancel()
		select(key, id)
	}
	return { selected, opened, choose: id => select(selected, id === opened ? null : id), toggle, panel, follow }
}

// Measure the wait for Desktop's results, not individual execution times: parallel receipts can arrive together.
function LiveTimer({ since }) {
	const elapsed = () => Math.max(0, Date.now() - since)
	const [seconds, setSeconds] = useState(() => Math.floor(elapsed() / 1000))
	useEffect(() => {
		let timer
		function tick() {
			const ms = elapsed()
			setSeconds(Math.floor(ms / 1000))
			timer = setTimeout(tick, 1000 - ms % 1000)
		}
		tick()
		return () => clearTimeout(timer)
	}, [since])
	return jsxs('span', { className: 'hl-wait', title: 'Waiting for tool results', children: [
		jsx('span', { className: 'hl-spinner', 'aria-hidden': true }), `${seconds}s`
	] })
}

function liveLabel(call) {
	const { name, args } = call
	if (name === 'patch' && !args.path) return summary(args.device === 'user' && 'Your computer', call.target ? leaf(call.target) : 'Patch')
	const list = name === 'tool_describe' ? args.names : name === 'hermes_tool_search' ? args.queries : null
	const label = Array.isArray(list) ? list.join(', ') : callPreview(call)
	const preview = String(label || '').slice(0, 256).split('\n', 1)[0]
	return preview || actionName(name)
}

// Keep the maximum wrapped height until the next visible block. Only the small live strip is observed, never the transcript.
class LiveStrip extends Component {
	componentDidMount() {
		this.observer = new ResizeObserver(() => this.reserve())
		this.observer.observe(this.line)
		this.reserve()
	}
	reserve() {
		const rect = this.line.getBoundingClientRect()
		const scale = ledgerScale(this.line, rect)
		const width = rect.width / scale, height = rect.height / scale
		if (!width || !height) return
		if (this.width !== width || height > this.height) {
			this.width = width
			this.height = height
			this.line.parentElement.style.minHeight = `${height}px`
		}
	}
	componentWillUnmount() {
		this.observer.disconnect()
		// The last receipt and the next prose block can arrive in one commit. Keep just the departing ink, not the reserved row.
		const { item, pending } = this.props
		if (pending.length && !item.entry.reserved && item.target.isConnected && canAnimate(this.line)) {
			const ledger = this.line.closest('.hl-ledger')
			this.depart(ledger, this.snapshot([]))
		}
	}
	getSnapshotBeforeUpdate(previous) {
		const { pending } = this.props
		if (!previous.pending.length || previous.pending === pending || !canAnimate(this.line)) return null
		return this.snapshot(pending)
	}
	snapshot(pending) {
		const active = new Set(pending.map(call => call.id))
		const exiting = Array.from(this.line.querySelectorAll('.hl-wait, [data-hl-live]')).filter(node =>
			node.hasAttribute('data-hl-live') ? !active.has(node.dataset.hlLive) : !pending.length)
		if (!exiting.length) return null
		const ledger = this.line.closest('.hl-ledger')
		const origin = ledger.getBoundingClientRect()
		const scale = ledgerScale(ledger, origin)
		return exiting.map(node => {
			const box = node.getBoundingClientRect()
			const copy = node.cloneNode(true)
			copy.removeAttribute('data-hl-live')
			return { copy, left: (box.left - origin.left) / scale, top: (box.top - origin.top) / scale, width: box.width / scale }
		})
	}
	componentDidUpdate(previous, state, exits) {
		this.depart(this.exits, exits)
	}
	depart(parent, exits) {
		// Clip each departing item at its old position so wrapped lines don't paint over each other or the newly opened result.
		for (const { copy, left, top, width } of exits || []) {
			const slot = this.line.ownerDocument.createElement('span')
			slot.className = 'hl-depart'
			slot.inert = true
			Object.assign(slot.style, { left: `${left}px`, top: `${top}px`, width: `${width}px` })
			slot.append(copy)
			parent.append(slot)
			const animation = copy.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-100%)' }], { ...rollTiming, fill: 'forwards' })
			animation.onfinish = animation.oncancel = () => slot.remove()
		}
	}
	render() {
		const { pending, since, selected, choose } = this.props
		return jsxs('div', { className: 'hl-live', children: [
			jsx('div', { inert: true, 'aria-hidden': true, ref: el => { this.exits = el } }),
			jsxs('div', { className: 'hl-live-line', ref: el => { this.line = el }, children: pending.length ? [
				jsx(LiveTimer, { since }, since),
				jsx('div', { className: 'hl-live-items', children: pending.map((call, index) => {
					const label = liveLabel(call)
					const family = toolFamily(call.name)
					const title = `#${call.index} ${family ? familyNames[family] + ' · ' : ''}${actionName(call.name)} · ${label}`
					const props = { className: 'hl-live-call', 'data-hl-live': call.id, title, style: { animationDelay: `${Math.min(index + 1, 5) * 34}ms` }, children: [
						family && familyMark(family), ledgerIcon(call.name), jsx('code', { children: label })
					] }
					if (call.name === 'browser_vault') return jsxs('span', props, call.id)
					return jsxs('button', { ...props, type: 'button', 'aria-label': title, 'aria-expanded': call.id === selected, onClick: () => choose(call.id) }, call.id)
				}) }, 'calls')
			] : [] })
		] })
	}
}

function destination(call, { files, attempts, groups, resolved }, preferredPath) {
	const preferred = files.get(preferredPath) || files.get(resolved.get(preferredPath))
	if (preferred?.calls.includes(call)) return `file:${preferred.key}`
	for (const [path, file] of files) if (file.calls.includes(call)) return `file:${path}`
	for (const [state, list] of attempts) if (list.includes(call)) return `attempt:${state}`
	for (const [key, group] of groups) if (group.calls.includes(call)) return key
}

function ActivityLedger({ item }) {
	// The outlet publishes only changes to the set of portals. Deliver streamed results directly to the mounted ledger, including updates before its first commit.
	const [entry, setEntry] = useState(item.entry)
	useLayoutEffect(() => {
		item.update = setEntry
		setEntry(item.entry)
		return () => { item.update = null }
	}, [item])
	const { blocks, completed, pending, since, reserved, tall } = entry
	const { selected, opened, choose, toggle, panel, follow } = useLedgerSelection()
	const [liveId, setLiveId] = useState(item.restore?.id ?? null)
	const active = liveId && pending.find(call => call.id === liveId)
	const [original, showOriginal] = useState(false)
	const firstMount = useRef(entry.live)
	const totals = ledgerSummary(completed)
	const { groups, files, attempts, resolved } = totals
	const names = new Set(), duplicates = new Set()
	for (const { path } of files.values()) {
		if (names.has(leaf(path))) duplicates.add(leaf(path))
		names.add(leaf(path))
	}
	// Never hide Desktop until the replacement mounted. A disabled plugin, renderer failure or detached portal restores the original disclosure controls.
	useLayoutEffect(() => {
		firstMount.current = false
		if (original) return
		for (const block of blocks) block.setAttribute('data-hermes-ledger-covered', '')
		return () => { for (const block of blocks) block.removeAttribute('data-hermes-ledger-covered') }
	}, [blocks, original])
	// Keep an open failure selected when the retry supplies the absolute path.
	const selectedPath = selected?.startsWith('file:') ? selected.slice(5) : null
	const file = files.get(selectedPath) || files.get(resolved.get(selectedPath))
	const attempt = selected?.startsWith('attempt:') ? attempts.get(selected.slice(8)) : null
	const family = groups.get(selected)?.family
	const group = file?.calls || attempt || groups.get(selected)?.calls
	// An open live call takes precedence over an independently open history group, even across a bubble merge or split.
	const inspected = active || group?.find(call => call.id === opened)
	const anchor = liveId ?? inspected?.id ?? group?.[0]?.id
	useLayoutEffect(() => {
		item.anchor = anchor
		item.inspected = inspected && { id: inspected.id, name: inspected.name, path: active ? undefined : file?.key }
		if (inspected && entry.streaming) item.pair = item.target.closest('[data-slot="aui_turn-pair"]')
		return () => { item.anchor = item.inspected = null }
	}, [item, anchor, inspected, entry.streaming, active, file?.key])
	useLayoutEffect(() => {
		if (!liveId || active) return
		setLiveId(null)
		const call = completed.find(c => c.id === liveId)
		const key = call && destination(call, totals, item.restore?.id === liveId ? item.restore.path : undefined)
		item.restore = null
		if (key) follow(key, liveId)
	}, [liveId, active, completed])
	if (original) return jsx('button', { type: 'button', onClick: () => showOriginal(false), children: 'Back to activity ledger' })
	return jsxs('div', { className: 'hl-ledger', 'data-tall': tall || undefined, children: [
		jsxs(LedgerHeader, { calls: completed, live: firstMount.current, children: [
			groups.size > 0 && jsx('div', { className: 'hl-tools', children: ledgerCounters(groups, selected, toggle) }),
			(files.size > 0 || attempts.size > 0) && jsxs('div', { className: 'hl-files', children: [[...files].map(([key, value]) => {
				const { path, user } = value
				const short = leaf(path)
				const applied = value.edits.size, failed = value.calls.length - applied
				return jsxs('button', { type: 'button', 'data-hl-file': path, title: summary(user && 'Your computer', path), 'aria-expanded': value === file, onClick: event => toggle(value === file ? selected : `file:${key}`, event.currentTarget), children: [
					jsx('span', { children: summary(user && 'Your computer', duplicates.has(short) ? path : short) }),
					applied > 1 && jsxs('span', { className: 'hl-times', children: ['×', number(applied)] }),
					failureCount(failed, `${failed} failed edit${failed === 1 ? '' : 's'}`),
					applied > 0 && delta(value)
				] }, key)
			}), Array.from(attempts, ([state, list]) => {
				const key = `attempt:${state}`
				return jsxs('button', { type: 'button', 'data-hl-attempt': state, 'aria-expanded': selected === key, onClick: event => toggle(key, event.currentTarget), children: [
					number(list.length), ` ${state} edit${list.length === 1 ? '' : 's'}`
				] }, key)
			})] })
		] }),
		jsx(LedgerFold, { children: group && jsxs('div', { className: 'hl-panel', ref: panel, children: [
			!file && !attempt && !family && !operationPath(selected) && jsx('div', { children: selected }),
			jsx(LedgerCalls, { item, calls: group, file, family, name: selected, showOriginal, selected: opened, choose }, selected)
		] }) }),
		reserved && jsx(LiveStrip, { item, pending, since, selected: liveId, choose: id => setLiveId(old => old === id ? null : id) }),
		pending.length > 0 && jsx(LedgerFold, { children: active && jsx(CallDetails, { call: active, showOriginal }, active.id) })
	] })
}

// Desktop's plugin SDK exposes the renderer but not transcript parts. Find the ToolEntry immediately owning this native row, never a global "active session" (tiles have independent owners). React alternates the committed branch. If the DOM props cannot identify it, leave the original rows alone.
function mountedEntry(row) {
	const key = Object.keys(row).find(key => key.startsWith('__reactFiber$'))
	if (!key) return null
	const props = row[key.replace('__reactFiber$', '__reactProps$')]
	const node = row[key]
	const current = props && (node?.memoizedProps === props ? node : node?.alternate?.memoizedProps === props ? node.alternate : null)
	const part = current?.return?.memoizedProps?.part
	return part?.type === 'tool-call' && part.toolCallId && typeof part.toolName === 'string' ? current.return : null
}

const mountedCall = row => mountedEntry(row)?.memoizedProps.part

// A deferred local tool streams as p but ConnectorExecution → ToolFallback → ToolEntry draws its saved call as p:0. Only use p for Ledger identity when the owner confirms the singleton. Native output reads still use the row's exact ID.
function ledgerId(entry, call) {
	if (call.part.innerToolName == null || !call.id.endsWith(':0')) return call.id
	const bridge = entry.return?.return?.memoizedProps
	const labels = bridge?.args?.hermes_tool_labels
	if (bridge?.toolName !== 'tool_call' || !bridge.toolCallId || call.id !== `${bridge.toolCallId}:0` || labels?.length !== 1 || labels[0]?.kind !== 'tool') return call.id
	return innerCall(bridge)?.name === call.name && !call.name.startsWith('connectors__') ? bridge.toolCallId : call.id
}

class LedgerBoundary extends Component {
	state = { failed: false }
	static getDerivedStateFromError() { return { failed: true } }
	render() { return this.state.failed ? null : this.props.children }
}

// Desktop recreates part wrappers on stream updates. Compare only the immutable inputs read by the ledger, not the clock or wrapper identity.
function sameLedgerPart(a, b) {
	if (!a || !b) return false
	return a === b || a.toolCallId === b.toolCallId && a.toolName === b.toolName && a.innerToolName === b.innerToolName &&
		a.args === b.args && a.result === b.result && a.toolResultMetadata === b.toolResultMetadata && a.resultTruncated === b.resultTruncated && a.resultRowId === b.resultRowId &&
		a.completedAt === b.completedAt && a.isError === b.isError && a.interrupted === b.interrupted
}

const responseGroup = '[data-slot="aui_response-group"]'
const assistantRoot = '[data-slot="aui_assistant-message-root"]'
const ledgerChrome = `${stamp}, [data-slot="aui_msg-footer"], [data-slot="aui_message-streaming-marker"], [data-slot="aui_turn-activity"], [data-hermes-ledger]`

// Covered native rows have no layout box. They still separate runs if we could not read them. Don't infer adjacency from geometry in a hidden tab.
function ledgerSpacer(node) {
	return node.matches(ledgerChrome) || node.hidden
}

function atLedgerEdge(block, direction) {
	for (let node = block[direction]; node; node = node[direction]) if (!ledgerSpacer(node)) return false
	return true
}

// Stored and streamed JSON can have different property orders. Compare only on an ID collision, never hash the entire transcript.
const eventFields = new Set(['context', 'preview', 'hermes_tool_labels'])
function sameArguments(a, b, top = true) {
	if (a === b) return true
	if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
	// Desktop adds captions to live arguments, but history can omit them. Never ignore a difference in an argument present on both calls.
	for (const key of Object.keys(a)) {
		if (Object.hasOwn(b, key)) {
			if (!sameArguments(a[key], b[key], false)) return false
		} else if (!top || !eventFields.has(key)) return false
	}
	return Object.keys(b).every(key => Object.hasOwn(a, key) || top && eventFields.has(key))
}

function resultQuality(call) {
	if (call.edits.length) {
		const complete = call.edits.every(edit => !edit.unknown)
		return (complete ? 6 : 4) + (call.part.resultTruncated ? 0 : 1)
	}
	if (call.part.result != null) return call.part.resultTruncated ? 2 : 3
	return call.failed || call.part.completedAt ? 1 : 0
}

function installLedgers(ctx, doc, getPreferences) {
	if (!ctx || !sdk.TITLEBAR_AREAS?.center || !sdk.MessageTextContent) return null
	const entries = new Set()
	const cache = new WeakMap()
	const byContent = new WeakMap()
	const byOwner = new WeakMap(), pending = new Set()
	// Desktop can replace one assistant bubble or the entire response group. Its enclosing turn pair survives.
	const handoffs = new WeakMap()
	let publish, serial = 0, changed = false
	// The permanent slot supplies the host's React context, not a title-bar control. The SDK permits React but not react-dom. Keep the React 19 portal record isolated here, with every target owned by this plugin.
	function Outlet() {
		const [portals, setPortals] = useState([])
		useLayoutEffect(() => {
			publish = () => setPortals(Array.from(entries.values(), item => item.portal))
			publish()
			return () => { publish = null }
		}, [])
		return portals
	}
	ctx.register({ id: 'tool-ledgers', area: sdk.TITLEBAR_AREAS.center, render: Outlet })

	function segment(content, rows, streaming) {
		const calls = [], blocks = new Set(), ids = new Set()
		let last
		for (const row of rows) {
			const entry = mountedEntry(row)
			if (!entry) return null
			const part = entry.memoizedProps.part
			const block = row.closest('[data-tool-group]') || row
			if (block.parentElement !== content) return null
			// These notices are siblings of native rows, not calls we can reproduce in the ledger.
			if (block !== row && block !== last && block.querySelector('[data-slot="aui_agent-delivery-notice"]')) return null
			blocks.add(block)
			last = block
			let call = cache.get(row)
			if (!sameLedgerPart(call?.part, part)) {
				call = ledgerCall(part)
				call.id = ledgerId(entry, call)
				if (part.resultTruncated) call.row = row
				cache.set(row, call)
			}
			if (ids.has(call.id) || needsNativeImage(row, call.image)) return null
			ids.add(call.id)
			calls.push(call)
		}
		const start = blocks.values().next().value
		return { content, start, calls, blocks, streaming, head: atLedgerEdge(start, 'previousElementSibling'), tail: atLedgerEdge(last, 'nextElementSibling') }
	}

	// Cache each bubble separately. A streaming update should not rediscover native rows in older messages.
	function update(content, runs, streaming) {
		const root = content.parentElement
		const owner = root?.matches(assistantRoot) && root.parentElement?.matches(responseGroup) ? root.parentElement : content
		const old = byContent.get(content)
		if (old && old.owner !== owner) pending.add(old.owner)
		if (!runs.length && !old) return
		const parts = runs.map(rows => segment(content, rows, streaming))
		// Desktop can remount a standalone row as a list. Retain its portal (including the selected call) by first ID within this message only.
		if (old?.owner === owner) {
			const previous = new Map()
			for (const part of old.parts) if (part) previous.set(part.calls[0].id, part.item)
			for (const part of parts) if (part) part.item = previous.get(part.calls[0].id)
		}
		if (parts.length) byContent.set(content, { owner, parts })
		else byContent.delete(content)
		pending.add(owner)
	}

	// A saved excerpt can end before the error. Remember only the outcome on its native row, never the full payload or a session-global call ID.
	function recordOutcome(preview, { failed, unknown, skipped }) {
		const cached = cache.get(preview.row)
		if (cached?.part !== preview.part || (cached.failed === failed && cached.unknown === unknown && cached.skipped === skipped)) return
		// A file's disclosure is keyed by its edit status/path. Reclassifying it here would unmount the very result being read.
		if (cached.edits.length || cached.name === 'patch' || cached.name === 'write_file') return
		const index = this.entry.calls.findIndex(call => call.row === preview.row && call.part === preview.part)
		if (index < 0) return
		Object.assign(cached, { failed, unknown, skipped })
		const calls = this.entry.calls.slice()
		calls[index] = { ...calls[index], failed, unknown, skipped }
		const completed = this.entry.completed === this.entry.calls ? calls : this.entry.completed.map(c => c === this.entry.calls[index] ? calls[index] : c)
		this.entry = { ...this.entry, calls, completed }
		this.update?.(this.entry)
	}

	function render(parts, used, merged, tail) {
		const { tallerToolDetails: tall } = getPreferences()
		const { content, start } = parts[0]
		let item
		for (const part of parts) {
			const candidate = part.item
			if (!candidate || used.has(candidate) || !entries.has(candidate)) continue
			if (!candidate.anchor) { item ??= candidate; continue }
			// On a split, leave the selected portal for the side that still contains its call.
			if (merged ? merged.has(candidate.anchor) : part.calls.some(call => call.id === candidate.anchor)) {
				item = candidate
				break
			}
		}
		if (!item) {
			const target = doc.createElement('div')
			target.dataset.hermesLedger = ''
			item = { target, recordOutcome }
			item.portal = {
				$$typeof: Symbol.for('react.portal'), key: String(++serial), containerInfo: target, implementation: null,
				children: jsx(LedgerBoundary, { children: jsx(ActivityLedger, { item }) })
			}
			entries.add(item)
			changed = true
		} else if (item.inspected) {
			// Relocating a surviving portal keeps its React state. Don't replay that selection after the user closes it.
			const choices = handoffs.get(item.pair)
			if (choices?.get(item.inspected.id) === item.inspected) choices.delete(item.inspected.id)
		}
		used.add(item)
		if (item.target.nextSibling !== start) content.insertBefore(item.target, start)
		const prev = item.entry
		const streaming = parts.some(p => p.streaming)
		const atEnd = streaming && tail
		if (prev?.tall === tall && prev.atEnd === atEnd && parts.length === item.parts?.length && parts.every((p, i) => p === item.parts[i])) return
		item.parts = parts
		const blocks = new Set()
		for (const part of parts) {
			part.item = item
			for (const block of part.blocks) blocks.add(block)
		}
		const calls = Array.from(merged?.values() ?? parts[0].calls, (call, i) =>
			prev?.calls[i]?.part === call.part && prev.calls[i].row === call.row ? prev.calls[i] : { ...call, index: i + 1 })
		const sameBlocks = prev && blocks.size === prev.blocks.size && [...blocks].every(b => prev.blocks.has(b))
		if (sameBlocks && prev.tall === tall && prev.streaming === streaming && prev.atEnd === atEnd && calls.length === prev.calls.length && calls.every((c, i) => c === prev.calls[i])) return
		if (!prev) {
			const pair = content.closest('[data-slot="aui_turn-pair"]')
			const choices = handoffs.get(pair)
			const match = choices && calls.find(c => choices.get(c.id)?.name === c.name)
			if (match) {
				item.restore = choices.get(match.id)
				choices.delete(match.id)
			}
		}
		// Split after replay resolution. A saved call without output isn't evidence of activity; a live completion can also have no result body.
		const waiting = c => c.part.result === undefined && c.part.completedAt == null && !c.failed && !c.edits.length && !c.part.resultTruncated
		const pending = []
		if (streaming) {
			const liveParts = parts.length > 1 && new Set(parts.filter(p => p.streaming).flatMap(p => p.calls.map(c => c.id)))
			for (const call of calls) if (waiting(call) && (!liveParts || liveParts.has(call.id))) pending.push(call)
		}
		const ids = pending.length && new Set(pending.map(c => c.id))
		const completed = ids ? calls.filter(c => !ids.has(c.id)) : calls
		const reserved = pending.length > 0 || (atEnd && !!prev?.reserved)
		let since
		if (pending.length) {
			const timestamp = pending[0].part.timestamp
			const continuing = prev?.pending.some(old => ids.has(old.id))
			since = continuing ? prev.since : Date.now()
			if (!continuing && Number.isFinite(timestamp) && timestamp > 0) since = Math.min(since, timestamp * 1000)
		}
		item.entry = { calls, blocks: sameBlocks ? prev.blocks : blocks, tall, live: !prev && streaming, streaming, atEnd, completed, pending, reserved, since }
		item.update?.(item.entry)
	}

	function remove(item) {
		item.target.remove()
		entries.delete(item)
		changed = true
	}

	function reconcile(owner) {
		const used = new Set()
		let chain = [], seen
		function finish(tail = false) {
			if (chain.length) render(chain, used, seen, tail)
			chain = []
			seen = null
		}
		function append(content) {
			const parts = byContent.get(content)?.parts
			if (!parts) return finish()
			for (const part of parts) {
				if (!part || !part.head) finish()
				if (!part) continue
				if (chain.length) {
					seen ??= new Map(chain[0].calls.map(call => [call.id, call]))
					// An ID reused for a different operation is not evidence of a duplicate. Keep both disclosures independently usable.
					if (part.calls.some(call => {
						const old = seen.get(call.id)
						return old && (old.name !== call.name || !sameArguments(old.args, call.args))
					})) finish()
					if (seen) for (const call of part.calls) {
						const old = seen.get(call.id)
						if (!old || resultQuality(call) >= resultQuality(old)) seen.set(call.id, call)
					}
				}
				chain.push(part)
				if (!part.tail) finish()
			}
		}
		if (owner.matches(scope)) append(owner)
		else for (const root of owner.children) {
			if (ledgerSpacer(root)) continue
			if (!root.matches(assistantRoot)) { finish(); continue }
			for (const child of root.children) {
				if (child.matches(scope)) append(child)
				else if (!ledgerSpacer(child)) finish()
			}
		}
		finish(true)
		for (const item of byOwner.get(owner) || []) if (!used.has(item)) remove(item)
		byOwner.set(owner, used)
	}
	return {
		update,
		structure(owner) { if (byOwner.has(owner)) pending.add(owner) },
		get pending() { return pending.size },
		unchanged: row => sameLedgerPart(cache.get(row)?.part, mountedCall(row)),
		get size() { return entries.size },
		flush(cleanup) {
			// Carry only an explicit selection across the rebuild, never the old result or a global call ID.
			if (cleanup) for (const { pair, inspected, target } of entries) {
				if (!inspected || !pair?.isConnected || target.isConnected || !target.closest(assistantRoot)) continue
				if (!handoffs.has(pair)) handoffs.set(pair, new Map())
				handoffs.get(pair).set(inspected.id, inspected)
			}
			for (const owner of pending) if (owner.isConnected) reconcile(owner)
			pending.clear()
			if (cleanup) for (const item of entries) if (!item.target.isConnected) remove(item)
			if (changed) publish?.()
			changed = false
		},
		dispose() {
			for (const { target, entry } of entries.values()) {
				for (const block of entry.blocks) block.removeAttribute('data-hermes-ledger-covered')
				target.remove()
			}
			entries.clear()
			publish?.()
		}
	}
}

// Desktop keeps the hover toolbar on the last narration while the next bubble streams tools. Let that toolbar follow the live ledger in the same flex column without moving React's nodes.
const liveLedgerTail = '[data-slot="aui_assistant-message-root"]:last-child'
const beforeLiveLedger = `[data-slot="aui_response-group"] > [data-slot="aui_assistant-message-root"]` +
	`:has(> [data-slot="aui_msg-footer"]):not(:has(> [data-slot="aui_work-folded-message"]))` +
	`:has(+ ${liveLedgerTail} > ${streamingMarker}):has(+ ${liveLedgerTail} > ${scope} > [data-hermes-ledger]:first-child > .hl-ledger)`
const ledgerStyles = `
${beforeLiveLedger} { display: contents }
${beforeLiveLedger} > :is(${stamp}, [data-slot="aui_msg-footer"]) { order: 1 }
${scope} > [data-hermes-ledger-covered], [data-hermes-ledger]:empty { display: none !important }
[data-hermes-ledger] {
	--hl-line: max(1rem, calc(var(--hermes-ui-tweaks-line-height, 18px) * 8 / 9));
	--hl-ink: var(--ui-text-tertiary, currentColor);
	--hl-active: var(--ui-accent, var(--ui-text-primary));
	color: var(--hl-ink);
	font-size: calc(var(--hermes-ui-tweaks-tool-font-size, 12px) * 10 / 11);
	line-height: var(--hl-line);
	font-variant-numeric: tabular-nums;
	min-width: 0;
	max-width: 100%;
	overflow-wrap: anywhere;
}
[data-hermes-ledger] button:not(.aui-md *) {
	font: inherit; color: inherit; cursor: pointer; border: 0; background: none;
	border-radius: 3px; margin: 0; padding: 0 3px; text-align: start;
	min-width: 0; max-width: 100%; line-height: var(--hl-line);
}
[data-hermes-ledger] button:hover:not(.aui-md *) { color: var(--ui-text-primary); background: var(--ui-control-hover-background) }
[data-hermes-ledger] button:is([aria-expanded=true],[aria-pressed=true]):not(.aui-md *) {
	color: var(--hl-active); background: color-mix(in srgb, var(--hl-active) 12%, transparent);
}
[data-hermes-ledger] button:focus-visible { outline: 1px solid var(--hl-active); outline-offset: -1px }
.hl-main, .hl-tools, .hl-files, .hl-strip, .hl-main button, .hl-strip button, .hl-delta, .hl-number, .hl-delta > span {
	display: flex; align-items: center; gap: 0 3px;
}
.hl-main { align-items: flex-start; flex-wrap: wrap; column-gap: 40px; overflow: clip }
.hl-tools, .hl-files { flex: 0 0 max-content; min-width: 0; max-width: 100%; flex-wrap: wrap }
/* Each direct child is one group, including a standalone tool. Only the file list has a divider. */
.hl-tools, .hl-live-call { --hl-icon: max(14px, 1.15em) }
.hl-tools { --hl-within: 4px; column-gap: 20px }
[data-hermes-ledger] .hl-tools > button { padding-inline: 0; flex: none }
.hl-tools svg, .hl-live-call svg { width: var(--hl-icon); height: var(--hl-icon); flex: none }
.hl-tools button.hl-family { align-items: flex-start; gap: var(--hl-within) }
.hl-mark { display: flex; align-items: center; height: var(--hl-line); flex: none }
.hl-logo { height: var(--hl-icon); background-color: currentColor; mask-size: contain; mask-position: center; mask-repeat: no-repeat }
.hl-family .hl-operations { display: flex; flex-wrap: wrap; min-width: 0; column-gap: var(--hl-within) }
.hl-operations > span { display: inline-flex; gap: 3px; align-items: center }
.hl-operation { display: inline-flex; align-items: center; flex: 0 0 9em; gap: 4px; white-space: nowrap; min-width: 0 }
.hl-operation svg { flex: none; width: 13px; height: 13px }
.hl-operation span { text-overflow: ellipsis; overflow: hidden }
.hl-files [data-hl-attempt=failed] { color: var(--ui-red, #e16770) }
.hl-files { position: relative; column-gap: 9px }
/* The separator lives in the gap: clipping the parent also removes it when the whole file group wraps. */
.hl-tools + .hl-files::before { content: ''; position: absolute; inset-inline-start: -20px; inset-block-start: 0.25em; height: 1em; border-inline-start: 1px solid currentColor; opacity: .6 }
.hl-files button[data-hl-file] { column-gap: 4px }
.hl-tools .hl-failed { display: inline-flex; white-space: nowrap }
.hl-failed { color: color-mix(in oklab, var(--ui-orange, #ef993f) 45%, var(--hl-ink)) }
.hl-patch-header { color: var(--ui-accent, var(--ui-text-primary)) }
.hl-delta, .hl-number, .hl-files button > span:not(:first-child) { flex: none; white-space: nowrap }
.hl-delta > span, .hl-files button > span { display: inline-flex; gap: 0 }
.hl-files button > .hl-delta, .hl-delta { column-gap: 2px }
.hl-number { display: inline-flex; gap: 0; vertical-align: top }
.hl-plus { --hl-change: var(--ui-green, #37ad79) }
.hl-minus { --hl-change: var(--ui-red, #e16770) }
.hl-plus, .hl-minus { color: var(--hl-change) }
/* Soften line counts without muting patch text or terminal exit codes. */
.hl-delta > :is(.hl-plus, .hl-minus) { color: color-mix(in oklab, var(--hl-change) 30%, var(--hl-ink)) }
.hl-digit { display: inline-grid; position: relative; overflow: hidden; height: var(--hl-line); font-variant-numeric: tabular-nums }
.hl-digit > span { display: block; grid-area: 1/1; line-height: var(--hl-line) }
.hl-old { position: absolute; inset: 0 }
.hl-ledger { position: relative; --hl-live-line: max(18px, var(--hl-line)) }
.hl-main:empty { min-height: var(--hl-line) }
.hl-panel { overflow: clip }
.hl-live { min-height: var(--hl-live-line) }
.hl-live-line { display: grid; grid-template-columns: max(42px, 6ch) minmax(0, 1fr); column-gap: 8px }
.hl-live-items { display: flex; flex-wrap: wrap; column-gap: 17px; align-items: start; min-width: 0 }
.hl-wait, .hl-live-call { display: inline-flex; align-items: center; gap: 4px; height: var(--hl-live-line); white-space: nowrap; max-width: 100%; min-width: 0 }
.hl-wait { color: var(--hl-active); font-weight: 500 }
.hl-spinner { flex: none; width: 12px; height: 12px; border: 2px solid color-mix(in srgb, currentColor 26%, transparent); border-top-color: currentColor; border-radius: 50%; box-sizing: border-box }
[data-hermes-ledger] .hl-live-call { padding: 0 !important; color: var(--ui-text-primary, var(--hl-ink)) }
.hl-live-call .hl-mark, .hl-live-call svg { color: var(--hl-ink) }
.hl-live-call code { font: inherit; font-family: var(--font-mono, monospace); overflow: hidden; text-overflow: ellipsis }
.hl-depart { position: absolute; overflow: clip; height: var(--hl-live-line); pointer-events: none }
@keyframes hl-spin { to { transform: rotate(360deg) } }
@keyframes hl-reveal { from { clip-path: inset(0 100% 0 0) } to { clip-path: inset(0 0% 0 0) } }
@media (prefers-reduced-motion: no-preference) {
	.hl-spinner { animation: hl-spin 1.15s linear infinite }
	.hl-live-items > .hl-live-call, .hl-live-line > .hl-wait { animation: hl-reveal 240ms cubic-bezier(.33,0,.2,1) backwards }
}
.hl-fold { display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: 1fr }
.hl-fold[inert] { grid-template-rows: 0fr }
.hl-fold > div { min-height: 0; overflow: clip }
.hl-level { margin-inline-start: .45rem; padding-inline-start: .45rem; border-inline-start: 1px solid var(--ui-stroke-tertiary, currentColor) }
.hl-strip { flex-wrap: wrap; column-gap: 6px }
.hl-strip button { min-height: var(--hl-line) }
.hl-line { position: relative; display: flex; width: 100%; align-items: start; gap: .45em; padding-inline: 3px }
.hl-toggle { position: absolute; inset: 0; z-index: 1 }
.hl-line:hover { color: var(--ui-text-primary) }
[data-hermes-ledger] .hl-toggle:hover { background: color-mix(in srgb, currentColor 5%, transparent) !important }
[data-hermes-ledger] .hl-preview [data-slot="code-card"] button { display: none }
[data-hermes-ledger] .aui-md [data-slot="code-card"] { background: transparent; border-radius: 0; font-size: inherit; line-height: inherit }
[data-hermes-ledger] .aui-md [data-slot="code-card"] pre { padding: 0 !important; line-height: var(--hl-line) }
[data-hermes-ledger] .aui-md [data-slot="code-card"] :has(> pre) { max-height: none !important }
.hl-caret { width: .8em; flex: none; text-align: center }
.hl-ordinal { flex: none; font-size: .95em; min-width: 3ch; text-align: end }
.hl-preview { min-width: 0; flex: 1; white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 2 }
.hl-line:has([aria-expanded=false]) .hl-preview { white-space: nowrap; overflow: hidden }
.hl-preview[data-overflow] { mask-image: linear-gradient(to right, black calc(100% - 2.5em), transparent) }
[data-hermes-ledger] .hl-toggle[aria-expanded=true] { background: none !important }
.hl-line:has(.hl-toggle[aria-expanded=true]) .hl-caret { transform: rotate(90deg) }
.hl-line:has(.hl-toggle[aria-expanded=true]) .hl-preview { color: var(--ui-text-primary) }
.hl-details { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 4px; padding: 1px 0 3px; font-size: var(--hermes-ui-tweaks-tool-font-size); line-height: var(--hermes-ui-tweaks-line-height) }
.hl-line + .hl-fold .hl-details { margin-inline-start: 5ch }
.hl-actions { display: flex; flex-direction: row; align-items: start; font-size: .9em }
.hl-body { --hl-height: min(15rem, 70vh); min-width: 0; max-height: var(--hl-height); overflow: auto; scrollbar-width: thin }
.hl-ledger:not([data-tall]) .hl-body { --hl-height: 5rem }
/* Desktop keeps its initial 4:3 placeholder until remount. Let the loading label and then the thumbnail size the Ledger row instead. */
.hl-output [data-slot="aui_markdown-image"] { display: contents }
.hl-output [data-slot="aui_markdown-image"] > span { position: relative; height: auto; max-width: min(100%, var(--image-preview-max-width)) }
.hl-output [data-slot="aui_zoomable-image"] img { max-height: calc(var(--hl-height) - 1rem) }
.hl-output { padding-inline-start: .5rem; border-inline-start: 1px solid var(--ui-stroke-tertiary, currentColor) }
.hl-path { color: var(--ui-accent, var(--ui-text-primary)); font-weight: 500 }
.hl-body summary { cursor: pointer; color: var(--ui-text-secondary) }
.hl-source { display: grid; grid-template-columns: minmax(4ch, max-content) minmax(0, 1fr); column-gap: .7em }
.hl-source > div { overflow-x: auto; scrollbar-width: thin }
.hl-lines { text-align: right; color: var(--hl-ink); border-inline-end: 1px solid var(--ui-stroke-tertiary); padding-inline-end: .6em; user-select: none }
[data-hermes-ledger] .hl-source pre { white-space: pre !important; line-height: var(--hl-line) }
.hl-expression { color: var(--ui-green, #37ad79) }
.hl-value { color: var(--ui-orange, #ef993f) }
.hl-comment { opacity: .7; font-style: italic }
.hl-body pre, .hl-preview pre { white-space: pre-wrap !important; min-width: 0 !important; overflow-wrap: anywhere; font: inherit; font-family: var(--font-mono, monospace); margin: 0; tab-size: 2 }
[data-hermes-ledger] .aui-md { font-size: inherit; line-height: inherit; margin: 0; padding: 0 }
[data-hermes-ledger] .aui-md :is(p,ul,ol,li,blockquote) { font-size: inherit; line-height: inherit; margin-block: 0 .25em }
[data-hermes-ledger] .aui-md :is(h1,h2,h3,h4) { font-size: 1.05em; margin-block: .35em }
`

// The native glyph can be absent (e.g. Hindsight). Keep React's title and status nodes intact; remove only our sibling when leaving Tree.
const treeIcon = '[data-hermes-tree-icon]'
function paintTreeIcon(row) {
	const part = mountedCall(row)
	const name = part && toolName(part, innerCall(part))
	const title = row.firstElementChild?.querySelector('[data-slot="tool-title"]')
	const old = title?.parentElement.querySelector(`:scope > ${treeIcon}`)
	if (!name || typeof name !== 'string' || !title) { old?.remove(); return }
	if (old?.dataset.hermesTreeIcon === name) {
		if (old.nextElementSibling !== title) title.before(old)
		return
	}
	const doc = row.ownerDocument
	const icon = doc.createElement('span')
	icon.dataset.hermesTreeIcon = name
	icon.setAttribute('aria-hidden', 'true')
	icon.title = name
	function appendPath(artwork) {
		const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg')
		svg.setAttribute('viewBox', '0 0 24 24')
		for (const { d, transform, style } of Array.isArray(artwork) ? artwork : [{ d: artwork }]) {
			const path = doc.createElementNS(svg.namespaceURI, 'path')
			path.setAttribute('d', d)
			if (transform) path.setAttribute('transform', transform)
			if (style) Object.assign(path.style, style)
			svg.append(path)
		}
		icon.append(svg)
	}
	const family = toolFamily(name)
	if (family) {
		const logo = ledgerBrands[family]
		if (logo) {
			const mark = doc.createElement('span')
			mark.style.aspectRatio = logo.ratio
			mark.style.maskImage = `url("${logo.mask}")`
			icon.append(mark)
		} else appendPath(ledgerSymbols[family])
	}
	appendPath(toolPath(name))
	old?.remove()
	title.before(icon)
}

export function installToolTrees(doc = document, getPreferences = () => defaultPreferences, storage = null, ctx = null) {
	const ledgers = installLedgers(ctx, doc, getPreferences)
	const ledgerEnabled = () => ledgers && getPreferences().toolLayout === 'ledger'
	const treeEnabled = () => getPreferences().toolLayout === 'tree'
	const live = liveToolBatches()
	const win = doc.defaultView
	const style = doc.createElement('style')
	style.dataset.hermesTreeToggle = ID
	doc.head.append(style)
	const saved = (() => { try { return storage?.get('treeChoices', {}) } catch { return {} } })()
	// Fold choices keyed by a tree's first start time survive remounts and reloads; trees without a time remember theirs while their first row stays mounted.
	const choices = new Map(saved && typeof saved === 'object' && !Array.isArray(saved) ? Object.entries(saved).filter(([, open]) => typeof open === 'boolean') : [])
	const rowChoices = new WeakMap()
	const members = new WeakMap()
	const starts = new WeakMap()
	const dirty = new Set()
	const deferred = new WeakSet()
	let cleanup = false
	let focusChanged = false
	let frameId = null
	let disposed = false

	function remember(key, first, open) {
		if (!key) { rowChoices.set(first, open); return }
		choices.delete(key)
		choices.set(key, open)
		while (choices.size > treeChoiceLimit) choices.delete(choices.keys().next().value)
		try { storage?.set('treeChoices', Object.fromEntries(choices)) } catch {}
	}

	// One capture listener serves every head, before Hermes's own handlers see the click (keyboard activation included).
	function onClick(event) {
		const button = event.target?.closest?.(`${treeHead} > button`)
		const head = button?.parentElement
		const first = head?.parentElement
		const content = first?.closest(scope)
		if (!content || first.dataset.hermesTree !== 'first') return
		event.stopPropagation()
		const open = button.getAttribute('aria-expanded') !== 'true'
		remember(head.dataset.hermesTreeKey || null, first, open)
		// Toggle the already drawn tree synchronously. A pending structural change still gets its normal layout before paint.
		const rows = members.get(head)
		if (!rows) { layout(content); return }
		button.setAttribute('aria-expanded', String(open))
		for (const row of rows) if (content.contains(row)) row.toggleAttribute('data-hermes-tree-folded', !open)
	}

	function headFor(first, rows, open, key) {
		let head = first.querySelector(`:scope > ${treeHead}`)
		if (!head) {
			head = doc.createElement('span')
			head.dataset.hermesTreeHead = ''
			const button = doc.createElement('button')
			button.type = 'button'
			button.append(doc.createElement('span'))
			head.append(button)
		}
		// Last, so the native header stays the row's first child for Hermes's own rules.
		if (first.lastElementChild !== head) first.append(head)
		const button = head.firstElementChild
		members.set(head, rows)
		const label = `${rows.length} tool calls`
		if (button.firstElementChild.textContent !== label) button.firstElementChild.textContent = label
		if (button.getAttribute('aria-expanded') !== String(open)) button.setAttribute('aria-expanded', String(open))
		if (head.dataset.hermesTreeKey !== (key || '')) head.dataset.hermesTreeKey = key || ''
	}

	function mark(row, position, folded) {
		if (row.dataset.hermesTree !== position) row.dataset.hermesTree = position
		if (folded !== ('hermesTreeFolded' in row.dataset)) {
			if (folded) row.dataset.hermesTreeFolded = ''
			else delete row.dataset.hermesTreeFolded
		}
	}

	function unmark(row) {
		delete row.dataset.hermesTree
		delete row.dataset.hermesTreeFolded
	}

	function layout(content) {
		const marked = new Set()
		if (!ledgerEnabled()) ledgers?.update(content, [])
		if (ledgerEnabled() || treeEnabled()) {
			// A background continuation shares the response group with earlier, already stored messages. Only this bubble's marker controls the fallback.
			const message = content.closest('[data-slot="aui_assistant-message-root"]') || turnOf(content) || content
			const settled = !message.querySelector(streamingMarker)
			const rows = chatRows(content)
			// Between two bubbles there may be no streaming marker at all. A matching admission still owns these live rows until message.complete.
			for (const row of rows) {
				starts.set(row, startTime(row))
				if (treeEnabled()) paintTreeIcon(row)
			}
			const steps = treeEnabled() && live.forContent(content, rows, starts)
			if (rows.length) drawnTimestamps.set(rows.some(row => starts.get(row) !== null))
			const runs = runsOf(content, rows, ledgerEnabled())
			if (ledgerEnabled()) ledgers.update(content, runs, !settled)
			else for (const run of runs) {
				const byStep = steps && run.every(row => steps.has(row))
				const batches = byStep ? run.map(row => steps.get(row)) : settled ? run.map(row => starts.get(row)) : null
				const grouped = batches?.every(Boolean)
				const trees = []
				run.forEach((row, index) => {
					if (index && (!grouped || batches[index] === batches[index - 1])) trees.at(-1).push(row)
					else trees.push([row])
				})
				for (const rows of trees) {
					if (rows.length < 2) continue
					const first = rows[0]
					const start = starts.get(first)
					// Live starts can coincide across trees and change on hydration. Keep those folds on their own mounted rows, not in history's timestamp store.
					const legacy = start && !byStep ? `${grouped ? 'batch' : 'run'}:${start}` : null
					// A card can split one stored reply into several trees with the same timestamp. Keep reading older timestamp-only choices.
					const id = legacy && settled && mountedCall(first)?.toolCallId
					const key = id ? `${legacy}:${id}` : legacy
					const open = (key ? choices.get(key) ?? choices.get(legacy) : rowChoices.get(first)) ?? getPreferences().expandToolCalls
					rows.forEach((row, index) => {
						marked.add(row)
						mark(row, index === 0 ? 'first' : index === rows.length - 1 ? 'last' : 'middle', !open)
					})
					headFor(first, rows, open, key)
				}
			}
		}
		if (!treeEnabled()) for (const icon of content.querySelectorAll(treeIcon)) icon.remove()
		for (const row of content.querySelectorAll('[data-hermes-tree]')) if (!marked.has(row)) unmark(row)
		for (const head of content.querySelectorAll(treeHead)) if (head.parentElement?.dataset.hermesTree !== 'first') head.remove()
	}

	function flush() {
		frameId = null
		if (disposed) return
		if (focusChanged) {
			focusChanged = false
			live.rememberPrimary()
			for (const marker of doc.querySelectorAll(streamingMarker)) queueTurn(marker)
		}
		for (const content of dirty) {
			if (!content.isConnected) continue
			if ((treeEnabled() || ledgerEnabled()) && content.closest('[inert], [aria-hidden="true"]')) deferred.add(content)
			else { deferred.delete(content); layout(content) }
		}
		dirty.clear()
		ledgers?.flush(cleanup)
		cleanup = false
		// Only this flush's own head insertions are pending here; native commits run in other tasks.
		observer.takeRecords()
	}

	function schedule() {
		if (frameId === null && (dirty.size || focusChanged || cleanup || ledgers?.pending)) frameId = win.requestAnimationFrame(flush)
	}

	function queueTurn(marker) {
		const turn = turnOf(marker)
		if (turn) for (const content of turn.querySelectorAll(scope)) dirty.add(content)
	}

	function navigate(resetPrimary = false) {
		if (resetPrimary === true) live.forgetPrimary()
		if (!host.onEvent || !treeEnabled()) return
		// Several ownership atoms change together on a single click. Resolve them once, after focus has settled.
		focusChanged = true
		schedule()
	}

	const observer = new win.MutationObserver(records => {
		if (!treeEnabled() && !ledgerEnabled()) return
		let revealed
		for (const record of records) {
			const target = record.target.nodeType === 1 ? record.target : record.target.parentElement
			if (!target || target.closest('[data-hermes-ledger]')) continue
			if (record.attributeName === 'inert' || record.attributeName === 'aria-hidden') {
				if (!target.closest('[inert], [aria-hidden="true"]') && !target.parentElement?.closest(scope)) (revealed ??= new Set()).add(target)
				continue
			}
			if (ledgerEnabled() && record.type === 'childList') {
				if (target.matches(responseGroup)) ledgers.structure(target)
				else if (target.matches(assistantRoot)) ledgers.structure(target.parentElement)
			}
			if (ledgers?.size && !cleanup && record.removedNodes.length && !target.closest(scope)) {
				for (const node of record.removedNodes) {
					if (node.nodeType === 1 && !node.isConnected && (node.matches(scope) || node.querySelector(scope))) { cleanup = true; break }
				}
			}
			// Settling switches from streamed steps to the stored reply times.
			if (record.attributeName === 'data-message-streaming') {
				queueTurn(target)
				continue
			}
			// Streaming prose and thoughts change no run; a block they add or remove is a mutation of the content itself.
			if (target.closest('.aui-md, [data-slot^="aui_thinking"], [data-slot="composer-rich-input"]')) continue
			const content = target.closest(scope)
			if (content) {
				if (dirty.has(content)) continue
				// Results, elapsed time and the end timestamp change within a row, not its membership. Re-read only that row's start, and repair a head removed by a native remount.
				const row = target.closest('[data-tool-row]')
				if (row && ledgerEnabled() && ledgers.unchanged(row) && starts.get(row) === startTime(row)) continue
				if (row && !ledgerEnabled() && starts.get(row) === startTime(row)) {
					if (record.type === 'childList' && (target === row || row.firstElementChild?.contains(target))) paintTreeIcon(row)
					if (target !== row || row.dataset.hermesTree !== 'first' || row.querySelector(`:scope > ${treeHead}`)) continue
				}
				dirty.add(content)
				continue
			}
			for (const node of record.addedNodes) {
				if (node.nodeType !== 1) continue
				if (node.matches(scope)) dirty.add(node)
				for (const inner of node.querySelectorAll(scope)) dirty.add(inner)
			}
		}
		// Settings and inactive panes cover mounted messages. A layout refresh under that cover sees no eligible rows.
		if (revealed) for (const root of outermost(revealed)) {
			if (deferred.has(root)) dirty.add(root)
			for (const content of root.querySelectorAll(scope)) if (deferred.has(content)) dirty.add(content)
		}
		schedule()
	})
	observer.observe(doc, { childList: true, subtree: true, attributes: true, attributeFilter: ['datetime', 'data-message-streaming', 'inert', 'aria-hidden'] })
	doc.addEventListener('click', onClick, true)

	function refresh() {
		cleanup = !!ledgers?.size
		if (treeEnabled()) live.rememberPrimary()
		style.textContent = (treeEnabled() ? treeToggleStyles + toolTreeStyles : '') + (ledgerEnabled() ? ledgerStyles : '')
		for (const content of doc.querySelectorAll(scope)) dirty.add(content)
		if (frameId !== null) win.cancelAnimationFrame(frameId)
		flush()
	}
	refresh()

	return {
		refresh,
		navigate,
		dispose() {
			disposed = true
			live.dispose()
			observer.disconnect()
			ledgers?.dispose()
			doc.removeEventListener('click', onClick, true)
			if (frameId !== null) win.cancelAnimationFrame(frameId)
			for (const icon of doc.querySelectorAll(treeIcon)) icon.remove()
			for (const head of doc.querySelectorAll(treeHead)) head.remove()
			for (const row of doc.querySelectorAll('[data-hermes-tree]')) unmark(row)
			style.remove()
		}
	}
}

// Native expanded calls cap output/payloads at 5rem (about four lines), error bodies at 14rem and diffs at 12rem, so reading a result means scrolling a tiny box. Triple each cap; max-height leaves short results at their natural height. The viewport bound keeps a long result one scroller that fits on screen. The review pane's diffs sit outside tool rows and keep their own sizing.
const toolDetail = `${scope} [data-tool-row]`
export const toolDetailStyles = `
${toolDetail} .max-h-20 {
	max-height: min(15rem, 70vh) !important;
}
${toolDetail} .max-h-56 {
	max-height: min(42rem, 70vh) !important;
}
${toolDetail} [data-slot="file-diff-panel"],
${toolDetail} [data-slot="diff-lines"] {
	max-height: min(36rem, 70vh) !important;
}
`

export function installWidePreviews(doc = document, getPreferences = () => defaultPreferences) {
	const style = doc.createElement('style')
	style.dataset.hermesPlugin = ID
	const refresh = () => { style.textContent = (getPreferences().fullWidth ? previewStyles + wideCardStyles : '') + toolLayoutStyles + timestampStyles + (getPreferences().tallerToolDetails ? toolDetailStyles : '') + resyncStyles }
	refresh()
	doc.head.append(style)
	return { refresh, dispose: () => style.remove() }
}

// Hermes persists these same disclosures when its own buttons are clicked.
// Reading before/after lets a remounted row keep an explicit choice instead of mistaking it for a default.
const disclosureStorageKey = 'hermes.desktop.toolDisclosure.v1'
const ownerSelector = '[data-tool-group], [data-tool-row]'
// The finished turn's work summary sits outside message content. Its persisted `turn-work:` disclosure uses the same store, so the same before/after reads tell a choice from a default.
const workSummary = '[data-slot="aui_turn-work-summary"]'
const defaultOwner = `${ownerSelector}, ${workSummary}`

// Native clicks persist synchronously, so every before/after boundary still reads storage afresh. Only parsing is skipped while the exact raw text is unchanged; the shared snapshot is frozen.
function storageReader(win, key, fallback, normalize) {
	const empty = Object.freeze(JSON.parse(fallback))
	let raw
	let snapshot = empty
	return () => {
		let next
		try { next = win.localStorage.getItem(key) } catch { return empty }
		if (next !== raw) {
			raw = next
			try { snapshot = Object.freeze(normalize(JSON.parse(next || fallback))) } catch { snapshot = empty }
		}
		return snapshot
	}
}

// Draft edits are inside the rich input, never in the disclosure controls beside it.
function editingDraft(target) {
	return (target.nodeType === 1 ? target : target.parentElement)?.closest('[data-slot="composer-rich-input"]')
}

function isEscape(event) {
	return event.key === 'Escape' && !event.isComposing && event.keyCode !== 229
}

// These layers listen on window too, sometimes after the chat. Consume the key once and use their native dismissal actions instead of racing Stop.
function handleProtectedEscape(event) {
	if (event.defaultPrevented || (sdk.OVERLAY_SURFACE_SELECTOR && document.querySelector(sdk.OVERLAY_SURFACE_SELECTOR))) return
	event.preventDefault()
	const layouts = document.querySelector('[data-slot="layout-edit-card"]')
	if (layouts) {
		// ZoneEditor mounts beside Layouts, not inside it. Only Cancel follows Save & apply in its footer. Never click through to Done while editing a grid.
		const grid = layouts.nextElementSibling
		if (grid?.querySelector('input[type="number"][min="1"][max="8"]')) {
			return grid.lastElementChild?.querySelector('input[placeholder] + button[data-variant="outline"] + button[data-variant="ghost"]')?.click()
		}
		return layouts.querySelector(':scope > header button[data-variant="outline"]')?.click()
	}
	const id = document.querySelector('[data-narrow-overlay]')?.dataset.narrowOverlay
	if (id) {
		window.dispatchEvent(new CustomEvent('hermes:pane-toggle-reveal', { detail: { id, mode: 'close' } }))
		return
	}
	// Only the recording strip's cancel control precedes the waveform. Never stop or send a take, or touch a hidden tab.
	const recording = document.querySelector('[data-slot="portal-dictation-strip"][data-status="recording"]:not([data-pane-hidden] *)')
	if (recording && !document.querySelector('[data-slot="tooltip-content"]')) recording.querySelector('button:has(~ [data-slot="portal-dictation-waveform"])')?.click()
}

// Desktop mounts the pending reply immediately before its own form, including when the dock floats outside the chat.
function hasPendingReply(element) {
	return element.closest('[data-slot="composer-root"]')?.previousElementSibling?.matches('[data-slot="composer-reply-bar"]')
}

// The editor ignores defaultPrevented. Only stop propagation to its React handler when Escape would fall through to Stop.
// Suggestions are portalled outside the dock, so check this editor’s own items, not another tile’s drawer or an empty result list.
function protectEditorEscape(event) {
	if (!isEscape(event)) return
	const editor = editingDraft(event.target)
	if (!editor) return
	const banners = committedProps(editor.closest('[data-slot="composer-fade"]'))?.children
	const root = committedProps(editor.closest('[data-slot="composer-root"]'))?.children
	if (!Array.isArray(banners) || !Array.isArray(root)) return
	if (banners.some(child => child?.props?.queueEdit || child?.props?.voiceActivityState?.status === 'recording')) return
	if (root.some(child => child?.props?.kind && child.props.items?.length)) return
	if (banners.some(child => child?.props?.busy) && !hasPendingReply(editor)) {
		event.stopPropagation()
		handleProtectedEscape(event)
	}
}

// The chat listener runs on window. Give local handlers first refusal, then mark the key handled before it reaches window.
function protectChatEscape(event) {
	if (!isEscape(event) || event.defaultPrevented) return
	const active = document.activeElement
	if (active?.isContentEditable || active?.closest('input, textarea, [data-terminal]')) return
	// Hover can retarget Escape without moving focus while transcript text is selected. Protect every visible busy composer, not just the SDK's focused one.
	const composers = document.querySelectorAll('[data-slot="composer-fade"]:not([data-pane-hidden] *)')
	const busy = [...composers].filter(el => committedProps(el)?.children?.some?.(child => child?.props?.busy))
	// Let Desktop route the key and apply its overlay priorities only when no possible busy recipient would halt.
	// A trial notice replaces the editor with its own focused Escape-to-Stop listener. It never has a composer-fade.
	const focusedBusy = host.state.busy?.get()
	if (!busy.length && !focusedBusy) return
	if (busy.length && busy.every(hasPendingReply) && !(focusedBusy && document.querySelector('[data-free-tier-notice]:not([data-pane-hidden] *)'))) return
	handleProtectedEscape(event)
}

function setEscapeProtection(enabled) {
	const listen = enabled ? 'addEventListener' : 'removeEventListener'
	document[listen]('keydown', protectEditorEscape, true)
	document[listen]('keydown', protectChatEscape)
}

// One mutation delivery can report a subtree and nodes inside it: search each covered subtree once.
function outermost(roots) {
	return [...roots].filter(root => {
		for (let node = root.parentNode; node; node = node.parentNode) if (roots.has(node)) return false
		return true
	})
}

// A tool control belongs to a message's content; the "Worked for" line heads a response group instead.
function inChat(owner) {
	return Boolean(owner.closest(scope)) || owner.matches(workSummary)
}

function toggleFor(owner) {
	if (owner.matches(workSummary)) return owner.querySelector('[data-slot="disclosure-row-toggle"][aria-expanded]')
	return owner.querySelector(owner.matches('[data-tool-group]')
		? ':scope > [data-tool-summary] button[aria-expanded]'
		: ':scope > div:first-child button[aria-expanded]')
}

export function installToolDefaults(doc = document, getPreferences = () => defaultPreferences) {
	const win = doc.defaultView
	const initialized = new WeakSet()
	const candidates = new Set()
	const restores = new Map()
	const disclosureStates = storageReader(win, disclosureStorageKey, '{}', states => states && typeof states === 'object' && !Array.isArray(states) ? states : {})
	let applying = false
	let disposed = false
	let frameId = null

	function click(button) {
		applying = true
		try { button.click() } finally { applying = false }
	}

	function restoreChoices() {
		let clicked = false
		for (const [owner, restore] of restores) {
			const button = toggleFor(owner)
			if (!owner.isConnected || !button) {
				restores.delete(owner)
			} else if (button.getAttribute('aria-expanded') !== String(restore.open)) {
				restores.delete(owner)
				click(button)
				clicked = true
			}
		}
		return clicked
	}

	function scheduleRestore() {
		if (frameId !== null) return
		frameId = win.requestAnimationFrame(() => {
			frameId = null
			restoreChoices()
			if (disposed) restores.clear()
		})
	}

	function setDefault(owner, button, open) {
		initialized.add(owner)
		if (button.getAttribute('aria-expanded') === String(open)) return
		const before = disclosureStates()
		click(button)
		const after = disclosureStates()
		// Existing booleans are explicit native choices, including a manual toggle before plugin activation.
		if (Object.keys(after).some(key => after[key] === open && typeof before[key] === 'boolean' && before[key] !== open)) {
			restores.set(owner, { open: !open })
			scheduleRestore()
		}
	}

	function applyDefaults(owner) {
		if (initialized.has(owner) || !owner.isConnected) return
		const { expandWorkedFor, expandToolCalls, foldFileEdits, toolLayout } = getPreferences()
		const summary = owner.matches(workSummary)
		const group = !summary && owner.matches('[data-tool-group]')
		// Mutations queue every owner while any default is on; one whose default is off, or an ordinary row, costs no lookup.
		if (!(summary ? expandWorkedFor : group ? toolLayout === 'tree' && expandToolCalls : foldFileEdits && owner.matches('[data-file-edit]'))) return
		if (!inChat(owner) || owner.closest('[inert], [aria-hidden="true"]')) return
		const button = toggleFor(owner)
		if (!button || button.disabled) return
		if (summary || group) setDefault(owner, button, true)
		// The edit marker exists only while open; wait for an actual diff so errors stay readable.
		else if (owner.querySelector('[data-slot="file-diff-panel"]')) setDefault(owner, button, false)
	}

	// Only enabled defaults are searched for; with all off nothing is, while manual clicks are still tracked below.
	function ownerQuery() {
		const { expandWorkedFor, expandToolCalls, foldFileEdits, toolLayout } = getPreferences()
		return [expandWorkedFor && workSummary, toolLayout === 'tree' && expandToolCalls && `${scope} [data-tool-group]`, foldFileEdits && `${scope} [data-tool-row]`].filter(Boolean).join(', ')
	}

	function queueOwner(node) {
		const owner = node.nodeType === 1 ? node.closest(defaultOwner) : null
		if (owner) candidates.add(owner)
	}

	function queueTree(node, query) {
		if (node.nodeType !== 1 && node.nodeType !== 9) return
		queueOwner(node)
		for (const owner of node.querySelectorAll(query)) candidates.add(owner)
	}

	function flush() {
		if (disposed) return
		// A restore re-folds what a default just opened, such as a turn the user folded: the rows it mounted are about to unmount, so they wait for the delivery that commits the fold instead of getting defaults (and restores lost with them).
		if (restoreChoices()) return
		for (const owner of candidates) applyDefaults(owner)
		candidates.clear()
	}

	function onClick(event) {
		if (applying) return
		const button = event.target?.closest?.('button[aria-expanded]')
		const owner = button?.closest(defaultOwner)
		if (!owner || !inChat(owner) || button !== toggleFor(owner)) return
		// Capture runs before React changes the DOM, including keyboard-activated button clicks.
		initialized.add(owner)
		restores.delete(owner)
	}

	const observer = new win.MutationObserver(records => {
		const query = ownerQuery()
		if (query) {
			const roots = new Set()
			for (const record of records) {
				if (editingDraft(record.target)) continue
				queueOwner(record.target)
				if (record.attributeName === 'inert' || record.attributeName === 'aria-hidden') roots.add(record.target)
				for (const node of record.addedNodes) roots.add(node)
			}
			for (const root of outermost(roots)) queueTree(root, query)
		}
		flush()
	})
	function refresh() {
		const query = ownerQuery()
		if (query) queueTree(doc, query)
		flush()
	}
	doc.addEventListener('click', onClick, true)
	observer.observe(doc, {
		childList: true,
		subtree: true,
		attributes: true,
		attributeFilter: ['aria-expanded', 'data-file-edit', 'inert', 'aria-hidden']
	})
	refresh()

	return {
		refresh,
		dispose() {
			disposed = true
			observer.disconnect()
			doc.removeEventListener('click', onClick, true)
			// A native commit may still be queued. Finish only its preservation, never apply new defaults after disposal.
			restoreChoices()
			if (restores.size) scheduleRestore()
			else if (frameId !== null) { win.cancelAnimationFrame(frameId); frameId = null }
			candidates.clear()
		}
	}
}

// Desktop can paint part of a transcript twice (a mid-turn resume grafting its refresh page beside the live copy, or an in-place compaction re-inserting a turn) while the server holds one copy.
// Only a full rebuild from the server clears it: Desktop does that for a `session.replay_gap`, so the resync delivers one to the renderer's own gateway socket. Nothing is sent to the server.
const proseSelector = 'p, pre, h1, h2, h3, h4, h5, h6, li:not(:has(p))'
const userSelector = '[data-slot="aui_user-message-root"]'
const ignoredSelector = '[data-hermes-ledger], [data-tool-row], [data-tool-group], [data-slot^="aui_thinking"], [data-slot="aui_reasoning-text"]'
const userMark = '\u0000user '

export function transcriptBlocks(surface) {
	const blocks = []
	for (const el of surface.querySelectorAll(`${scope} :is(${proseSelector}), ${userSelector}`)) {
		const user = el.matches(userSelector)
		if (!user && (el.closest(ignoredSelector) || el.parentElement?.closest(proseSelector))) continue
		const text = el.textContent.replace(/\s+/g, ' ').trim()
		if (text) blocks.push(user ? userMark + text : text)
	}
	return blocks
}

/** Longest repeated run of consecutive blocks, measured in assistant text, or null when none is long enough to be a paint duplicate rather than repeated wording. */
export function findDuplicateRun(blocks, { minChars = 80, singleChars = 200 } = {}) {
	const positions = new Map()
	let best = null
	blocks.forEach((text, j) => {
		const bucket = positions.get(text)
		for (const i of bucket ?? []) {
			// Measure each run once, from its first block.
			if (i > 0 && blocks[i - 1] === blocks[j - 1]) continue
			let length = 0
			let chars = 0
			while (j + length < blocks.length && i + length < j && blocks[i + length] === blocks[j + length]) {
				if (!blocks[i + length].startsWith(userMark)) chars += blocks[i + length].length
				length++
			}
			// A resent prompt is not a paint duplicate: count assistant text only.
			if (((length >= 2 && chars >= minChars) || chars >= singleChars) && chars > (best?.chars ?? 0)) best = { first: i, second: j, length, chars, text }
		}
		if (bucket) bucket.push(j)
		else positions.set(text, [j])
	})
	return best
}

const gatewaySocket = /\/api\/ws(\?|$)/
const mainSurface = '[data-chat-surface][data-composer-target="main"]'
const tileAnchor = 'session-tile:'

// FloatingComposerSurface moves the whole composer to document.body, leaving its matching id on the chat.
function composerSurface(el) {
	const surface = el?.closest('[data-chat-surface]')
	if (surface) return surface
	const owner = el?.closest('[data-composer-owner]')?.dataset.composerOwner
	return owner ? el.ownerDocument.querySelector(`[data-chat-surface][data-composer-surface-id="${CSS.escape(owner)}"]`) : null
}

export function installDuplicateResync({ doc = document, host, getPreferences = () => defaultPreferences, notify = () => {}, delays = {} }) {
	const win = doc.defaultView
	const { settle = 3000, verify = 8000, poll = 400, socketWait = 15000, minRunning = 900 } = delays
	const sockets = new Set()
	const waiters = new Set()
	const proto = win.WebSocket?.prototype
	const originalSend = proto?.send
	let disposed = false
	// The renderer opens its gateway socket before plugins load; its next outgoing frame identifies it.
	function capturingSend(data) {
		// After disposal, a wrapper installed above this one may still call it: it then only passes frames on.
		if (!disposed && gatewaySocket.test(this.url)) {
			if (!sockets.has(this)) {
				pruneSockets()
				sockets.add(this)
			}
			for (const resolve of waiters) resolve(this)
		}
		return originalSend.call(this, data)
	}
	if (originalSend) proto.send = capturingSend
	// A reconnect brings a new socket: forget closing and closed ones instead of keeping every past connection.
	function pruneSockets() {
		for (const socket of sockets) if (socket.readyState > 1) sockets.delete(socket)
	}
	// Every wait settles when its timer fires or on disposal, so a resync never stays suspended on a cleared timer.
	const timers = new Map()
	function delay(ms, done) {
		const timer = win.setTimeout(() => { timers.delete(timer); done() }, ms)
		timers.set(timer, done)
		return () => { win.clearTimeout(timer); timers.delete(timer) }
	}
	const wait = ms => new Promise(resolve => delay(ms, resolve))
	// Whichever comes first, a captured socket or the timeout, removes the other.
	const nextSocket = () => new Promise(resolve => {
		const finish = socket => { cancel(); waiters.delete(finish); resolve(socket) }
		const cancel = delay(socketWait, () => finish(null))
		waiters.add(finish)
	})

	const listeners = new Set()
	let running = null
	let unresolved = null
	const activeId = () => host.state.activeSessionId.get()
	const busy = id => Boolean(id && host.state.busyBySession.get()?.[id])
	const scan = surface => surface?.isConnected ? findDuplicateRun(transcriptBlocks(surface)) : null
	// One notification or check analyses each chat once. Nothing outlives it, so a later DOM change is always read afresh.
	let batch = null
	function analysing(read) {
		if (batch) return read()
		batch = new Map()
		try { return read() } finally { batch = null }
	}
	function duplicateIn(surface) {
		if (!batch) return scan(surface)
		if (!batch.has(surface)) batch.set(surface, scan(surface))
		return batch.get(surface)
	}
	const emit = () => { if (!disposed) analysing(() => listeners.forEach(listener => listener())) }
	// Busy and focus signals must update the buttons immediately, but do not require a transcript walk on the input event's stack.
	const emitState = () => { if (!disposed) listeners.forEach(listener => listener(false)) }

	// The primary chat shows the active session. A split tile names only its stored session; its runtime id is
	// known while the tile has focus, which clicking inside it gives.
	function sessionOf(surface) {
		if (!surface) return null
		if (surface.matches(mainSurface) || surface.dataset.sessionAnchor === 'workspace') return activeId()
		const anchor = surface.dataset.sessionAnchor ?? ''
		if (!anchor.startsWith(tileAnchor) || host.state.focusedStoredSessionId?.get() !== anchor.slice(tileAnchor.length)) return null
		return host.state.focusedSessionId?.get() ?? null
	}

	function viewOf(el, knownDuplicates) {
		const surface = composerSurface(el)
		const id = sessionOf(surface)
		const working = busy(id)
		// Mid-turn paint is transient by nature; only a settled chat is judged.
		return { running: Boolean(running && running === id), busy: working, duplicates: !working && (knownDuplicates ?? Boolean(duplicateIn(surface))) }
	}

	async function resync(manual, id, surface) {
		if (!id || running || disposed) return
		if (busy(id)) {
			if (manual) notify({ kind: 'info', message: 'Wait for the turn to finish before resyncing the chat.' })
			return
		}
		running = id
		emitState()
		const started = Date.now()
		// Reconnecting can coincide with the first send of a new turn. Never rebuild or verify its transient transcript.
		const current = () => !disposed && surface.isConnected && sessionOf(surface) === id && !busy(id) && (manual || getPreferences().autoResync)
		try {
			pruneSockets()
			let targets = [...sockets].filter(socket => socket.readyState === 1)
			if (!targets.length) {
				targets = [await nextSocket()].filter(Boolean)
				if (!current()) return
			}
			if (!targets.length) {
				notify({ kind: 'warning', message: 'The gateway connection was not found. Reload the window to resync.' })
				return
			}
			const frame = JSON.stringify({ jsonrpc: '2.0', method: 'event', params: { type: 'session.replay_gap', session_id: id, payload: { replay_epoch: 'hermes-ui-tweaks-resync', latest_seq: 0 } } })
			for (const socket of targets) socket.dispatchEvent(new win.MessageEvent('message', { data: frame }))
			// Verification always reads the chat afresh.
			let run = scan(surface)
			const hadDuplicates = Boolean(run)
			for (let waited = 0; run && waited < verify; waited += poll) {
				await wait(poll)
				if (!current()) return
				run = scan(surface)
			}
			// A chat switched away during the rebuild no longer shows this session: nothing to report.
			if (!current()) return
			const main = surface.matches(mainSurface)
			if (run) {
				// Remember the leftover so automatic checks do not retry the same content forever.
				if (main) unresolved = { id, text: run.text }
				notify({ id: `${ID}-duplicates`, kind: 'warning', message: 'Duplicated messages remain after resyncing.', action: { label: 'Reload window', onClick: () => win.location.reload() } })
			} else {
				if (main) unresolved = null
				if (manual) notify(hadDuplicates ? { kind: 'success', message: 'Duplicated messages cleared.' } : { kind: 'info', message: 'Chat resync requested.' })
			}
		} finally {
			// Keep the sweep visible long enough to be seen, even when the rebuild is instant.
			const left = minRunning - (Date.now() - started)
			if (left > 0 && !disposed) await wait(left)
			running = null
			emit()
		}
	}

	// Automatic resync covers the primary chat; every button re-reads its own chat at the same moments.
	let checkTimer = null
	function check() {
		checkTimer = null
		// The buttons' re-read and the automatic check share one analysis of the primary chat.
		const target = analysing(() => {
			emit()
			const id = activeId()
			// A working session is judged once its turn ends, so it is not analysed meanwhile.
			if (disposed || !id || running || busy(id) || !getPreferences().autoResync) return null
			const surface = doc.querySelector(mainSurface)
			const run = duplicateIn(surface)
			return run && !(unresolved?.id === id && unresolved.text === run.text) ? { id, surface } : null
		})
		if (target) resync(false, target.id, target.surface)
	}
	function schedule(ms = settle) {
		if (checkTimer !== null) win.clearTimeout(checkTimer)
		checkTimer = win.setTimeout(check, ms)
	}

	// The post-turn refresh lands after busy clears: check once it has settled, for any session (the primary chat
	// or a tile), and after a session switch hydrates.
	let focusCheck = null
	function focusChanged() {
		emitState()
		if (focusCheck !== null || !listeners.size) return
		const checkFocus = () => {
			focusCheck = null
			emit()
		}
		focusCheck = win.requestIdleCallback ? win.requestIdleCallback(checkFocus, { timeout: settle }) : win.setTimeout(checkFocus, 0)
	}
	// Desktop publishes a new busy map even when only the streaming text changed.
	let lastBusy = host.state.busyBySession.get()
	const unlisten = [
		host.state.busyBySession.listen(next => {
			let changed = false
			for (const id in lastBusy) if (lastBusy[id] && !next?.[id]) { schedule(); changed = true; break }
			if (!changed) for (const id in next) if (next[id] && !lastBusy?.[id]) { changed = true; break }
			lastBusy = next
			if (changed) emitState()
		}),
		host.state.activeSessionId.listen(() => schedule(settle * 2)),
		...[host.state.focusedSessionId, host.state.focusedStoredSessionId].filter(Boolean).map(atom => atom.listen(focusChanged))
	]
	schedule()

	return {
		subscribe(listener) {
			listeners.add(listener)
			return () => listeners.delete(listener)
		},
		viewOf,
		async resyncFrom(el) {
			const surface = composerSurface(el)
			// Desktop focuses a tile on pointerdown, before the click lands here.
			const id = sessionOf(surface)
			if (!id) {
				notify({ kind: 'info', message: 'Click inside that chat once, then resync it.' })
				return
			}
			await resync(true, id, surface)
		},
		refresh: () => schedule(0),
		dispose() {
			disposed = true
			listeners.clear()
			unlisten.forEach(stop => stop())
			if (checkTimer !== null) win.clearTimeout(checkTimer)
			if (focusCheck !== null) {
				if (win.requestIdleCallback) win.cancelIdleCallback(focusCheck)
				else win.clearTimeout(focusCheck)
			}
			// Settle every pending wait: an in-flight resync then ends without dispatching or notifying.
			for (const [timer, done] of timers) {
				win.clearTimeout(timer)
				done()
			}
			timers.clear()
			waiters.forEach(resolve => resolve(null))
			sockets.clear()
			// Another wrapper may have been installed on top since; only restore our own.
			if (originalSend && proto.send === capturingSend) proto.send = originalSend
		}
	}
}

// Lucide "broom" icon (ISC licence, https://lucide.dev); newer than the Lucide release bundled with Desktop.
const broomPaths = [
	'M13.5 10.5 22 2',
	'M14.734 13.841a2 2 0 00-.314-2.42L12.58 9.58a2 2 0 00-2.421-.314l-7.657 4.461A1 1 0 002.3 15.3l6.403 6.403a1 1 0 001.571-.204z',
	'm5 18 2-2',
	'm7.699 10.7 5.602 5.601'
]
// The broom while it cannot be clicked, drawn as Lucide draws its "-off" icons (eye-off, mic-off, video-off): the paths themselves are cut, ending on the slash's centre line below it and 4 units from that line above it, which leaves the gap on the upper right side only. The band line runs parallel to the slash and would merge with it, so it is left out.
const broomOffPaths = [
	'M14.828 9.172 22 2',
	'M9.595 9.595 2.502 13.727A1 1 0 002.3 15.3l6.403 6.403a1 1 0 001.571-.204L14.405 14.405',
	'm5 18 2-2',
	'm2 2 20 20'
]
const resyncClass = 'hermes-ui-tweaks-resync'

// Orange while this chat shows duplicates; while cleaning, the broom sweeps from the end of its handle (top right).
export const resyncStyles = `
.${resyncClass}[data-duplicates] {
	color: var(--ui-orange) !important;
}
.${resyncClass}[aria-busy="true"] svg {
	transform-origin: 92% 8%;
	animation: ${resyncClass}-sweep 0.4s ease-in-out infinite alternate;
}
@keyframes ${resyncClass}-sweep {
	from { transform: rotate(-18deg); }
	to { transform: rotate(18deg); }
}
@media (prefers-reduced-motion: reduce) {
	.${resyncClass}[aria-busy="true"] svg { animation: ${resyncClass}-fade 0.9s ease-in-out infinite alternate; }
}
@keyframes ${resyncClass}-fade {
	from { opacity: 0.35; }
	to { opacity: 1; }
}
`

function ResyncButton({ controller }) {
	const ref = useRef(null)
	const [view, setView] = useState({ running: false, busy: false, duplicates: false })
	useEffect(() => {
		let last = null
		const update = (scan = true) => {
			if (!ref.current) return
			const next = controller.viewOf(ref.current, scan ? undefined : last?.duplicates)
			// Most notifications change nothing for this chat: skip the re-render.
			if (last && last.running === next.running && last.busy === next.busy && last.duplicates === next.duplicates) return
			last = next
			setView(next)
		}
		update()
		return controller.subscribe(update)
	}, [controller])
	const title = view.busy ? 'Resync is available once the turn finishes'
		: view.duplicates ? 'Duplicated messages detected: resync this chat from the server'
		: 'Resync this chat from the server'
	return jsx('button', {
		ref,
		type: 'button',
		title,
		'aria-label': title,
		className: [sdk.GHOST_ICON_BTN, resyncClass].filter(Boolean).join(' '),
		'data-duplicates': view.duplicates ? '' : undefined,
		'aria-busy': view.running ? 'true' : undefined,
		disabled: view.busy,
		onClick: () => { if (!view.running) controller.resyncFrom(ref.current) },
		children: jsx('svg', {
			'aria-hidden': 'true', width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
			strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round',
			children: (view.busy ? broomOffPaths : broomPaths).map(d => jsx('path', { d }, d))
		})
	})
}

// Next to the model picker in every composer, the primary chat's and each split tile's.
function registerResyncButton(ctx, controller) {
	ctx.register({ id: 'resync', area: sdk.COMPOSER_AREAS?.actions ?? 'composer.actions', render: () => jsx(ResyncButton, { controller }) })
}

const queueHeaderSelector = '[data-slot="status-section"] > .status-section-header > button[aria-expanded]:has(> .status-section-icon > :is(.codicon-layers, .codicon-debug-pause))'

// Sent prompts keep their native four-line fold; clicking one opens the edit box, which native caps at 12rem, so reading or editing a long prompt means scrolling a small box. Triple the cap like opened tool details; max-height leaves short prompts at their natural height, and the viewport bound keeps the editor one scroller that fits on screen.
export const promptEditorStyles = `
[data-slot="aui_edit-composer-root"] .ui-prompt-input-editor__input.max-h-48 {
	max-height: min(36rem, 70vh) !important;
}
`

export function installPromptTextDefaults(doc = document, getPreferences = () => defaultPreferences) {
	const win = doc.defaultView
	const selector = '[data-slot="status-row"] .status-row-actions button[aria-expanded]:has(.codicon-chevron-down)'
	const initialized = new WeakSet()
	const candidates = new Set()
	const style = doc.createElement('style')
	style.dataset.hermesPromptDefaults = ID
	doc.head.append(style)
	let applying = false
	let disposed = false

	function enabled(button) {
		const section = button.closest('[data-slot="status-section"]')
		return Boolean(section?.querySelector(queueHeaderSelector)) && getPreferences().expandQueuedPromptText
	}

	// Only an enabled default is searched for; manual clicks are tracked regardless.
	function discoverySelector() {
		return getPreferences().expandQueuedPromptText ? selector : ''
	}

	function queueTree(node, query) {
		if (node.nodeType !== 1 && node.nodeType !== 9) return
		if (node.matches?.(query)) candidates.add(node)
		for (const button of node.querySelectorAll(query)) candidates.add(button)
	}

	function flush() {
		if (disposed) return
		for (const button of candidates) {
			if (initialized.has(button) || !button.isConnected || button.disabled || button.closest('[inert], [aria-hidden="true"]') || !enabled(button)) continue
			initialized.add(button)
			if (button.getAttribute('aria-expanded') !== 'false') continue
			applying = true
			try { button.click() } finally { applying = false }
		}
		candidates.clear()
	}

	function onClick(event) {
		if (applying) return
		const button = event.target?.closest?.(selector)
		if (button) initialized.add(button)
	}

	const observer = new win.MutationObserver(records => {
		const query = discoverySelector()
		if (query) {
			const roots = new Set()
			for (const record of records) {
				if (editingDraft(record.target)) continue
				if (record.target.matches?.(query)) candidates.add(record.target)
				if (record.attributeName === 'inert' || record.attributeName === 'aria-hidden') roots.add(record.target)
				for (const node of record.addedNodes) roots.add(node)
			}
			for (const root of outermost(roots)) queueTree(root, query)
		}
		flush()
	})
	doc.addEventListener('click', onClick, true)
	observer.observe(doc, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-expanded', 'inert', 'aria-hidden'] })
	function refresh() {
		style.textContent = getPreferences().tallerPromptEditor ? promptEditorStyles : ''
		const query = discoverySelector()
		if (query) queueTree(doc, query)
		flush()
	}
	refresh()
	return {
		refresh,
		dispose() { disposed = true; observer.disconnect(); doc.removeEventListener('click', onClick, true); style.remove(); candidates.clear() }
	}
}

// Core remembers only closed drawers. Remember explicit opens separately, using
// the exact scoped key revealed by its own toggle, not a guessed session/profile.
export function installStatusDefaults(doc = document, getPreferences = () => defaultPreferences, storage) {
	const win = doc.defaultView
	const selector = 'button[data-slot="status-drawer-toggle"][aria-expanded]'
	const dockSelector = '[data-slot="composer-dock"]'
	const nativeKey = 'hermes.desktop.collapsedStatusDrawers.v1'
	const queueStoreKey = 'hermes.desktop.composerQueue.v1'
	const queueSelector = `[data-slot="composer-status-stack"] ${queueHeaderSelector}`
	const saved = storage?.get('openStatusDrawers', [])
	const openDrawers = new Set(Array.isArray(saved) ? saved.filter(key => typeof key === 'string').slice(-512) : [])
	let initialized = new WeakSet()
	let queues = new WeakMap()
	let queueOpened = new WeakSet()
	const candidates = new Set()
	const restores = new Set()
	const clicks = new WeakMap()
	let applying = false
	let disposed = false
	let frameId = null
	let navigationFrame = null

	const nativeDrawers = storageReader(win, nativeKey, '[]', keys => Array.isArray(keys) ? keys.filter(key => typeof key === 'string') : [])

	function changedKey(before, after, opening) {
		const [from, to] = opening ? [before, after] : [after, before]
		const kept = new Set(to)
		const keys = from.filter(key => !kept.has(key))
		return keys.length === 1 ? keys[0] : null
	}

	function click(button) {
		applying = true
		try { button.click() } finally { applying = false }
	}

	function restoreChoices() {
		for (const button of restores) {
			if (!button.isConnected) restores.delete(button)
			else if (button.getAttribute('aria-expanded') === 'false') {
				restores.delete(button)
				click(button)
			}
		}
	}

	function scheduleRestore() {
		if (frameId !== null) return
		frameId = win.requestAnimationFrame(() => {
			frameId = null
			restoreChoices()
			if (disposed) restores.clear()
		})
	}

	// With both defaults off nothing is searched for; manual opens are still recorded by the click listeners.
	function discovering() {
		const { foldStatusStack, expandQueuedPrompts } = getPreferences()
		return foldStatusStack || expandQueuedPrompts
	}

	function queueOwner(node, docks) {
		const element = node.nodeType === 1 ? node : node.parentElement
		const dock = element?.closest?.(dockSelector)
		if (dock) docks.add(dock)
	}

	function queueTree(node, docks) {
		if (node.nodeType !== 1 && node.nodeType !== 9) return
		// Inside a composer, its dock's single search covers this subtree.
		const dock = node.nodeType === 1 ? node.closest(dockSelector) : null
		if (dock) { docks.add(dock); return }
		if (node.matches?.(selector)) candidates.add(node)
		for (const button of node.querySelectorAll(selector)) candidates.add(button)
	}

	// Each changed composer dock is searched once per mutation delivery, however many records it produced.
	function queueDocks(docks) {
		for (const dock of docks) for (const button of dock.querySelectorAll(selector)) candidates.add(button)
	}

	function queuedSection(button) {
		// The shared grip controls two drawers; inspect only its own activity area, even while inert.
		for (const id of (button.getAttribute('aria-controls') || '').split(/\s+/)) {
			const queue = doc.getElementById(id)?.querySelector(queueSelector)
			if (queue) return queue
		}
		return null
	}

	// A detached worker replaces its queue entry with a separate recovery row. Read this dock's committed pause and visible entries, not the storage count (which includes the hold).
	function detachedQueue(button) {
		const children = committedProps(button.closest(dockSelector))?.children
		if (!Array.isArray(children)) return null
		for (const child of children) {
			const slots = child?.props?.children?.props?.queue?.props?.children
			const pause = slots?.[0]?.props
			if (pause?.hold && pause.admissionId) {
				const entries = slots[1]?.props?.entries
				return { id: pause.admissionId, entries: Array.isArray(entries) ? entries : [] }
			}
		}
		return null
	}

	// Desktop 1.1 preserves the owner's flag even on a cold mount. Older clients need the admission event or, if missed, a known notice on a server row without controls.
	const notice = /^\s*\[(?:ASYNC DELEGATION\b|Background process\b|IMPORTANT: (?:Watch patterns disabled for process\b|Background process\b|\d+ background (?:process(?:es)?|subagent delegations)\b))/
	// Admission IDs are unique (the authority generates UUIDs). Keep just the flag, never a copy of the pending payload.
	const automation = new Map()
	function isPrompt(entry) {
		if (!entry?.serverStatus) return true
		if (typeof entry.automatic === 'boolean') return !entry.automatic
		return entry.serverControls?.length > 0 || !(automation.get(entry.id) ?? notice.test(entry.text))
	}
	// Retain comparison text only for queues still in Desktop's store, not every session ever opened in this window.
	const examinedQueues = new Map()
	let queueRevision = 0
	const queueStore = storageReader(win, queueStoreKey, '{}', value => {
		queueRevision++
		const store = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
		for (const key of examinedQueues.keys()) if (!store[key]?.length) examinedQueues.delete(key)
		return store
	})
	let examining = null

	// The session key Desktop gives this composer's queue, when the DOM names it: a split tile's anchor, else the primary chat's route. After a compression Desktop keys the queue by the lineage root instead, which the DOM does not name.
	function ownQueueKey(button) {
		const anchor = composerSurface(button)?.dataset.sessionAnchor
		if (anchor?.startsWith('session-tile:')) return anchor.slice('session-tile:'.length) || null
		if (anchor !== 'workspace') return null
		const path = win.location.hash.replace(/^#/, '').split(/[?#]/)[0]
		try { return path.length > 1 ? decodeURIComponent(path.slice(1)) : null } catch { return null }
	}

	// The rows render only in an open list, but Desktop stores every composer's queue under the session key that also scopes its drawer. Without the composer's own key, the header's count keeps queues of that length, a folded drawer's key is among Hermes's folded ones, and a queue whose stored text just changed is the one the header reports. Returns the prompts' text, null without prompts, or undefined when no stored queue matches (storage denied or out of step).
	function queuedPrompts(button, header, own) {
		const store = queueStore()
		examining ??= new Map()
		const count = Number(header.match(/\d+/)?.[0])
		let keys = Object.keys(store).filter(key => Array.isArray(store[key]) && store[key].length > 0 && (!Number.isInteger(count) || store[key].length === count))
		const narrow = subset => { if (subset.length) keys = subset }
		narrow(keys.filter(key => key === own))
		if (keys.length > 1 && button.getAttribute('aria-expanded') === 'false') {
			const folded = new Set(nativeDrawers().map(drawer => { try { return JSON.parse(drawer)[3] } catch { return null } }))
			narrow(keys.filter(key => folded.has(key)))
		}
		for (const key of keys) examining.set(key, JSON.stringify(store[key]))
		narrow(keys.filter(key => examining.get(key) !== examinedQueues.get(key)))
		if (!keys.length) return undefined
		return promptText(keys.length === 1 ? store[keys[0]] : keys.flatMap(key => store[key]))
	}

	function promptText(entries) {
		const prompts = entries.filter(isPrompt).map(entry => String(entry.displayText ?? entry.text ?? ''))
		return prompts.length ? JSON.stringify(prompts) : null
	}

	function flush() {
		if (disposed) return
		restoreChoices()
		for (const button of candidates) {
			if (!button.isConnected || button.disabled || button.closest('[inert], [aria-hidden="true"]')) continue
			const preferences = getPreferences()
			const queue = queuedSection(button)
			const held = preferences.expandQueuedPrompts && detachedQueue(button)
			const previous = queues.get(button)
			if (queue || held) {
				const text = queue?.textContent
				if (!preferences.expandQueuedPrompts) { queues.set(button, { queue, text, expand: false }); continue }
				// Header text changes with the queue count/status, without parsing a translated label.
				const fresh = previous?.queue !== queue || !previous.expand
				const owner = fresh ? ownQueueKey(button) : previous.owner
				let prompts = fresh ? null : previous.prompts
				// An inert tab skips storage notifications. Compare its last observed revision when it becomes visible again.
				if (fresh || previous.text !== text || previous.revision !== queueRevision || previous.hold !== held?.id) {
					const before = prompts
					// An unmatched queue keeps the plain behavior: every change reveals it.
					const found = held ? promptText(held.entries) : queuedPrompts(button, text, owner)
					prompts = found === undefined ? `unmatched:${text}` : found
					const reveal = prompts && prompts !== before
					if (reveal || (held && previous?.hold !== held.id)) {
						if (button.getAttribute('aria-expanded') === 'false') { queueOpened.add(button); click(button) }
						if (reveal && queue?.getAttribute('aria-expanded') === 'false') click(queue)
					}
				}
				queues.set(button, { queue, text, owner, expand: true, prompts, hold: held?.id, revision: queueRevision })
				if (prompts || held) continue
				// Only automatic notices wait: status folding applies as to an empty queue.
			} else if (queues.delete(button)) queueStore()
			if (queueOpened.has(button)) { queueOpened.delete(button); initialized.delete(button) }
			if (!preferences.foldStatusStack || initialized.has(button)) continue
			initialized.add(button)
			if (button.getAttribute('aria-expanded') !== 'true') continue
			const before = nativeDrawers()
			click(button)
			const key = changedKey(before, nativeDrawers(), false)
			if (key && openDrawers.has(key)) { restores.add(button); scheduleRestore() }
		}
		candidates.clear()
		// Every grip in one delivery compares against the same earlier reading.
		if (examining) {
			for (const [key, text] of examining) examinedQueues.set(key, text)
			examining = null
		}
	}

	function onClick(event) {
		if (applying) return
		const button = event.target?.closest?.(selector)
		if (!button) return
		initialized.add(button)
		queueOpened.delete(button)
		restores.delete(button)
		clicks.set(event, { opening: button.getAttribute('aria-expanded') === 'false', before: nativeDrawers() })
	}

	function onClicked(event) {
		const choice = clicks.get(event)
		if (!choice) return
		// Bubble runs after the native/React handler. A capture microtask can run before it.
		const key = changedKey(choice.before, nativeDrawers(), choice.opening)
		if (!key) return
		openDrawers.delete(key)
		if (choice.opening) openDrawers.add(key)
		if (openDrawers.size > 512) openDrawers.delete(openDrawers.values().next().value)
		storage?.set('openStatusDrawers', [...openDrawers])
	}

	function refresh(navigated = false) {
		if (discovering()) {
			const docks = new Set()
			queueTree(doc, docks)
			queueDocks(docks)
			// Focus can move between mounted splits without changing either queue. Only a reused grip needs a new default.
			if (navigated) for (const button of candidates) {
				const previous = queues.get(button)
				if (previous?.owner && previous.owner === ownQueueKey(button)) continue
				queues.delete(button)
				queueOpened.delete(button)
			}
		} else {
			// Nothing is tracked while both are off: forget queue snapshots so that re-enabling treats current queues as changed.
			queues = new WeakMap()
		}
		flush()
	}
	function navigate(gatewayChanged) {
		if (gatewayChanged === true) {
			queues = new WeakMap()
			queueOpened = new WeakSet()
		}
		if (navigationFrame !== null) return
		navigationFrame = win.requestAnimationFrame(() => {
			navigationFrame = null
			initialized = new WeakSet()
			refresh(true)
		})
	}

	const observer = new win.MutationObserver(records => {
		if (discovering()) {
			const docks = new Set()
			const roots = new Set()
			for (const record of records) {
				if (editingDraft(record.target)) continue
				queueOwner(record.target, docks)
				if (record.target.matches?.(selector)) candidates.add(record.target)
				if (record.attributeName === 'inert' || record.attributeName === 'aria-hidden') roots.add(record.target)
				for (const node of record.addedNodes) roots.add(node)
			}
			for (const root of outermost(roots)) queueTree(root, docks)
			queueDocks(docks)
		}
		flush()
	})
	doc.addEventListener('click', onClick, true)
	doc.addEventListener('click', onClicked)
	// An edit can replace an admission without changing the count or mounting any rows. Plugins hear session.info before Desktop saves its queue, so read after dispatch.
	let queueFrame = null
	let checkedRevision = -1
	function queueChanged() {
		if (queueFrame !== null || !getPreferences().expandQueuedPrompts) return
		queueFrame = win.requestAnimationFrame(() => {
			queueFrame = null
			if (!getPreferences().expandQueuedPrompts) return
			queueStore()
			if (queueRevision === checkedRevision) return
			checkedRevision = queueRevision
			for (const button of doc.querySelectorAll(selector)) if (queues.has(button)) candidates.add(button)
			flush()
		})
	}
	const storageChanged = event => { if (event.key === queueStoreKey) queueChanged() }
	const stopPending = host.onEvent?.('session.info', event => {
		const pending = event.payload?.pending_submissions ?? event.payload?.pending
		if (!Array.isArray(pending) || !pending.length || event.replayed) return
		for (const row of pending) {
			if (typeof row?.automation !== 'boolean' || !row.admission_id) continue
			if (automation.get(row.admission_id) === row.automation) continue
			automation.set(row.admission_id, row.automation)
			queueRevision++
			if (automation.size > 512) automation.delete(automation.keys().next().value)
		}
		queueChanged()
	})
	win.addEventListener('storage', storageChanged)
	win.addEventListener('hashchange', navigate)
	observer.observe(doc, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['aria-expanded', 'inert', 'aria-hidden'] })
	refresh()

	return {
		refresh,
		navigate,
		dispose() {
			disposed = true
			observer.disconnect()
			doc.removeEventListener('click', onClick, true)
			doc.removeEventListener('click', onClicked)
			win.removeEventListener('hashchange', navigate)
			win.removeEventListener('storage', storageChanged)
			stopPending?.()
			if (queueFrame !== null) win.cancelAnimationFrame(queueFrame)
			if (navigationFrame !== null) win.cancelAnimationFrame(navigationFrame)
			restoreChoices()
			if (restores.size) scheduleRestore()
			else if (frameId !== null) win.cancelAnimationFrame(frameId)
			candidates.clear()
		}
	}
}

export default {
	id: ID,
	name: NAME,
	description: 'Full-width previews, tool activity ledgers and foldable trees, “Worked for”/tool/edit defaults, independent queue, prompt-text, and status-stack preferences, and resync of duplicated chat messages.',
	version: '0.19.0',
	register(ctx) {
		let preferences = readPreferences(ctx.storage)
		const getPreferences = () => preferences
		setEscapeProtection(preferences.protectEscape)
		ctx.onDispose(() => setEscapeProtection(false))
		const styles = installWidePreviews(document, getPreferences)
		ctx.onDispose(styles.dispose)
		const tools = installToolDefaults(document, getPreferences)
		ctx.onDispose(tools.dispose)
		const status = installStatusDefaults(document, getPreferences, ctx.storage)
		ctx.onDispose(status.dispose)
		const prompts = installPromptTextDefaults(document, getPreferences)
		ctx.onDispose(prompts.dispose)
		const tree = installToolTrees(document, getPreferences, ctx.storage, ctx)
		ctx.onDispose(tree.dispose)
		const chats = chatStore()
		const remember = () => rememberChat(chats?.get?.())
		remember()
		window.addEventListener('hashchange', remember)
		ctx.onDispose(() => window.removeEventListener('hashchange', remember))
		// A focus change can resolve a mounted tile's owner without changing its rows.
		for (const store of [chats, gatewayProfile(host.state), host.state.connectionId]) {
			if (store?.listen) ctx.onDispose(store.listen((...args) => {
				if (store === chats) rememberChat(args[0])
				status.navigate(store !== chats)
				if (store !== chats) drawnTimestamps.set(null)
				tree.navigate(store !== chats)
			}))
		}
		if (host.onEvent) {
			const { activeSessionId, focusedSessionId, focusedSessionOwner } = host.state
			if (activeSessionId?.listen) ctx.onDispose(activeSessionId.listen(() => tree.navigate(true)))
			if (focusedSessionId?.listen) ctx.onDispose(focusedSessionId.listen(tree.navigate))
			if (focusedSessionOwner?.listen) ctx.onDispose(focusedSessionOwner.listen((next, prev) => {
				if (next?.connectionId !== prev?.connectionId || next?.profile !== prev?.profile) tree.navigate()
			}))
		}
		// Older hosts without the state atoms keep every other tweak.
		let duplicates = null
		if (host.state?.busyBySession && host.state.activeSessionId) {
			duplicates = installDuplicateResync({ host, getPreferences, notify: input => host.notify?.(input) })
			ctx.onDispose(duplicates.dispose)
			registerResyncButton(ctx, duplicates)
		}
		const updatePreference = (key, on) => {
			preferences = { ...preferences, [key]: on }
			ctx.storage.set('preferences', preferences)
			// Changing one switch must not rewrite unrelated styles or rediscover every mounted chat control.
			if (key === 'fullWidth' || key === 'tallerToolDetails') styles.refresh()
			if (key === 'toolLayout' || key === 'expandWorkedFor' || key === 'expandToolCalls' || key === 'foldFileEdits') tools.refresh()
			if (key === 'autoResync') duplicates?.refresh()
			if (key === 'protectEscape') setEscapeProtection(on)
			if (key === 'foldStatusStack' || key === 'expandQueuedPrompts') status.refresh()
			if (key === 'tallerPromptEditor' || key === 'expandQueuedPromptText') prompts.refresh()
			if (['toolLayout', 'expandToolCalls', 'tallerToolDetails'].includes(key)) tree.refresh()
			return preferences
		}
		const page = {
			id: 'settings',
			title: NAME,
			icon: 'symbol-color',
			render: () => jsx(SettingsPage, { getPreferences, updatePreference })
		}
		if (ctx.registerSettingsPage) ctx.registerSettingsPage(page)
		else ctx.register({ id: page.id, area: 'settings.plugins', title: page.title, render: page.render, data: { icon: page.icon } })
	}
}
