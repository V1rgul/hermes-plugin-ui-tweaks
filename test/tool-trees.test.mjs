import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { before, after, test } from 'node:test'
import { activatePlugin, countSearches } from './plugin-host.mjs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const source = await readFile(process.env.PLUGIN_SOURCE || new URL('../plugin.js', import.meta.url), 'utf8')
let browser
before(async () => { browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}) }) })
after(async () => { await browser?.close() })

// Start times as Desktop renders them: every call of one stored model reply carries that reply's time.
const T1 = '2026-12-09T10:00:01.000Z'
const T2 = '2026-12-09T10:00:02.000Z'
const T3 = '2026-12-09T10:00:03.000Z'
const T4 = '2026-12-09T10:00:04.000Z'

// A call row as the inspected Hermes 1.0 `ToolEntry` draws it: a header line whose trailing time holds start and end, then the result while open.
function row(id, start, open = false) {
	const time = start ? `<span class="trailing"><span data-slot="timeline-timestamp"><time datetime="${start}">start</time> → <time datetime="${start.replace('.000Z', '.500Z')}">end</time></span></span>` : ''
	return `<div id="${id}" class="row${open ? ' open' : ''}" data-slot="tool-block" data-conversation-scaffold data-tool-row ${open ? 'data-tool-open' : ''}><div class="${open ? 'open-head' : ''}"><div class="disclosure" data-slot="disclosure-row"><button type="button" aria-expanded="${open}" data-slot="disclosure-row-toggle"><span data-slot="tool-glyph"></span><span data-slot="tool-title">Call ${id}</span></button>${time}</div></div>${open ? '<div class="result"><pre>Invented output</pre></div>' : ''}</div>`
}
// A chat list has no summary line in Hermes 1.0: its rows sit in the drawer body, always open.
function list(id, rows) {
	return `<div id="${id}" class="group" data-slot="tool-block" data-tool-group data-tool-group-open data-tool-count="${rows.length}"><div data-slot="tool-drawer-body"><div data-slot="tool-drawer-inner"><div class="steps" data-tool-steps>${rows.join('')}</div></div></div></div>`
}
function turn({ times = true, streaming = false } = {}) {
	const at = value => times ? value : null
	return `<div data-slot="aui_response-group"><div data-slot="aui_turn-work-summary">Worked for 5s</div><div data-slot="aui_assistant-message-root">
		<div id="content" data-slot="aui_assistant-message-content">
			${list('list', [row('a1', at(T1)), row('a2', at(T1)), row('s1', at(T2)), row('c1', at(T3))])}
			<span class="hidden" data-slot="aui_work-folded-message"></span>
			${row('card', at(T3), true)}
			<div class="thinking" data-slot="aui_thinking-disclosure">Thought</div>
			${list('after', [row('d1', at(T4)), row('d2', at(T4))])}
			<div class="aui-md"><p>Invented answer.</p></div>
		</div>
		<span id="marker" class="hidden" data-slot="aui_message-streaming-marker" ${streaming ? 'data-message-streaming="true"' : ''}></span>
	</div></div>`
}
// Geometry fixture of the inspected Hermes 1.0 markup with the redesigned shell's measured sizes (a 1.05rem conversation line, its own size for closed list rows, 1rem glyphs in a flex header), not a native Desktop build.
const fixtureHtml = options => `<!doctype html><html data-shell="portal"><head><style>
	:root { --tool-row-gap: 2px; --scaffold-block-gap: 8px; --conversation-tool-font-size: 11px; --conversation-line-height: 16.8px; }
	body { margin: 0; padding: 16px; font: 14px system-ui; }
	.hidden { display: none; }
	#content > * + * { margin-top: var(--scaffold-block-gap); }
	.group, .steps { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--tool-row-gap); min-width: 0; }
	[data-tool-row] { min-width: 0; max-width: 100%; overflow: hidden; font-size: var(--conversation-tool-font-size); }
	:root[data-shell='portal'] [data-slot='aui_thread-content'] [data-tool-group]:not([data-tool-summarized]) [data-tool-row]:not([data-tool-open]) { --conversation-tool-font-size: 12px; --conversation-line-height: 16px; }
	.open { border: 1px solid #999; border-radius: 5px; }
	.open-head { padding: 6px 8px; border-bottom: 1px solid #999; }
	.disclosure { position: relative; display: flex; }
	button { display: block; border: 0; padding: 0; font: inherit; line-height: var(--conversation-line-height); background: transparent; color: inherit; text-align: start; }
	[data-slot='disclosure-row-toggle'] { display: flex; align-items: center; gap: 4px; }
	[data-slot='tool-glyph'] { flex: none; width: 14px; height: 14px; }
	:root[data-shell='portal'] [data-slot='aui_thread-content'] [data-tool-row] [data-slot='tool-glyph'] { width: 1rem; height: 1rem; }
	.trailing { margin-inline-start: auto; line-height: var(--conversation-line-height); }
	.aui-md { margin: 0; }
</style></head><body><div data-slot="aui_thread-content">${turn(options)}</div></body></html>`

async function fixture({ expandToolCalls = true, treeToggle = true, choices, ...options } = {}) {
	const page = await browser.newPage({ viewport: { width: 900, height: 900 } })
	await page.route('https://fixture.invalid/**', route => route.fulfill({ contentType: 'text/html', body: fixtureHtml(options) }))
	await page.goto('https://fixture.invalid/')
	await page.evaluate(({ expandToolCalls, treeToggle, choices }) => {
		localStorage.setItem('hermes.plugin.hermes-wide-previews.preferences', JSON.stringify({ expandToolCalls, treeToggle, foldFileEdits: false }))
		if (choices) localStorage.setItem('hermes.plugin.hermes-wide-previews.treeChoices', JSON.stringify(choices))
	}, { expandToolCalls, treeToggle, choices })
	return page
}

const ids = ['a1', 'a2', 's1', 'c1', 'card', 'd1', 'd2']
async function marks(page) {
	await page.evaluate(() => new Promise(requestAnimationFrame))
	return page.evaluate(ids => Object.fromEntries(ids.map(id => {
		const el = document.getElementById(id)
		return [id, (el.dataset.hermesTree || '-') + ('hermesTreeFolded' in el.dataset ? '+folded' : '')]
	})), ids)
}

test('a finished turn hangs each batch of calls from its own tree, across a list and the card after it, and a thought ends the run', async () => {
	const page = await fixture()
	try {
		await activatePlugin(page, source)
		assert.deepEqual(await marks(page), { a1: 'first', a2: 'last', s1: '-', c1: 'first', card: 'last', d1: 'first', d2: 'last' }, 'equal start times must form one tree; a single call stays a plain row')
		const heads = await page.evaluate(() => Array.from(document.querySelectorAll('[data-hermes-tree-head]'), head => [head.parentElement.id, head.querySelector('button').textContent, head.querySelector('button').getAttribute('aria-expanded')]))
		assert.deepEqual(heads, [['a1', '2 tool calls', 'true'], ['c1', '2 tool calls', 'true'], ['d1', '2 tool calls', 'true']])
		assert.ok(await page.evaluate(() => document.querySelector('#a1 > :first-child').matches('div:not([data-hermes-tree-head])')), 'the native header must stay the row’s first child')
	} finally { await page.close() }
})

test('a running turn without a live trace uses adjacency, then splits into batches once it settles', async () => {
	const page = await fixture({ streaming: true })
	try {
		await activatePlugin(page, source)
		assert.deepEqual(await marks(page), { a1: 'first', a2: 'middle', s1: 'middle', c1: 'middle', card: 'last', d1: 'first', d2: 'last' }, 'live start times are per call, so adjacency decides')
		await page.evaluate(() => document.querySelector('#marker').removeAttribute('data-message-streaming'))
		assert.deepEqual(await marks(page), { a1: 'first', a2: 'last', s1: '-', c1: 'first', card: 'last', d1: 'first', d2: 'last' }, 'settling must regroup by batch without a remount')
	} finally { await page.close() }
})

async function liveFixture({ ambiguous = false, collision = false, tile = false, split = false, profile = 'default' } = {}) {
	const page = await fixture({ streaming: true })
	await page.evaluate(({ tile, split, profile }) => {
		const surface = document.querySelector('[data-slot="aui_thread-content"]')
		surface.dataset.chatSurface = ''
		surface.dataset.sessionAnchor = tile ? 'session-tile:stored' : 'workspace'
		const listeners = new Map()
		const route = { connectionId: 'local', profile }
		const atom = value => {
			const subscribers = new Set()
			return {
				get: () => value,
				listen(fn) { subscribers.add(fn); return () => subscribers.delete(fn) },
				set(next) { const before = value; value = next; for (const fn of subscribers) fn(value, before) }
			}
		}
		window.pluginHost = {
			state: { activeSessionId: atom(tile ? 'main' : 'chat'), connectionId: atom(route.connectionId), profile: atom(route.profile), focusedStoredSessionId: atom(tile ? 'main' : 'stored'), focusedSessionId: atom(tile ? 'main' : 'chat'), focusedSessionOwner: atom(route) },
			onEvent(type, fn) { listeners.set(type, fn); return () => listeners.delete(type) }
		}
		if (split) window.pluginHost.state.gatewayProfile = atom('default')
		let seq = 0
		window.emit = (type, payload = {}, extra = {}) => {
			const event = { type, payload, ...route, session_id: 'chat', admission_id: 'turn', seq: ++seq, ...extra }
			listeners.get(type)?.(event)
			listeners.get('*')?.(event)
		}
		window.listenerCount = () => listeners.size
	}, { tile, split, profile })
	await activatePlugin(page, source)
	await page.evaluate(async ({ ambiguous, collision }) => {
		const now = Date.now
		let clock = Date.parse('2026-12-09T10:00:00Z')
		Date.now = () => clock
		async function call(id, delay) {
			if (!collision) clock += delay
			window.emit('tool.start', { tool_id: id })
			if (id === 'a1') clock++ // Desktop reads the clock after the plugin listener.
			document.querySelector(`#${id} time`).dateTime = new Date(clock).toISOString()
			await Promise.resolve()
		}
		try {
			window.emit('message.start')
			window.emit('agent.step', { iteration: 1 })
			await call('a1', 1)
			window.emit('agent.step', { iteration: 2 }, { session_id: 'other' })
			window.emit('agent.step', { iteration: 2 }, { connectionId: 'other' })
			window.emit('agent.step', { iteration: 2 }, { profile: 'other' })
			window.emit('agent.step', { iteration: 2 }, { admission_id: 'old' })
			window.emit('message.start', {}, { admission_id: 'old', seq: 1 })
			await call('a2', 1461)
			if (ambiguous) {
				clock += 79
				window.emit('tool.start', { tool_id: 'hidden' })
				await Promise.resolve()
			}
			// The step and preceding tool share a millisecond; the event order decides.
			window.emit('agent.step', { iteration: 2 })
			await call('s1', ambiguous ? 0 : 79)
			window.emit('agent.step', { iteration: 3 })
			await call('c1', 1)
			await call('card', 0)
			await call('d1', 4)
			await call('d2', 4)
		} finally { Date.now = now }
	}, { ambiguous, collision })
	return page
}

test('live batches follow model steps across delays, identical clocks, intervening sessions and separate cards', async () => {
	const page = await liveFixture()
	try {
		const expected = { a1: 'first', a2: 'last', s1: '-', c1: 'first', card: 'last', d1: 'first', d2: 'last' }
		assert.deepEqual(await marks(page), expected)
		await page.locator('#a1 [data-hermes-tree-head] button').click()
		assert.deepEqual(await marks(page), { ...expected, a1: 'first+folded', a2: 'last+folded' })
		await page.evaluate(() => window.disposePlugin())
		assert.equal(await page.evaluate(() => window.listenerCount()), 0)
	} finally { await page.close() }
})

test('a different profile gaining tile focus does not merge live batches in the primary chat', async () => {
	const page = await liveFixture({ split: true, profile: 'research' })
	try {
		assert.equal((await marks(page)).s1, '-')
		await page.evaluate(() => {
			const state = window.pluginHost.state
			state.focusedStoredSessionId.set('tile')
			state.focusedSessionId.set('tile-runtime')
			state.focusedSessionOwner.set({ connectionId: 'local', profile: 'work' })
			state.profile.set('work')
		})
		assert.equal((await marks(page)).a2, 'last', 'the primary still uses its own trace in All Profiles')
		await page.evaluate(() => window.pluginHost.state.gatewayProfile.set('other'))
		assert.equal((await marks(page)).a2, 'middle', 'changing the gateway alone invalidates that match')
	} finally { await page.close() }
})

test('a complete ordered trace disambiguates equal starts on opposite sides of a step', async () => {
	const page = await liveFixture({ collision: true })
	try {
		assert.deepEqual(await marks(page), { a1: 'first', a2: 'last', s1: '-', c1: 'first', card: 'last', d1: 'first', d2: 'last' })
		await page.locator('#a1 [data-hermes-tree-head] button').click()
		const folded = await marks(page)
		assert.equal(folded.a1, 'first+folded')
		assert.equal(folded.c1, 'first', 'folding one step must leave a simultaneous step open')
	} finally { await page.close() }
})

test('a background continuation leaves the earlier stored batches in its response group intact', async () => {
	const page = await fixture()
	try {
		await activatePlugin(page, source)
		const stored = await marks(page)
		await page.evaluate(() => {
			const group = document.querySelector('[data-slot="aui_response-group"]')
			group.insertAdjacentHTML('beforeend', '<div data-slot="aui_assistant-message-root"><div data-slot="aui_assistant-message-content">Background result</div><span data-slot="aui_message-streaming-marker"></span></div>')
			group.lastElementChild.lastElementChild.dataset.messageStreaming = 'true'
		})
		assert.deepEqual(await marks(page), stored)
	} finally { await page.close() }
})

test('interim commentary seals a bubble without dissolving its live batches', async () => {
	const page = await liveFixture()
	try {
		const before = await marks(page)
		assert.equal(before.a2, 'last')
		await page.evaluate(() => document.querySelector('#marker').removeAttribute('data-message-streaming'))
		assert.deepEqual(await marks(page), before, 'a pause between bubbles is not settlement')
		await page.evaluate(() => {
			const marker = document.querySelector('#marker')
			marker.closest('[data-slot="aui_response-group"]').insertAdjacentHTML('beforeend', '<div data-slot="aui_assistant-message-root"><div data-slot="aui_assistant-message-content">More work</div><span data-slot="aui_message-streaming-marker" data-message-streaming="true"></span></div>')
		})
		assert.deepEqual(await marks(page), before)
		await page.evaluate(() => {
			window.emit('message.complete')
			document.querySelector('[data-message-streaming]').removeAttribute('data-message-streaming')
		})
		assert.equal((await marks(page)).a1, '-', 'distinct historical starts must take over at settlement')
	} finally { await page.close() }
})

test('focusing a tile and resolving its owner regroup mounted rows without a new tool event', async () => {
	const page = await liveFixture({ tile: true })
	try {
		assert.equal((await marks(page)).s1, 'middle')
		await page.evaluate(() => {
			const state = window.pluginHost.state
			state.focusedSessionOwner.set(null)
			state.focusedStoredSessionId.set('stored')
			state.focusedSessionId.set('chat')
		})
		assert.equal((await marks(page)).s1, 'middle')
		await page.evaluate(() => window.pluginHost.state.focusedSessionOwner.set({ connectionId: 'local', profile: 'default' }))
		assert.equal((await marks(page)).s1, '-')
	} finally { await page.close() }
})

test('a hidden call sharing a timestamp with another step cannot claim its row', async () => {
	const page = await liveFixture({ ambiguous: true })
	try {
		assert.equal((await marks(page)).s1, 'middle', 'the ambiguous run falls back to adjacency rather than ending a tree on the wrong call')
	} finally { await page.close() }
})

test('a replay gap invalidates the live trace rather than applying stale steps to a remount', async () => {
	const page = await liveFixture()
	try {
		assert.equal((await marks(page)).s1, '-')
		await page.evaluate(() => {
			window.emit('session.replay_gap', {}, { admission_id: undefined })
			const list = document.querySelector('#list')
			list.replaceWith(list.cloneNode(true))
		})
		assert.equal((await marks(page)).s1, 'middle')
	} finally { await page.close() }
})

test('without timestamps calls are grouped by adjacency, and stored times arriving later split them by batch', async () => {
	const page = await fixture({ times: true })
	try {
		// Desktop replaces a live call's own start with its reply's stored time when the finished turn's history arrives; start from per-call times.
		await page.evaluate(() => document.querySelectorAll('[data-tool-row] time:first-child').forEach((time, index) => time.setAttribute('datetime', `2026-12-09T10:00:00.${String(index * 10).padStart(3, '0')}Z`)))
		await activatePlugin(page, source)
		assert.deepEqual(await marks(page), { a1: '-', a2: '-', s1: '-', c1: '-', card: '-', d1: '-', d2: '-' }, 'distinct start times in a settled turn are single-call batches')
		await page.evaluate(({ T1, T3 }) => {
			for (const id of ['a1', 'a2']) document.querySelector(`#${id} time`).setAttribute('datetime', T1)
			for (const id of ['c1', 'card']) document.querySelector(`#${id} time`).setAttribute('datetime', T3)
		}, { T1, T3 })
		const updated = await marks(page)
		assert.deepEqual([updated.a1, updated.a2, updated.c1, updated.card], ['first', 'last', 'first', 'last'], 'a changed start time must regroup')
	} finally { await page.close() }
	const untimed = await fixture({ times: false })
	try {
		await activatePlugin(untimed, source)
		assert.deepEqual(await marks(untimed), { a1: 'first', a2: 'middle', s1: 'middle', c1: 'middle', card: 'last', d1: 'first', d2: 'last' })
	} finally { await untimed.close() }
})

async function geometry(page, ids) {
	return page.evaluate(ids => {
		const px = value => parseFloat(value)
		return ids.map(id => {
			const row = document.getElementById(id)
			const rect = row.getBoundingClientRect()
			const head = row.querySelector(':scope > div:first-child')
			const before = getComputedStyle(row, '::before')
			const after = getComputedStyle(row, '::after')
			const button = row.querySelector(':scope > [data-hermes-tree-head] > button')
			let box = null
			if (button) {
				const at = button.getBoundingClientRect()
				const style = getComputedStyle(button, '::before')
				box = { left: at.left + px(style.left), top: at.top + px(style.top), width: px(style.width), height: px(style.height) }
				box.center = { x: box.left + box.width / 2, y: box.top + box.height / 2 }
				const hit = document.elementFromPoint(box.center.x, box.center.y)
				box.hit = button.contains(hit)
			}
			const native = row.querySelector('[data-slot="disclosure-row-toggle"]')
			const nativeAt = native.getBoundingClientRect()
			const title = native.querySelector('[data-slot="tool-title"]')
			return {
				id, top: rect.top, bottom: rect.bottom, left: rect.left,
				indent: head.getBoundingClientRect().left - rect.left,
				railX: rect.left + px(before.left) + 0.5,
				railTop: rect.top + px(before.top), railBottom: rect.top + px(before.top) + px(before.height),
				branch: rect.top + px(after.top), branchStart: rect.left + px(after.left), stroke: before.borderInlineStartWidth, branchStroke: after.borderBlockStartWidth,
				pointerEvents: before.pointerEvents,
				lineMiddle: nativeAt.top + nativeAt.height / 2,
				font: getComputedStyle(title).fontSize,
				nativeHit: native.contains(document.elementFromPoint(nativeAt.left + 2, nativeAt.top + nativeAt.height / 2)),
				box
			}
		})
	}, ids)
}

test('a tree’s rail starts at its box, runs gapless across the list and the card, and ends in an L on the last call’s line', async () => {
	const page = await fixture()
	try {
		await activatePlugin(page, source)
		const [c1, card] = await geometry(page, ['c1', 'card'])
		assert.equal(c1.indent, 16, 'calls must be indented one level')
		assert.ok(c1.box.hit, 'the box must be the plugin’s own button')
		assert.ok(c1.nativeHit, 'the box must not cover the call’s own toggle')
		assert.equal(c1.box.center.x, c1.railX, 'the box must sit on the rail')
		assert.equal(c1.box.center.y, c1.branch, 'the box must sit level with the first call’s branch')
		assert.equal(c1.branch, c1.lineMiddle, 'the branch must meet the call’s line')
		assert.equal(c1.railTop, c1.box.top + c1.box.height, 'the rail must start at the box')
		assert.equal(c1.branchStart, c1.box.left + c1.box.width, 'the first branch must start at the box')
		assert.equal(c1.railBottom, c1.bottom, 'the rail must reach the end of the first call')
		assert.equal(card.top, c1.bottom, 'the card after the list must touch it')
		assert.equal(card.railTop, card.top, 'the rail must continue into the card without a gap')
		assert.equal(card.railBottom, card.branch, 'the last call must end in an L')
		assert.equal(card.branch, card.lineMiddle, 'an opened card’s branch must meet its header line, below its padding')
		for (const line of [c1, card]) {
			assert.equal(line.stroke, '1px')
			assert.equal(line.branchStroke, '1px')
			assert.equal(line.pointerEvents, 'none', 'connectors must not intercept native controls')
		}
		const [a1, a2] = await geometry(page, ['a1', 'a2'])
		assert.equal(a2.top, a1.bottom, 'calls in a list must touch')
		assert.equal(a1.font, '10px', 'list rows must run one step smaller even where the shell sizes them itself')
		assert.equal(card.font, a1.font, 'a card must match the list rows beside it')
		await page.evaluate(() => { document.documentElement.dir = 'rtl' })
		const [rtl] = await geometry(page, ['c1'])
		assert.equal(rtl.box.center.x, rtl.railX, 'RTL boxes must sit on the mirrored rail')
		assert.ok(rtl.box.hit)
	} finally { await page.close() }
})

test('the box folds its tree into one labelled line and back, and the choice survives remounts and reloads', async () => {
	const page = await fixture()
	try {
		await activatePlugin(page, source)
		const box = page.locator('#c1 > [data-hermes-tree-head] > button')
		await box.click()
		assert.deepEqual(await marks(page), { a1: 'first', a2: 'last', s1: '-', c1: 'first+folded', card: 'last+folded', d1: 'first', d2: 'last' }, 'only the clicked tree folds')
		const folded = await page.evaluate(() => ({
			card: document.querySelector('#card').getClientRects().length,
			native: getComputedStyle(document.querySelector('#c1 > div:first-child')).visibility,
			height: document.querySelector('#c1').getBoundingClientRect().height,
			call: document.querySelector('#a1').getBoundingClientRect().height,
			label: document.querySelector('#c1 [data-hermes-tree-head] button').getBoundingClientRect().width
		}))
		assert.equal(folded.card, 0, 'the other calls must be hidden')
		assert.equal(folded.native, 'hidden', 'the first call’s own line must give way to the tree’s line')
		assert.equal(folded.height, folded.call, 'a folded tree must take one line as tall as a call')
		assert.ok(folded.label > 50, 'the folded line must show its label')
		const named = page.getByRole('button', { name: '2 tool calls', expanded: false })
		assert.equal(await named.count(), 1, 'the folded tree must be one named, collapsed button')
		const [line] = await geometry(page, ['c1'])
		assert.ok(line.box.hit, 'the plus box must reopen the tree')
		// A remount (closing and reopening "Worked for") renders every row afresh.
		await page.evaluate(html => { document.querySelector('[data-slot="aui_thread-content"]').innerHTML = html }, turn())
		assert.equal((await marks(page)).c1, 'first+folded', 'a remounted tree must keep its fold')
		await page.reload()
		await activatePlugin(page, source)
		assert.equal((await marks(page)).c1, 'first+folded', 'a reloaded tree must keep its fold')
		await page.locator('#c1 > [data-hermes-tree-head] > button').press('Enter')
		assert.equal((await marks(page)).c1, 'first', 'the keyboard must reopen it')
		assert.equal(await page.evaluate(() => document.querySelector('#card').getClientRects().length > 0), true)
	} finally { await page.close() }
})

test('trees start folded when lists are not expanded by default, and a saved choice wins over the default', async () => {
	const page = await fixture({ expandToolCalls: false, choices: { [`batch:${T4}`]: true } })
	try {
		await activatePlugin(page, source)
		const folded = await marks(page)
		assert.deepEqual([folded.a1, folded.c1, folded.d1], ['first+folded', 'first+folded', 'first'])
	} finally { await page.close() }
})

test('switching trees off restores the native rows, switching on brings them back, and disposal leaves nothing behind', async () => {
	const page = await fixture()
	try {
		await activatePlugin(page, source)
		await page.evaluate(() => window.mountPluginSettings())
		const choices = page.getByRole('group', { name: 'Tool call layout' })
		await choices.getByRole('radio', { name: 'Off' }).click()
		assert.deepEqual(await marks(page), { a1: '-', a2: '-', s1: '-', c1: '-', card: '-', d1: '-', d2: '-' })
		const off = await page.evaluate(() => ({ heads: document.querySelectorAll('[data-hermes-tree-head]').length, indent: document.querySelector('#a1 > div').getBoundingClientRect().left - document.querySelector('#a1').getBoundingClientRect().left, rail: getComputedStyle(document.querySelector('#a1'), '::before').content }))
		assert.deepEqual(off, { heads: 0, indent: 0, rail: 'none' })
		await choices.getByRole('radio', { name: 'Tree' }).click()
		assert.equal((await marks(page)).a1, 'first')
		await page.evaluate(() => window.disposePlugin())
		assert.deepEqual(await page.evaluate(() => ({ heads: document.querySelectorAll('[data-hermes-tree-head]').length, marked: document.querySelectorAll('[data-hermes-tree]').length, style: document.querySelectorAll('style[data-hermes-tree-toggle]').length })), { heads: 0, marked: 0, style: 0 })
	} finally { await page.close() }
})

// A host fixture with the SDK verbs the row uses: config read, the focused chat atom, navigation and the composer draft surface.
async function timestampsHost(page, { config = false, draft = '', composer = true } = {}) {
	await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://fixture.invalid' })
	await page.evaluate(({ config, draft, composer }) => {
		window.calls = []
		let focused = 'chat-1'
		const listeners = new Set()
		history.replaceState(null, '', '#/chat-1?profile=work')
		window.focusChat = id => { focused = id; for (const listener of listeners) listener(id) }
		window.pluginHost = {
			state: { profile: { get: () => 'work' }, focusedStoredSessionId: { get: () => focused, listen: listener => { listeners.add(listener); return () => listeners.delete(listener) } } },
			request: async (method, params) => {
				if (method !== 'config.get' || params.key !== 'full') throw new Error(`unexpected ${method}`)
				return { config: { display: { timestamps: config } } }
			},
			navigate: path => { window.calls.push(['navigate', path]) },
			newChat: async () => { window.calls.push(['newChat']) },
			composer: composer ? {
				getDraft: async id => { window.calls.push(['getDraft', id]); return id === 'new' ? '' : draft },
				setDraft: async (id, text) => { window.calls.push(['setDraft', id, text]); return true }
			} : undefined
		}
	}, { config, draft, composer })
}
const statusOf = page => page.locator('[data-hermes-timestamps-status]').getAttribute('data-hermes-timestamps-status')
async function openSettings(page, expected) {
	await page.evaluate(() => window.mountPluginSettings())
	await page.waitForFunction(expected => document.querySelector('[data-hermes-timestamps-status]')?.dataset.hermesTimestampsStatus === expected, expected)
}

test('layout changes keep a single saved choice per setting and only disclose Tree help while applicable', async () => {
	const page = await fixture({ times: false, treeToggle: false })
	try {
		await page.emulateMedia({ reducedMotion: 'reduce' })
		await timestampsHost(page)
		await activatePlugin(page, source)
		await page.evaluate(() => window.mountPluginSettings())
		const settings = page.getByRole('region', { name: 'Tool calls' })
		const layout = settings.getByRole('group', { name: 'Tool call layout' })
		const empty = settings.locator('[data-hermes-empty-switch]')
		const status = settings.locator('[data-hermes-timestamps-status]')
		const fold = settings.getByRole('switch', { name: 'Fold file diffs by default' })
		const expand = layout.getByRole('switch', { name: 'Expand trees by default' })
		const taller = settings.getByRole('switch', { name: 'Taller output and diff boxes' })
		await layout.getByRole('radio', { name: 'Off', checked: true }).waitFor()
		assert.equal(await empty.count(), 1)
		assert.equal(await fold.isChecked(), false)
		assert.equal(await status.count(), 0)
		await layout.getByRole('radio', { name: 'Off' }).press('ArrowUp')
		await page.getByRole('button', { name: 'Copy command' }).waitFor()
		assert.equal(await empty.count(), 0)
		await expand.click()
		await fold.click()
		await layout.getByRole('radio', { name: 'Ledger' }).check()
		assert.equal(await status.count(), 0)
		assert.equal(await page.locator('[data-hermes-timestamps-command]').count(), 0)
		assert.equal(await settings.getByRole('switch').count(), 1)
		assert.deepEqual(await empty.allTextContents(), ['', ''])
		assert.equal(await settings.getByText('Not used', { exact: true }).count(), 1)
		await taller.click()
		await page.evaluate(() => window.mountPluginSettings())
		await layout.getByRole('radio', { name: 'Tree' }).check()
		assert.equal(await expand.isChecked(), false)
		assert.equal(await fold.isChecked(), true)
		assert.equal(await taller.isChecked(), false)
		assert.equal(await settings.getByText('Built in', { exact: true }).count(), 1)
	} finally { await page.close() }
})

test('reversing a timestamp reveal starts from the visible height and releases the closing actions', async () => {
	const page = await fixture({ times: false })
	try {
		await timestampsHost(page)
		await activatePlugin(page, source)
		await openSettings(page, 'off')
		const box = page.locator('[data-hermes-timestamps-row]')
		const heights = await box.evaluate(async el => {
			// The second config read is in flight for the entire reversal.
			window.pluginHost.request = () => new Promise(resolve => { window.finishRead = resolve })
			const height = () => el.getBoundingClientRect().height
			const select = value => document.querySelector(`[data-hermes-layouts] input[value="${value}"]`).click()
			for (const animation of el.getAnimations()) animation.finish()
			const full = height()
			select('ledger')
			const closing = el.getAnimations().find(a => a.playState === 'running')
			closing.pause()
			closing.currentTime = closing.effect.getTiming().duration / 3
			const halfway = height()
			const inert = el.inert
			select('tree')
			const reversed = height()
			await new Promise(resolve => requestAnimationFrame(resolve))
			const opening = el.getAnimations()[0]
			if (opening) {
				opening.pause()
				opening.currentTime = opening.effect.getTiming().duration / 2
			}
			const next = height()
			window.finishRead({ config: { display: { timestamps: false } } })
			return { full, halfway, reversed, inert, next }
		})
		assert.ok(heights.inert && heights.halfway > 0 && heights.halfway < heights.full)
		assert.ok(Math.abs(heights.halfway - heights.reversed) < 1)
		assert.ok(heights.next > heights.reversed, `Reopening must grow while refreshing: ${JSON.stringify(heights)}`)
		await page.getByRole('radio', { name: 'Off' }).check()
		await box.waitFor({ state: 'detached', timeout: 3000 })
		assert.equal(await page.evaluate(() => window.pluginExports.drawnTimestamps.listeners.size), 0)
	} finally { await page.close() }
})

test('a clipboard completion from a previous Tree selection cannot mark the current command copied', async () => {
	const page = await fixture({ times: false })
	try {
		await timestampsHost(page)
		await activatePlugin(page, source)
		await openSettings(page, 'off')
		await page.evaluate(() => { navigator.clipboard.writeText = () => new Promise(resolve => { window.completeCopy = resolve }) })
		const copy = page.getByRole('button', { name: 'Copy command' })
		await copy.click()
		await page.getByRole('radio', { name: 'Ledger' }).check()
		await page.getByRole('radio', { name: 'Tree' }).check()
		await copy.waitFor()
		await page.evaluate(async () => {
			window.completeCopy()
			await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
		})
		assert.equal(await copy.count(), 1)
	} finally { await page.close() }
})

test('with timestamps off the row is orange, shows the profile’s config command in a selectable field that only its button copies, and prepares a prompt asking the agent to run it in the last chat', async () => {
	const page = await fixture({ times: false })
	try {
		await timestampsHost(page)
		await activatePlugin(page, source)
		await marks(page)
		// Settings has no focused chat; the row still knows the last one and its route.
		await page.evaluate(() => { window.focusChat(null); history.replaceState(null, '', '#/settings') })
		await openSettings(page, 'off')
		assert.equal(await page.locator('[data-hermes-timestamps-status]').evaluate(el => el.style.color.includes('warning')), true, 'off must read orange, a warning rather than an error')
		const field = page.getByRole('textbox', { name: 'Command to run on the Hermes host' })
		assert.equal(await field.inputValue(), 'hermes --profile work config set display.timestamps true')
		assert.equal(await field.getAttribute('readonly'), '', 'the command must not be editable')
		assert.equal(await page.getByText('Turn them on', { exact: true }).count(), 1, 'the field must be labelled Turn them on')
		assert.equal(await page.getByText(/config\.yaml/).count(), 0, 'no explanation line under the status')
		await page.evaluate(() => navigator.clipboard.writeText('untouched'))
		await field.evaluate(input => { input.focus(); input.setSelectionRange(0, 6) })
		assert.equal(await field.evaluate(input => input.value.slice(input.selectionStart, input.selectionEnd)), 'hermes', 'the command must be selectable')
		assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'untouched', 'selecting must not copy')
		await page.getByRole('button', { name: 'Copy command', exact: true }).click()
		await page.getByRole('button', { name: 'Copied', exact: true }).waitFor()
		assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'hermes --profile work config set display.timestamps true')
		await page.getByRole('button', { name: 'Prompt the agent to run it' }).click()
		await page.waitForFunction(() => window.calls.some(call => call[0] === 'setDraft'))
		assert.deepEqual(await page.evaluate(() => window.calls), [['navigate', '/chat-1?profile=work'], ['getDraft', 'chat-1'], ['setDraft', 'chat-1', 'Run `hermes --profile work config set display.timestamps true` on the Hermes host, then remind me to open a new chat.']], 'back to the last chat by its own route, with the prompt prepared and nothing sent')
		assert.equal(await page.getByRole('button', { name: /\/timestamps/ }).count(), 0, 'the row must not offer the window-only command')
	} finally { await page.close() }
})

test('a draft the user already typed is never replaced: the prompt goes to a new chat', async () => {
	const page = await fixture({ times: false })
	try {
		await timestampsHost(page, { draft: 'half-written prompt' })
		await activatePlugin(page, source)
		await marks(page)
		await openSettings(page, 'off')
		await page.getByRole('button', { name: 'Prompt the agent to run it' }).click()
		await page.waitForFunction(() => window.calls.some(call => call[0] === 'setDraft'))
		const calls = (await page.evaluate(() => window.calls)).slice(2)
		assert.deepEqual(calls.filter(([action]) => action !== 'getDraft').map(call => call.slice(0, 2)), [['navigate', '/'], ['setDraft', 'new']])
		assert.match(calls.at(-1)[2], /^Run `hermes --profile work config set display.timestamps true` on the Hermes host/)
	} finally { await page.close() }
})

test('timestamp setup leaves the current sessionless draft accessible instead of rotating it away', async () => {
	const page = await fixture({ times: false })
	try {
		await timestampsHost(page)
		await page.evaluate(() => {
			window.focusChat(null)
			history.replaceState(null, '', '#/settings')
			window.fresh = 'unsent first message'
			window.pluginHost.newChat = async () => { window.fresh = '' }
			window.pluginHost.composer.getDraft = async () => window.fresh
			window.pluginHost.composer.setDraft = async (_, text) => { window.fresh = text; return true }
			window.pluginHost.notify = notice => { window.notice = notice.message }
		})
		await activatePlugin(page, source)
		await openSettings(page, 'off')
		await page.getByRole('button', { name: 'Prompt the agent to run it' }).click()
		await page.waitForFunction(() => window.notice || window.fresh !== 'unsent first message')
		assert.equal(await page.evaluate(() => window.fresh), 'unsent first message')
		assert.match(await page.evaluate(() => window.notice), /copy/i)
	} finally { await page.close() }
})

test('timestamp setup preserves an image-only draft in the floating primary composer', async () => {
	const page = await fixture({ times: false })
	try {
		await timestampsHost(page)
		await page.evaluate(() => {
			window.focusChat(null)
			window.pluginHost.notify = notice => { window.notice = notice.message }
			document.body.insertAdjacentHTML('beforeend', '<div data-chat-surface data-session-anchor="workspace" data-composer-surface-id="primary"></div><div data-composer-owner="primary"><div data-slot="composer-attachments"><button data-slot="composer-attachment">image.png</button></div></div>')
		})
		await activatePlugin(page, source)
		await openSettings(page, 'off')
		await page.getByRole('button', { name: 'Prompt the agent to run it' }).click()
		await page.waitForFunction(() => window.notice || window.calls.some(([action]) => action === 'setDraft'))
		assert.deepEqual(await page.evaluate(() => window.calls.filter(([action]) => action === 'newChat' || action === 'setDraft')), [])
		assert.match(await page.evaluate(() => window.notice), /copy/i)
	} finally { await page.close() }
})

test('timestamp setup does not turn a pending quote into a reply to the wrong message', async () => {
	const page = await fixture({ times: false })
	try {
		await timestampsHost(page)
		await page.evaluate(() => {
			document.body.insertAdjacentHTML('beforeend', '<div data-chat-surface data-session-anchor="session-tile:chat-1" data-composer-surface-id="tile"></div><div data-composer-owner="tile"><div data-slot="composer-reply-bar">Original quote</div></div>')
		})
		await activatePlugin(page, source)
		await openSettings(page, 'off')
		await page.getByRole('button', { name: 'Prompt the agent to run it' }).click()
		await page.waitForFunction(() => window.calls.some(([action]) => action === 'setDraft'))
		assert.deepEqual(await page.evaluate(() => window.calls.filter(([action]) => action === 'setDraft').map(([, id]) => id)), ['new'])
	} finally { await page.close() }
})

test('timestamp setup leaves populated and cleared queue edits in place and rechecks after an asynchronous draft read', async () => {
	const page = await fixture({ times: false })
	try {
		await timestampsHost(page)
		await page.evaluate(() => {
			document.body.insertAdjacentHTML('beforeend', '<div data-chat-surface data-session-anchor="workspace" inert><div data-slot="composer-fade"></div></div>')
			const banners = window.banners = { queueEdit: { entryId: 'original' } }
			document.querySelector('[data-slot="composer-fade"]').__reactProps$fixture = { children: [{ props: banners }] }
			window.pluginHost.notify = notice => { window.notice = notice.message }
			window.pluginHost.composer.getDraft = async id => {
				if (id === 'new') return ''
				banners.queueEdit = { entryId: 'original' }
				return window.editText
			}
		})
		await activatePlugin(page, source)
		await openSettings(page, 'off')
		for (const [text, late] of [['unsaved change', false], ['', false], ['', true]]) {
			await page.evaluate(({ text, late }) => {
				window.calls.length = 0
				window.notice = null
				window.editText = text
				if (late) window.banners.queueEdit = null
			}, { text, late })
			await page.getByRole('button', { name: 'Prompt the agent to run it' }).click()
			await page.waitForFunction(() => window.notice || window.calls.some(([action]) => action === 'setDraft'))
			assert.deepEqual(await page.evaluate(() => window.calls), late ? [['navigate', '/chat-1?profile=work']] : [])
			assert.match(await page.evaluate(() => window.notice), /copy/i)
		}
	} finally { await page.close() }
})

test('a late composer with a restored draft is not overwritten by the timestamp prompt', async () => {
	const page = await fixture({ times: false })
	try {
		await timestampsHost(page)
		await page.evaluate(() => {
			let mounted = false
			window.drafts = { 'chat-1': 'restored while opening', new: '' }
			window.pluginHost.composer = {
				getDraft: async id => {
					if (mounted) return window.drafts[id]
					// No mounted editor or stashed text answered the first read. The editor mounts before the next request.
					mounted = true
					return null
				},
				setDraft: async (id, text) => { window.drafts[id] = text; return true }
			}
		})
		await activatePlugin(page, source)
		await openSettings(page, 'off')
		await page.getByRole('button', { name: 'Prompt the agent to run it' }).click()
		await page.waitForFunction(() => Object.values(window.drafts).some(text => text.startsWith('Run `hermes')))
		assert.equal(await page.evaluate(() => window.drafts['chat-1']), 'restored while opening')
		assert.match(await page.evaluate(() => window.drafts.new), /display\.timestamps true/)
	} finally { await page.close() }
})

test('a failed timestamp prompt write retries only while the new composer stays empty', async () => {
	const page = await fixture({ times: false })
	try {
		await timestampsHost(page, { draft: 'existing chat draft' })
		await page.evaluate(() => {
			const host = window.pluginHost
			host.notify = notice => { window.notice = notice.message }
			const read = host.composer.getDraft
			host.composer.getDraft = id => id === 'new' ? window.fresh || '' : read(id)
			host.composer.setDraft = async (id, text) => {
				if (window.fresh) { window.fresh = text; return true }
				window.fresh = 'typed before retry'
				return false
			}
		})
		await activatePlugin(page, source)
		await openSettings(page, 'off')
		await page.getByRole('button', { name: 'Prompt the agent to run it' }).click()
		await page.waitForFunction(() => window.notice || window.fresh?.startsWith('Run `hermes'))
		assert.equal(await page.evaluate(() => window.fresh), 'typed before retry')
		assert.match(await page.evaluate(() => window.notice), /copy/i)
	} finally { await page.close() }
})

test('timestamp help follows the gateway config, not a pinned draft, and matches Desktop’s boolean parser', async () => {
	const page = await fixture()
	try {
		await timestampsHost(page, { config: 'on' })
		await page.evaluate(() => {
			document.querySelector('[data-slot="aui_thread-content"]').remove()
			window.focusChat(null)
			window.pluginHost.state.gatewayProfile = { get: () => 'default' }
		})
		await activatePlugin(page, source)
		await page.evaluate(() => window.mountPluginSettings())
		await page.waitForFunction(() => document.querySelector('[data-hermes-timestamps-status]:not([data-hermes-timestamps-status="checking"])'))
		assert.equal(await statusOf(page), 'off')
		assert.equal(await page.locator('[data-hermes-timestamps-command]').inputValue(), 'hermes config set display.timestamps true')
	} finally { await page.close() }
})

test('timestamp help switches scoped routes and ignores the old gateway’s late answer', async () => {
	const page = await fixture()
	try {
		page.setDefaultTimeout(3000)
		await timestampsHost(page)
		await page.evaluate(() => {
			document.querySelector('[data-slot="aui_thread-content"]').remove()
			const host = window.pluginHost
			let profile = 'first'
			const listeners = new Set()
			host.state.gatewayProfile = { get: () => profile, listen(fn) { listeners.add(fn); return () => listeners.delete(fn) } }
			host.state.connectionId = { get: () => 'remote' }
			window.switchProfile = name => { profile = name; listeners.forEach(fn => fn(name)) }
			host.profileRoutes = async () => ['other', 'remote'].map(connectionId => ({ connectionId, profile, targetProfile: `backend-${profile}` }))
			host.requestProfile = async (route, method, params) => {
				window.calls.push([route.connectionId, route.profile, method, params.key])
				if (route.profile === 'first') await new Promise(resolve => { window.finishRead = resolve })
				return { config: { display: { timestamps: route.profile === 'first' } } }
			}
		})
		await activatePlugin(page, source)
		await page.evaluate(() => window.mountPluginSettings())
		await page.waitForFunction(() => window.finishRead !== undefined)
		await page.evaluate(() => window.switchProfile('second'))
		const field = page.locator('[data-hermes-timestamps-command]')
		await field.waitFor()
		await page.evaluate(() => window.finishRead())
		await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
		assert.equal(await statusOf(page), 'off')
		assert.equal(await field.inputValue(), 'hermes --profile backend-second config set display.timestamps true')
		assert.deepEqual(await page.evaluate(() => window.calls), [['remote', 'first', 'config.get', 'full'], ['remote', 'second', 'config.get', 'full']])
	} finally { await page.close() }
})

test('timestamps drawn in this window but off in config read green for this window, still offering to keep them', async () => {
	const page = await fixture()
	try {
		await timestampsHost(page)
		await activatePlugin(page, source)
		await marks(page)
		await openSettings(page, 'window')
		assert.equal(await page.locator('[data-hermes-timestamps-status]').evaluate(el => el.style.color.includes('success')), true, 'on for this window must read green')
		assert.match(await page.locator('[data-hermes-timestamps-status]').textContent(), /this window only/)
		assert.deepEqual(await page.getByRole('button').allTextContents().then(names => names.filter(name => /agent/.test(name))), ['Prompt the agent to run it'])
		assert.equal(await page.getByRole('button', { name: 'Copy command', exact: true }).count(), 1)
		assert.equal(await page.getByText('Keep them on', { exact: true }).count(), 1)
	} finally { await page.close() }
	const configured = await fixture()
	try {
		await timestampsHost(configured, { config: true })
		await activatePlugin(configured, source)
		await marks(configured)
		await openSettings(configured, 'on')
		assert.equal(await configured.locator('[data-hermes-timestamps-command]').count(), 0, 'nothing to run when configured')
		assert.equal(await configured.getByRole('button', { name: /agent|Copy/ }).count(), 0)
	} finally { await configured.close() }
})

test('the row says so when the chat cannot be typed into', async () => {
	const page = await fixture({ times: false })
	try {
		await timestampsHost(page, { composer: false })
		await activatePlugin(page, source)
		await marks(page)
		await openSettings(page, 'off')
		await page.getByRole('button', { name: 'Prompt the agent to run it' }).click()
		await page.getByRole('alert').filter({ hasText: 'copy the command instead' }).waitFor()
		assert.equal(await statusOf(page), 'off')
	} finally { await page.close() }
})

test('folds, result expansion and end-time ticks do not regroup the message; changed starts still do', async () => {
	const page = await fixture()
	try {
		await page.evaluate(countSearches)
		await activatePlugin(page, source)
		await marks(page)
		await page.evaluate(() => window.searches.reset())
		await page.locator('#a1 [data-hermes-tree-head] button').click()
		assert.equal((await marks(page)).a2, 'last+folded')
		assert.equal(await page.evaluate(() => window.searches('[data-tool-row]')), 0, 'a click touches its own tree only')
		await page.evaluate(() => {
			document.querySelector('#c1 time:last-child').dateTime = new Date().toISOString()
			document.querySelector('#c1').insertAdjacentHTML('beforeend', '<pre>Result</pre>')
			document.querySelector('#card pre').textContent = 'More output'
		})
		assert.equal((await marks(page)).c1, 'first')
		assert.equal(await page.evaluate(() => window.searches('[data-tool-row]')), 0, 'changes inside a call do not affect its batch')
		await page.evaluate(() => { document.querySelector('#c1 time').dateTime = document.querySelector('#s1 time').dateTime })
		assert.equal((await marks(page)).s1, 'first')
		assert.equal((await marks(page)).card, '-')
	} finally { await page.close() }
})

test('several deliveries in one frame cost one layout of their message, and streaming prose costs none', async () => {
	const page = await fixture()
	try {
		await page.evaluate(countSearches)
		await activatePlugin(page, source)
		await marks(page)
		await page.evaluate(() => window.searches.reset())
		// Separate commits within one frame: three calls arriving and a time changing.
		await page.evaluate(html => {
			const steps = document.querySelector('#after [data-tool-steps]')
			for (const id of ['e1', 'e2', 'e3']) steps.insertAdjacentHTML('beforeend', html.replace(/d1/g, id))
		}, row('d1', T4))
		await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)))
		await page.evaluate(() => document.querySelector('#a1 time').setAttribute('datetime', document.querySelector('#a2 time').getAttribute('datetime')))
		await marks(page)
		assert.equal(await page.evaluate(() => window.searches('[data-tool-row]')), 1, 'one layout pass for the frame')
		assert.equal(await page.evaluate(() => document.querySelector('#d1 [data-hermes-tree-head] button').textContent), '5 tool calls', 'the arrivals must join their batch')
		await page.evaluate(() => window.searches.reset())
		await page.evaluate(() => { const p = document.querySelector('.aui-md p'); for (let i = 0; i < 5; i++) p.append(` more invented text ${i}`) })
		await marks(page)
		assert.equal(await page.evaluate(() => window.searches('[data-tool-row]')), 0, 'streaming prose must not lay trees out again')
	} finally { await page.close() }
})
