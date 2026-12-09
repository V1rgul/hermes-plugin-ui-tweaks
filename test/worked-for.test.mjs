import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { before, after, test } from 'node:test'
import { activatePlugin, countSearches } from './plugin-host.mjs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const source = await readFile(process.env.PLUGIN_SOURCE || new URL('../plugin.js', import.meta.url), 'utf8')
let browser
before(async () => { browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}) }) })
after(async () => { await browser?.close() })

// Stateful DOM fixture of Hermes 1.0's `TurnWorkSection` (response-group.tsx) and `TurnWorkSummary` (turn-work-fold.tsx), not a full Electron build. Like core: the fold's open state is a persisted `turn-work:` entry of the tool disclosure store, saved synchronously by the toggle and rendered later; a settled turn's work rows mount only while it is open; a running turn has no summary line.
function nativeFixture({ turns, stored = {} }) {
	const storageKey = 'hermes.desktop.toolDisclosure.v1'
	localStorage.setItem(storageKey, JSON.stringify(stored))
	let disclosure = { ...stored }
	window.turns = turns
	window.clicks = []
	let queued = false
	const disclosureId = turn => `turn-work:session:${turn.id}`
	const isOpen = turn => disclosure[disclosureId(turn)] ?? false
	function save(id, open) {
		window.clicks.push({ id, open })
		disclosure = { ...disclosure, [id]: open }
		try { localStorage.setItem(storageKey, JSON.stringify(disclosure)) } catch {}
		if (!queued) {
			queued = true
			queueMicrotask(() => { queued = false; window.render() })
		}
	}
	function summary(turn) {
		const root = document.createElement('div')
		root.className = 'min-w-0'
		root.dataset.conversationScaffold = ''
		root.dataset.slot = 'aui_turn-work-summary'
		root.innerHTML = '<div data-slot="disclosure-row"><button type="button" data-slot="disclosure-row-toggle"><span><span>Worked for 5s</span></span></button></div>'
		return root
	}
	window.render = () => {
		const thread = document.querySelector('main')
		for (const turn of turns) {
			let group = thread.querySelector(`[data-test-turn="${turn.id}"]`)
			if (!group) {
				group = document.createElement('div')
				group.dataset.slot = 'aui_response-group'
				group.dataset.testTurn = turn.id
				group.innerHTML = '<div data-slot="aui_assistant-message-root"><div data-slot="aui_assistant-message-content"><div class="aui-md"><p>Answer</p></div></div></div>'
				thread.append(group)
			}
			group.inert = Boolean(turn.inert)
			let head = group.querySelector(':scope > [data-slot="aui_turn-work-summary"]')
			if (turn.live) head?.remove()
			else if (!head) { head = summary(turn); group.prepend(head) }
			const open = isOpen(turn)
			if (head) {
				const button = head.querySelector('button')
				button.setAttribute('aria-expanded', String(open))
				button.onclick = () => save(disclosureId(turn), !open)
			}
			const content = group.querySelector('[data-slot="aui_assistant-message-content"]')
			let work = content.querySelector('[data-test-work]')
			if (turn.live || open) {
				if (!work) {
					work = document.createElement('div')
					work.dataset.testWork = ''
					work.innerHTML = '<div data-tool-row data-slot="tool-block"><div><button type="button" aria-expanded="false">Read file</button></div></div><div data-tool-row data-slot="tool-block" data-test-edit><div><button type="button">Edit file</button></div></div>'
					content.prepend(work)
				}
				// A file edit's diff is a persisted `tool-diff:` disclosure, open unless chosen otherwise; the edit marker exists only while open.
				const edit = work.querySelector('[data-test-edit]')
				const editId = `tool-diff:${turn.id}`
				const editOpen = disclosure[editId] ?? true
				edit.toggleAttribute('data-file-edit', editOpen)
				const button = edit.querySelector('button')
				button.setAttribute('aria-expanded', String(editOpen))
				button.onclick = () => save(editId, !editOpen)
				const panel = edit.querySelector('[data-slot="file-diff-panel"]')
				if (editOpen && !panel) edit.insertAdjacentHTML('beforeend', '<div data-slot="file-diff-panel">+changed</div>')
				else if (!editOpen) panel?.remove()
			} else work?.remove()
		}
	}
	// A route change, or history paged back in, renders every response afresh (scrolling keeps them mounted).
	window.remount = () => { document.querySelector('main').replaceChildren(); window.render() }
	window.render()
}

async function fixture(turns, stored = {}) {
	const page = await browser.newPage()
	page.setDefaultTimeout(3000)
	await page.route('https://fixture.invalid/**', route => route.fulfill({ contentType: 'text/html', body: '<main data-slot="aui_thread-viewport"></main>' }))
	await page.goto('https://fixture.invalid/')
	await page.evaluate(nativeFixture, { turns, stored })
	return page
}
const toggle = (page, id) => page.locator(`[data-test-turn="${id}"] > [data-slot="aui_turn-work-summary"] button`)
const work = (page, id) => page.locator(`[data-test-turn="${id}"] [data-test-work]`)
async function expectOpen(page, id, open) {
	await page.waitForFunction(({ id, open }) => document.querySelector(`[data-test-turn="${id}"] > [data-slot="aui_turn-work-summary"] button`)?.getAttribute('aria-expanded') === String(open), { id, open }, { timeout: 3000 })
	assert.equal(await work(page, id).count(), open ? 1 : 0, `turn ${id}'s work must be ${open ? 'shown' : 'folded'}`)
}
async function settle(page) { await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))) }
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('hermes.desktop.toolDisclosure.v1') || '{}'))
const preferenceStorageKey = 'hermes.plugin.hermes-wide-previews.preferences'
const label = 'Finished turns: expand “Worked for” by default'

test('a finished turn\'s "Worked for" opens by itself through the native toggle', async () => {
	const page = await fixture([{ id: 'one' }, { id: 'two' }])
	try {
		await activatePlugin(page, source)
		await expectOpen(page, 'one', true)
		await expectOpen(page, 'two', true)
		// The native store holds the opening, as after a user's click.
		const turnStates = Object.fromEntries(Object.entries(await stored(page)).filter(([key]) => key.startsWith('turn-work:')))
		assert.deepEqual(turnStates, { 'turn-work:session:one': true, 'turn-work:session:two': true })
	} finally { await page.close() }
})

test('re-folding a turn the user folded keeps the diff choices inside it', async () => {
	const page = await fixture([{ id: 'one' }], { 'turn-work:session:one': false, 'tool-diff:one': true })
	try {
		await activatePlugin(page, source)
		await settle(page)
		await expectOpen(page, 'one', false)
		// The rows the default briefly mounted must not get the fold-diff default on their way out.
		assert.equal((await stored(page))['tool-diff:one'], true)
		await toggle(page, 'one').click()
		await expectOpen(page, 'one', true)
		assert.equal(await page.locator('[data-test-edit] [data-slot="file-diff-panel"]').count(), 1, 'the diff opened before must still be open')
	} finally { await page.close() }
})

test('a turn that settles while watched opens when its summary line appears', async () => {
	const page = await fixture([{ id: 'live', live: true }])
	try {
		await activatePlugin(page, source)
		await settle(page)
		assert.equal(await work(page, 'live').count(), 1)
		await page.evaluate(() => { window.turns[0].live = false; window.render() })
		await expectOpen(page, 'live', true)
	} finally { await page.close() }
})

test('a turn folded by hand stays folded across remounts and plugin reloads', async () => {
	const page = await fixture([{ id: 'one' }, { id: 'two' }])
	try {
		await activatePlugin(page, source)
		await expectOpen(page, 'one', true)
		await toggle(page, 'one').click()
		await expectOpen(page, 'one', false)
		await page.evaluate(() => window.render())
		await settle(page)
		await expectOpen(page, 'one', false)
		await page.evaluate(() => window.remount())
		await settle(page)
		await expectOpen(page, 'one', false)
		await expectOpen(page, 'two', true)
		await page.evaluate(() => window.disposePlugin())
		await activatePlugin(page, source)
		await page.evaluate(() => window.remount())
		await settle(page)
		await expectOpen(page, 'one', false)
		await expectOpen(page, 'two', true)
		assert.equal((await stored(page))['turn-work:session:one'], false)
	} finally { await page.close() }
})

test('a fold saved before activation is honored, and an inert turn is left alone', async () => {
	const page = await fixture([{ id: 'saved' }, { id: 'inert', inert: true }, { id: 'fresh' }], { 'turn-work:session:saved': false })
	try {
		await activatePlugin(page, source)
		await expectOpen(page, 'fresh', true)
		await settle(page)
		await expectOpen(page, 'saved', false)
		await expectOpen(page, 'inert', false)
	} finally { await page.close() }
})

test('the switch turns the default off and on live, without undoing a manual fold', async () => {
	const page = await fixture([{ id: 'folded' }])
	try {
		await activatePlugin(page, source)
		await expectOpen(page, 'folded', true)
		await toggle(page, 'folded').click()
		await expectOpen(page, 'folded', false)
		await page.evaluate(() => window.mountPluginSettings())
		const settings = page.locator('#plugin-settings')
		// Last in Conversation: the fold closes a turn's conversation, just above the Tool calls group whose calls it opens onto.
		assert.equal(await settings.getByRole('region', { name: 'Conversation', exact: true }).getByRole('switch').last().getAttribute('aria-label'), label)
		await page.getByRole('switch', { name: label }).click()
		await page.evaluate(() => { window.turns.push({ id: 'off' }); window.render() })
		await settle(page)
		await expectOpen(page, 'off', false)
		assert.equal((await stored(page))['turn-work:session:off'], undefined, 'nothing is written while off')
		assert.equal(JSON.parse(await page.evaluate(key => localStorage.getItem(key), preferenceStorageKey)).expandWorkedFor, false)
		await page.getByRole('switch', { name: label }).click()
		await expectOpen(page, 'off', true)
		await settle(page)
		await expectOpen(page, 'folded', false)
	} finally { await page.close() }
})

test('with the default off, no summary is searched for and none is clicked', async () => {
	const page = await fixture([{ id: 'one' }])
	try {
		await page.evaluate(key => localStorage.setItem(key, JSON.stringify({ expandWorkedFor: false })), preferenceStorageKey)
		await page.evaluate(countSearches)
		// Other defaults stay on, so mutations still queue summaries: none may cost a toggle lookup either.
		await page.evaluate(() => {
			window.toggleLookups = 0
			const { querySelector } = Element.prototype
			Element.prototype.querySelector = function (selector) {
				if (selector.includes('disclosure-row-toggle')) window.toggleLookups++
				return querySelector.call(this, selector)
			}
		})
		await activatePlugin(page, source)
		await page.evaluate(() => { window.turns.push({ id: 'two' }); window.render() })
		await settle(page)
		await expectOpen(page, 'one', false)
		await expectOpen(page, 'two', false)
		assert.equal(await page.evaluate(() => window.searches('aui_turn-work-summary')), 0)
		assert.equal(await page.evaluate(() => window.toggleLookups), 0)
		assert.equal(await page.evaluate(() => window.clicks.length), 0)
		// A user's own click still works and is still tracked as a choice.
		await toggle(page, 'one').click()
		await expectOpen(page, 'one', true)
	} finally { await page.close() }
})

test('with storage denied, a fold made while the default was off survives turning it on', async () => {
	const page = await fixture([{ id: 'one' }])
	try {
		await page.evaluate(() => {
			Storage.prototype.getItem = () => { throw new DOMException('Storage denied', 'SecurityError') }
			Storage.prototype.setItem = () => { throw new DOMException('Storage denied', 'SecurityError') }
		})
		await activatePlugin(page, source)
		await expectOpen(page, 'one', true)
		await page.evaluate(() => window.mountPluginSettings())
		await page.getByRole('switch', { name: label }).click()
		await page.evaluate(() => { window.turns.push({ id: 'two' }); window.render() })
		await settle(page)
		// Opened then folded by hand while off: the only record is the plugin's own click tracking.
		for (const open of [true, false]) {
			await toggle(page, 'two').click()
			await expectOpen(page, 'two', open)
		}
		await page.getByRole('switch', { name: label }).click()
		await settle(page)
		await expectOpen(page, 'two', false)
	} finally { await page.close() }
})

test('disabling the plugin stops the default', async () => {
	const page = await fixture([{ id: 'one' }])
	try {
		await activatePlugin(page, source)
		await expectOpen(page, 'one', true)
		await page.evaluate(() => window.disposePlugin())
		await page.evaluate(() => { window.turns.push({ id: 'after' }); window.render() })
		await settle(page)
		await expectOpen(page, 'after', false)
		await expectOpen(page, 'one', true)
	} finally { await page.close() }
})
