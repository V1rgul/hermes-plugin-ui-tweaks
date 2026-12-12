import * as sdk from '@hermes/plugin-sdk'
import { host, ListRow, ToggleRow } from '@hermes/plugin-sdk'
import { useEffect, useRef, useState } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

/** Customize chat presentation without changing preview documents or stored messages. */
const ID = 'hermes-wide-previews'
const NAME = 'Hermes UI Tweaks'
const defaultPreferences = { expandWorkedFor: true, expandToolCalls: true, treeToggle: true, foldFileEdits: true, tallerToolDetails: true, foldStatusStack: true, expandQueuedPrompts: true, expandQueuedPromptText: true, tallerPromptEditor: true, autoResync: true, fullWidth: true }

function readPreferences(storage) {
	const saved = storage.get('preferences', {})
	return Object.fromEntries(Object.entries(defaultPreferences).map(([key, fallback]) => [key, typeof saved?.[key] === 'boolean' ? saved[key] : fallback]))
}

// Desktop's shell icons: Tabler in classic, pixel icons in the redesign. The codicon font is only a fallback for hosts without `icons`; its `clippy` is a clipboard with paste arrows, and classic draws it as such.
function shellIcon(name, codicon, props = {}) {
	if (sdk.icons?.[name]) return jsx(sdk.icons[name], { 'aria-hidden': true, ...props })
	return sdk.Codicon ? jsx(sdk.Codicon, { name: codicon, 'aria-hidden': true, ...props }) : null
}

// Desktop draws its grouped-row cards only in the redesign (`SettingsGroup`/`PageCard`, not in the SDK): there the plugin uses their classes, which also shrink the control column to the switch. Classic gets the same icon heading as Desktop's own `SectionHeading` and a bordered card whose rows get the same columns.
const usePortalShell = () => typeof sdk.usePortalShell === 'function' ? sdk.usePortalShell() : false

function SettingsGroup({ title, icon, portal, children }) {
	const heading = [shellIcon(...icon, { className: 'size-4 shrink-0 text-muted-foreground' }), jsx('span', { children: title })]
	if (portal) {
		return jsxs('section', {
			'aria-label': title,
			className: 'portal-section global-settings-section',
			'data-slot': 'portal-section',
			children: [
				jsx('div', { className: 'portal-section-head global-settings-section-head', 'data-slot': 'portal-section-head', children: jsxs('h3', { className: 'flex items-center gap-2', children: heading }) }),
				jsx('div', { className: 'portal-card global-settings-card', 'data-slot': 'portal-card', children })
			]
		})
	}
	return jsxs('section', {
		'aria-label': title,
		className: 'mb-6',
		children: [
			jsxs('h3', { className: 'mb-2.5 flex items-center gap-2 pt-2 text-[length:var(--conversation-text-font-size)] font-medium', children: heading }),
			jsx('div', { 'data-hermes-settings-card': '', className: 'rounded-lg border border-border/60 px-3', children })
		]
	})
}

// Classic card rows are divided in the card's own border colour, and the control column fits the switch, as in the redesign's card. The timestamps row continues the switch above it, so no divider separates them.
const settingsCardCss = `
[data-hermes-settings-card] > * + * { border-top: 1px solid; border-top-color: inherit }
@container (min-width: 32rem) {
	[data-hermes-settings-card] [data-slot="settings-row"]:not([data-wide]) > div { grid-template-columns: minmax(0, 1fr) auto; align-items: center }
	[data-hermes-settings-card] [data-slot="settings-row"]:not([data-wide]) > div > div:last-child:not(:first-child) { justify-self: end }
}
:is([data-hermes-settings-card], .global-settings-card) > [data-hermes-timestamps-row] { border-top: 0 }
`

// Splitting a turn into batches reads each call's start time, which Hermes draws only while timestamps are on. Desktop has no settings row for them: `display.timestamps` in config.yaml keeps them on, and the `/timestamps` command switches them for the window it is typed in until that window reloads or closes. The plugin leaves the choice to the user: it says which applies and offers the config command, to copy or as a prompt the user sends to the agent.
function timestampsOn(value) {
	return value === true || value === 'true' || value === 1 || value === 'on'
}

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

function configCommand() {
	const profile = host.state?.profile?.get?.()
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
	if (!composer?.setDraft) throw new Error('this Desktop cannot type into the chat; copy the command instead')
	const stored = chatStore()?.get?.() || lastChat.id
	let address = 'new'
	if (stored && host.navigate) {
		host.navigate(lastChat.id === stored && lastChat.route ? lastChat.route : `/${encodeURIComponent(stored)}`)
		const draft = await composer.getDraft?.(stored)
		if (!draft?.trim() || draft.trim() === prompt) address = stored
	}
	if (address === 'new') await (host.newChat ? host.newChat() : host.navigate?.('/'))
	// The composer mounts after the route change; a draft lands once a surface answers for the address.
	for (let attempt = 0; attempt < 20; attempt += 1) {
		if (await composer.setDraft(address, prompt)) return
		await new Promise(resolve => setTimeout(resolve, 150))
	}
	throw new Error('the chat did not open; copy the command instead')
}

function TimestampsStatus() {
	const [config, setConfig] = useState(typeof host.request === 'function' ? 'checking' : 'unknown')
	const [drawn, setDrawn] = useState(drawnTimestamps.value)
	const [failure, setFailure] = useState('')
	const [copied, setCopied] = useState(false)
	const mounted = useRef(true)
	useEffect(() => {
		mounted.current = true
		const listener = value => { if (mounted.current) setDrawn(value) }
		drawnTimestamps.listeners.add(listener)
		if (typeof host.request === 'function') {
			host.request('config.get', { key: 'full' })
				.then(result => { if (mounted.current) setConfig(timestampsOn(result?.config?.display?.timestamps) ? 'on' : 'off') })
				.catch(() => { if (mounted.current) setConfig('unknown') })
		}
		return () => {
			mounted.current = false
			drawnTimestamps.listeners.delete(listener)
		}
	}, [])
	// The window's own choice outranks config.yaml until it reloads, as in Desktop.
	const state = config === 'checking' ? 'checking'
		: drawn === true ? (config === 'on' ? 'on' : 'window')
		: drawn === false ? 'off'
		: config === 'on' ? 'on' : config
	const command = configCommand()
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
		setFailure('')
		try { await preparePrompt(agentPrompt(command)) } catch (error) { if (mounted.current) setFailure(String(error?.message || error)) }
	}
	const copy = async () => {
		setFailure('')
		try {
			await (sdk.writeClipboardText ? sdk.writeClipboardText(command) : navigator.clipboard.writeText(command))
			if (mounted.current) setCopied(true)
		} catch {
			if (mounted.current) setFailure('copy failed; select the command instead')
		}
	}
	const persistent = state !== 'on' && state !== 'checking'
	// The command is a read-only field the user can select from; only the clipboard button inside it copies. The Desktop field and button when the SDK has them, plain ones otherwise.
	// Desktop's field draws its suffix as a passive unit label (no pointer events); the button opts back in, and its negative margins keep the field at its own height. The `xs` field is as tall as the `sm` buttons beside it.
	const copyButton = jsx(Button, { ...(sdk.Button ? { size: 'icon-xs', variant: 'ghost' } : {}), type: 'button', onClick: copy, style: { display: 'flex', pointerEvents: 'auto', marginBlock: '-0.25rem', marginInlineEnd: '-0.375rem' }, 'aria-label': copied ? 'Copied' : 'Copy command', title: copied ? 'Copied' : 'Copy command', children: shellIcon(copied ? 'Check' : 'Clipboard', copied ? 'check' : 'clippy') ?? (copied ? 'Copied' : 'Copy') })
	const fieldProps = { readOnly: true, value: command, 'aria-label': 'Command to run on the Hermes host', 'data-hermes-timestamps-command': '', style: { fontFamily: 'var(--font-mono, ui-monospace, monospace)', userSelect: 'text', cursor: 'text' } }
	const field = sdk.Input
		? jsx(sdk.Input, { ...fieldProps, size: 'xs', suffix: copyButton })
		: jsxs('span', { style: { display: 'inline-flex', alignItems: 'center', width: '100%' }, children: [jsx('input', { ...fieldProps, style: { ...fieldProps.style, flex: 1, minWidth: 0 } }), copyButton] })
	// The row explains the switch above it, so it sits under it like a continuation of that row.
	return jsx('div', {
		'data-hermes-timestamps-row': '',
		style: { marginTop: '-0.75rem' },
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
						label: 'Finished turns: expand “Worked for” by default',
						description: 'A finished turn keeps its thoughts and tool calls in view instead of folding them under one “Worked for” line. A turn you fold stays folded.',
						checked: preferences.expandWorkedFor,
						onChange: change('expandWorkedFor')
					})
				]
			}),
			jsxs(SettingsGroup, {
				title: 'Tool calls',
				portal,
				icon: ['Wrench', 'tools'],
				children: [
					jsx(ToggleRow, {
						label: 'Lists: foldable trees',
						description: 'Fold calls into one line with the minus box. With Hermes timestamps on, each batch the model requests together gets its own tree, including live calls when their steps are available. Otherwise adjacent calls share a tree.',
						checked: preferences.treeToggle,
						onChange: change('treeToggle')
					}),
					jsx(TimestampsStatus, {}),
					jsx(ToggleRow, {
						label: 'Lists: expand by default',
						description: 'Trees start unfolded, without opening every call’s input/output details. Opening “Worked for” shows them as they were left.',
						checked: preferences.expandToolCalls,
						onChange: change('expandToolCalls')
					}),
					jsx(ToggleRow, {
						label: 'File edits: fold diffs by default',
						description: 'Keep patches and file-edit diffs closed until you open them. Leave Hermes “Hide code diffs” off to keep them reopenable.',
						checked: preferences.foldFileEdits,
						onChange: change('foldFileEdits')
					}),
					jsx(ToggleRow, {
						label: 'Output and diffs: taller boxes',
						description: 'Opened calls and file-edit diffs show up to three times more lines before scrolling, within the window height. Short results keep their size.',
						checked: preferences.tallerToolDetails,
						onChange: change('tallerToolDetails')
					}),
					jsx(ListRow, {
						title: 'Rows: compact',
						description: 'Tool calls run one text size smaller, without gaps between them. Opened results keep their size.',
						action: jsx('span', { className: 'text-sm text-(--ui-text-secondary)', children: 'Always on' })
					})
				]
			}),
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
function runsOf(content, rows) {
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
				if (between.getClientRects().length) { adjacent = false; break }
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

	function forContent(content, rows, starts) {
		if (!turns.size || !rows.length) return null
		const anchor = content.closest('[data-chat-surface]')?.dataset.sessionAnchor
		const state = host.state
		const main = anchor === 'workspace'
		if (!main && (!anchor?.startsWith(tileAnchor) || state.focusedStoredSessionId?.get() !== anchor.slice(tileAnchor.length))) return null
		const session = main ? state.activeSessionId?.get() : state.focusedSessionId?.get()
		const owner = session === state.focusedSessionId?.get() ? state.focusedSessionOwner?.get() : { connectionId: state.connectionId?.get(), profile: state.profile?.get() }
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
		dispose() {
			for (const unsubscribe of off) unsubscribe?.()
			turns.clear()
		}
	}
}

export function installToolTrees(doc = document, getPreferences = () => defaultPreferences, storage = null) {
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
		if (getPreferences().treeToggle) {
			// A background continuation shares the response group with earlier, already stored messages. Only this bubble's marker controls the fallback.
			const message = content.closest('[data-slot="aui_assistant-message-root"]') || turnOf(content) || content
			const settled = !message.querySelector(streamingMarker)
			const rows = chatRows(content)
			// Between two bubbles there may be no streaming marker at all. A matching admission still owns these live rows until message.complete.
			for (const row of rows) starts.set(row, startTime(row))
			const steps = live.forContent(content, rows, starts)
			if (rows.length) drawnTimestamps.set(rows.some(row => starts.get(row) !== null))
			for (const run of runsOf(content, rows)) {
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
					const key = start && !byStep ? `${grouped ? 'batch' : 'run'}:${start}` : null
					const open = (key ? choices.get(key) : rowChoices.get(first)) ?? getPreferences().expandToolCalls
					rows.forEach((row, index) => {
						marked.add(row)
						mark(row, index === 0 ? 'first' : index === rows.length - 1 ? 'last' : 'middle', !open)
					})
					headFor(first, rows, open, key)
				}
			}
		}
		for (const row of content.querySelectorAll('[data-hermes-tree]')) if (!marked.has(row)) unmark(row)
		for (const head of content.querySelectorAll(treeHead)) if (head.parentElement?.dataset.hermesTree !== 'first') head.remove()
	}

	function flush() {
		frameId = null
		if (disposed) return
		if (focusChanged) {
			focusChanged = false
			for (const marker of doc.querySelectorAll(streamingMarker)) queueTurn(marker)
		}
		for (const content of dirty) if (content.isConnected) layout(content)
		dirty.clear()
		// Only this flush's own head insertions are pending here; native commits run in other tasks.
		observer.takeRecords()
	}

	function schedule() {
		if (frameId === null && (dirty.size || focusChanged)) frameId = win.requestAnimationFrame(flush)
	}

	function queueTurn(marker) {
		const turn = turnOf(marker)
		if (turn) for (const content of turn.querySelectorAll(scope)) dirty.add(content)
	}

	function navigate() {
		if (!host.onEvent || !getPreferences().treeToggle) return
		// Several ownership atoms change together on a single click. Resolve them once, after focus has settled.
		focusChanged = true
		schedule()
	}

	const observer = new win.MutationObserver(records => {
		if (!getPreferences().treeToggle) return
		for (const record of records) {
			const target = record.target.nodeType === 1 ? record.target : record.target.parentElement
			if (!target) continue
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
				if (row && starts.get(row) === startTime(row)) {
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
		schedule()
	})
	observer.observe(doc, { childList: true, subtree: true, attributes: true, attributeFilter: ['datetime', 'data-message-streaming'] })
	doc.addEventListener('click', onClick, true)

	function refresh() {
		style.textContent = getPreferences().treeToggle ? treeToggleStyles + toolTreeStyles : ''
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
			doc.removeEventListener('click', onClick, true)
			if (frameId !== null) win.cancelAnimationFrame(frameId)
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
// Hermes 1.0 folds a finished turn's thoughts, narration and calls under one "Worked for" line above its answer. The line sits in the turn's response group, outside any message content, and its open state is a persisted `turn-work:` disclosure in the same store, so the same before/after reads tell a choice from a default.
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
		const { expandWorkedFor, expandToolCalls, foldFileEdits } = getPreferences()
		const summary = owner.matches(workSummary)
		const group = !summary && owner.matches('[data-tool-group]')
		// Mutations queue every owner while any default is on; one whose default is off, or an ordinary row, costs no lookup.
		if (!(summary ? expandWorkedFor : group ? expandToolCalls : foldFileEdits && owner.matches('[data-file-edit]'))) return
		if (!inChat(owner) || owner.closest('[inert], [aria-hidden="true"]')) return
		const button = toggleFor(owner)
		if (!button || button.disabled) return
		if (summary || group) setDefault(owner, button, true)
		// The edit marker exists only while open; wait for an actual diff so errors stay readable.
		else if (owner.querySelector('[data-slot="file-diff-panel"]')) setDefault(owner, button, false)
	}

	// Only enabled defaults are searched for; with all off nothing is, while manual clicks are still tracked below.
	function ownerQuery() {
		const { expandWorkedFor, expandToolCalls, foldFileEdits } = getPreferences()
		return [expandWorkedFor && workSummary, expandToolCalls && `${scope} [data-tool-group]`, foldFileEdits && `${scope} [data-tool-row]`].filter(Boolean).join(', ')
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
const ignoredSelector = '[data-tool-row], [data-tool-group], [data-slot^="aui_thinking"], [data-slot="aui_reasoning-text"]'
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
		const surface = el?.closest('[data-chat-surface]')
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
		// Disposal, or the chat switching away during an await, ends the resync without dispatching or reporting.
		const current = () => !disposed && sessionOf(surface) === id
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
				if (manual) notify({ kind: 'success', message: 'Chat resynced from the server.' })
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
			const surface = el?.closest('[data-chat-surface]')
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

	// Background-process and subagent results wait in the queue as automatic turns while a turn runs. Desktop stores them as server rows offering no edit or steer (`serverControls` empty) and carrying the gateway's bracketed notice ("[IMPORTANT: Background process …", "[ASYNC DELEGATION …"). Every other entry is a prompt; one with attachments offers no controls either, so the text decides.
	const isPrompt = entry => !entry?.serverStatus || entry.serverControls?.length > 0 || !String(entry.text ?? '').trimStart().startsWith('[')
	// Retain comparison text only for queues still in Desktop's store, not every session ever opened in this window.
	const examinedQueues = new Map()
	const queueStore = storageReader(win, queueStoreKey, '{}', value => {
		const store = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
		for (const key of examinedQueues.keys()) if (!store[key]?.length) examinedQueues.delete(key)
		return store
	})
	let examining = null

	// The session key Desktop gives this composer's queue, when the DOM names it: a split tile's anchor, else the primary chat's route. After a compression Desktop keys the queue by the lineage root instead, which the DOM does not name.
	function ownQueueKey(button) {
		const anchor = button.closest('[data-chat-surface]')?.dataset.sessionAnchor
		if (anchor?.startsWith('session-tile:')) return anchor.slice('session-tile:'.length) || null
		if (anchor !== 'workspace') return null
		const path = win.location.hash.replace(/^#/, '').split(/[?#]/)[0]
		try { return path.length > 1 ? decodeURIComponent(path.slice(1)) : null } catch { return null }
	}

	// The rows render only in an open list, but Desktop stores every composer's queue under the session key that also scopes its drawer. Without the composer's own key, the header's count keeps queues of that length, a folded drawer's key is among Hermes's folded ones, and a queue whose stored text just changed is the one the header reports. Returns the prompts' text, null without prompts, or undefined when no stored queue matches (storage denied or out of step).
	function queuedPrompts(button, header) {
		const store = queueStore()
		examining ??= new Map()
		const own = ownQueueKey(button)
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
		const prompts = keys.flatMap(key => store[key].filter(isPrompt).map(entry => String(entry.displayText ?? entry.text ?? '')))
		return prompts.length ? JSON.stringify(prompts) : null
	}

	function flush() {
		if (disposed) return
		restoreChoices()
		for (const button of candidates) {
			if (!button.isConnected || button.disabled || button.closest('[inert], [aria-hidden="true"]')) continue
			const preferences = getPreferences()
			const queue = queuedSection(button)
			const previous = queues.get(button)
			if (queue) {
				const text = queue.textContent
				if (!preferences.expandQueuedPrompts) { queues.set(button, { queue, text, expand: false }); continue }
				// Header text changes with the queue count/status, without parsing a translated label.
				const fresh = previous?.queue !== queue || !previous.expand
				let prompts = fresh ? null : previous.prompts
				if (fresh || previous.text !== text) {
					const before = prompts
					// An unmatched queue keeps the plain behavior: every change reveals it.
					const found = queuedPrompts(button, text)
					prompts = found === undefined ? `unmatched:${text}` : found
					if (prompts && prompts !== before) {
						if (button.getAttribute('aria-expanded') === 'false') { queueOpened.add(button); click(button) }
						if (queue.getAttribute('aria-expanded') === 'false') click(queue)
					}
				}
				queues.set(button, { queue, text, expand: true, prompts })
				if (prompts) continue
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

	function refresh() {
		if (discovering()) {
			const docks = new Set()
			queueTree(doc, docks)
			queueDocks(docks)
		} else {
			// Nothing is tracked while both are off: forget queue snapshots so that re-enabling treats current queues as changed.
			queues = new WeakMap()
		}
		flush()
	}
	function navigate() {
		if (navigationFrame !== null) return
		navigationFrame = win.requestAnimationFrame(() => {
			navigationFrame = null
			initialized = new WeakSet()
			queues = new WeakMap()
			queueOpened = new WeakSet()
			refresh()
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
	description: 'Full-width previews, foldable tool-call trees split by batch, “Worked for”/tool/edit defaults, independent queue, prompt-text, and status-stack preferences, and resync of duplicated chat messages.',
	version: '0.15.0',
	register(ctx) {
		let preferences = readPreferences(ctx.storage)
		const getPreferences = () => preferences
		const styles = installWidePreviews(document, getPreferences)
		ctx.onDispose(styles.dispose)
		const tools = installToolDefaults(document, getPreferences)
		ctx.onDispose(tools.dispose)
		const status = installStatusDefaults(document, getPreferences, ctx.storage)
		ctx.onDispose(status.dispose)
		const prompts = installPromptTextDefaults(document, getPreferences)
		ctx.onDispose(prompts.dispose)
		const tree = installToolTrees(document, getPreferences, ctx.storage)
		ctx.onDispose(tree.dispose)
		const chats = chatStore()
		const remember = () => rememberChat(chats?.get?.())
		remember()
		window.addEventListener('hashchange', remember)
		ctx.onDispose(() => window.removeEventListener('hashchange', remember))
		// A focus change can resolve a mounted tile's owner without changing its rows.
		for (const store of [chats, host.state.profile, host.state.connectionId]) {
			if (store?.listen) ctx.onDispose(store.listen((...args) => {
				if (store === chats) rememberChat(args[0])
				status.navigate(...args)
				tree.navigate()
			}))
		}
		if (host.onEvent) {
			const { focusedSessionId, focusedSessionOwner } = host.state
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
			if (key === 'expandWorkedFor' || key === 'expandToolCalls' || key === 'foldFileEdits') tools.refresh()
			if (key === 'autoResync') duplicates?.refresh()
			if (key === 'foldStatusStack' || key === 'expandQueuedPrompts') status.refresh()
			if (key === 'tallerPromptEditor' || key === 'expandQueuedPromptText') prompts.refresh()
			if (key === 'treeToggle' || key === 'expandToolCalls') tree.refresh()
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
