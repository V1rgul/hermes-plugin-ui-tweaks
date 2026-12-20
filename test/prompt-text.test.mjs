import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { before, after, test } from 'node:test'
import { activatePlugin, countSearches } from './plugin-host.mjs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const source = await readFile(process.env.PLUGIN_SOURCE || new URL('../plugin.js', import.meta.url), 'utf8')
const preferencesKey = 'hermes.plugin.hermes-wide-previews.preferences'
const queuedLabel = 'Queued prompts: expand long text by default'
const editorLabel = 'Long messages: taller edit box'
let browser
before(async () => { browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}) }) })
after(async () => { await browser?.close() })

// Match the native history clamp, the edit box's max-h-48 cap and QueuePanel's per-entry expanded IDs. Native
// expansion buttons commit asynchronously; ordinary history clicks start editing.
function nativeFixture({ queueOpen = true } = {}) {
	const text = Array.from({ length: 10 }, (_, i) => `Invented long prompt line ${i + 1}`).join('\n')
	window.editClicks = 0
	document.querySelector('#history-text').textContent = text
	for (const editor of document.querySelectorAll('.ui-prompt-input-editor__input')) editor.textContent = Array.from({ length: 40 }, (_, i) => `Invented edited line ${i + 1}`).join('\n')
	document.querySelector('#ordinary-history button').onclick = () => window.editClicks++
	for (const id of ['spectator-history', 'touch-history']) {
		const root = document.getElementById(id)
		const button = root.querySelector('button[aria-expanded]')
		button.onclick = () => {
			const open = button.getAttribute('aria-expanded') === 'false'
			queueMicrotask(() => {
				button.setAttribute('aria-expanded', String(open))
				root.querySelector('[data-body]').classList.toggle('sticky-human-clamp', !open)
			})
		}
	}
	const section = document.querySelector('#queue')
	const header = section.querySelector('.status-section-trigger')
	let open = queueOpen
	const expandedIds = new Set()
	window.queueEntries = ['first']
	window.renderQueue = () => {
		header.setAttribute('aria-expanded', String(open))
		let body = section.querySelector('.status-section-body')
		if (!open) { body?.remove(); return }
		if (!body) { body = document.createElement('div'); body.className = 'status-section-body'; section.append(body) }
		for (const id of window.queueEntries) {
			let row = body.querySelector(`[data-entry="${id}"]`)
			if (!row) {
				row = document.createElement('div')
				row.dataset.entry = id
				row.dataset.slot = 'status-row'
				row.innerHTML = '<div class="status-row-content"><p></p></div><div class="status-row-actions"><button type="button" aria-expanded="false"><i class="codicon codicon-chevron-down"></i></button><button type="button" data-edit>Edit</button></div>'
				row.querySelector('p').textContent = text
				row.querySelector('[data-edit]').onclick = () => window.editClicks++
				row.querySelector('button[aria-expanded]').onclick = () => {
					if (expandedIds.has(id)) expandedIds.delete(id)
					else expandedIds.add(id)
					queueMicrotask(window.renderQueue)
				}
				body.append(row)
			}
			row.querySelector('button[aria-expanded]').setAttribute('aria-expanded', String(expandedIds.has(id)))
			row.querySelector('p').className = expandedIds.has(id) ? 'queue-full' : 'queue-clamped'
		}
	}
	header.onclick = () => { open = !open; queueMicrotask(window.renderQueue) }
	window.renderQueue()
}

async function fixture(preferences = {}, options = {}) {
	const page = await browser.newPage()
	page.setDefaultTimeout(3000)
	await page.route('https://fixture.invalid/**', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><style>
		body { font: 16px/20px system-ui; }
		.sticky-human-clamp { max-height: 40px; overflow: hidden; }
		.sticky-human-clamp[data-clamped=true] { mask-image: linear-gradient(black, transparent); }
		[data-body], #history-text { white-space: pre-wrap; }
		.queue-clamped { max-height: 40px; overflow: hidden; white-space: pre-wrap; }
		.queue-full { max-height: 160px; overflow-y: auto; white-space: pre-wrap; }
		.max-h-48 { max-height: 192px; overflow-y: auto; white-space: pre-wrap; }
	</style><main>
		<div id="ordinary-history" data-slot="aui_user-message-root"><button type="button" class="composer-human-message"><div class="sticky-human-clamp" data-clamped="true"><span id="history-text" data-slot="aui_user-message-text"></span></div></button></div>
		<div id="spectator-history" data-slot="aui_user-message-root"><button type="button" class="composer-human-message" aria-expanded="false"><div class="sticky-human-clamp" data-body>Read-only prompt\nMore text\nMore text</div></button></div>
		<div id="touch-history" data-slot="aui_user-message-root"><div class="composer-human-message"><div class="sticky-human-clamp" data-body>Touch prompt\nMore text\nMore text</div></div><button type="button" data-slot="aui_user-touch-expand" aria-expanded="false">Expand</button></div>
		<div data-slot="aui_user-message-root"><form data-slot="aui_edit-composer-root"><div id="edit-box" class="ui-prompt-input-editor__input max-h-48" contenteditable></div></form></div>
		<div id="main-composer" class="ui-prompt-input-editor__input max-h-48" contenteditable></div>
		<div data-slot="aui_assistant-message-content"><div class="sticky-human-clamp" id="outside">Not a user prompt\nMore text\nMore text</div></div>
		<div data-slot="composer-status-stack"><div data-slot="status-section" id="queue"><div class="status-section-header"><button type="button" class="status-section-trigger" aria-expanded="false"><span class="status-section-icon"><i class="codicon codicon-layers"></i></span><span>1 en attente</span></button></div></div></div>
	</main>` }))
	await page.goto('https://fixture.invalid/')
	await page.evaluate(({ key, preferences }) => localStorage.setItem(key, JSON.stringify(preferences)), { key: preferencesKey, preferences })
	await page.evaluate(nativeFixture, options)
	return page
}
const queuedToggle = (page, id = 'first') => page.locator(`[data-entry="${id}"] button[aria-expanded]`)
const editBoxHeight = (page, id = 'edit-box') => page.locator(`#${id}`).evaluate(el => el.clientHeight)
async function expectExpanded(locator, expected) {
	await locator.page().waitForFunction(({ selector, expected }) => document.querySelector(selector)?.getAttribute('aria-expanded') === String(expected), { selector: await locator.evaluate(el => {
		el.dataset.promptTest = 'target'
		return '[data-prompt-test="target"]'
	}), expected })
	await locator.evaluate(el => el.removeAttribute('data-prompt-test'))
}
async function fullHistory(page, expected) {
	await page.waitForFunction(expected => {
		const el = document.querySelector('#ordinary-history .sticky-human-clamp')
		return (el.clientHeight >= el.scrollHeight) === expected
	}, expected)
}
// Only the edit box a sent prompt opens grows: 40 lines overflow the tripled cap, so it is bounded by 70% of the 720px viewport.
async function expectTallEditBox(page, expected) {
	await page.waitForFunction(expected => document.querySelector('#edit-box').clientHeight === (expected ? Math.round(innerHeight * 0.7) : 192), expected)
}
async function settings(page) { await page.evaluate(() => window.mountPluginSettings()); await page.getByRole('switch', { name: editorLabel }).waitFor() }
async function settle(page) { await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))) }

test('Escape protection survives reload, leaves local dismissals alone and restores both stop paths on disable or disposal', async () => {
	const page = await fixture()
	try {
		await page.evaluate(() => {
			const editor = document.querySelector('#main-composer')
			editor.dataset.slot = 'composer-rich-input'
			const root = document.createElement('form')
			root.dataset.slot = 'composer-root'
			const fade = document.createElement('div')
			fade.dataset.slot = 'composer-fade'
			editor.before(root)
			root.append(fade)
			fade.append(editor)
			const state = window.chat = { busy: true, queueEdit: null, items: [], actions: [] }
			window.pluginHost = { state: { busy: { get: () => state.busy } } }
			root.__reactProps$fixture = { children: [null, { props: { kind: '/', items: state.items } }] }
			fade.__reactProps$fixture = { children: [{ props: { get queueEdit() { return state.queueEdit } } }, { props: { get busy() { return state.busy } } }] }
			// Desktop's delegated editor handler doesn't check defaultPrevented. Its window handler does.
			root.onkeydown = event => {
				if (event.key !== 'Escape') return
				if (state.items.length) { state.items.pop(); state.actions.push('close suggestions') }
				else if (state.queueEdit) { state.queueEdit = null; state.actions.push('cancel edit') }
				else state.actions.push('editor stop')
				event.preventDefault()
			}
			window.addEventListener('keydown', event => {
				if (event.key === 'Escape' && !event.defaultPrevented && !document.activeElement.isContentEditable) state.actions.push('chat stop')
			})
		})
		const toggle = page.getByRole('switch', { name: 'Escape: keep replies running' })
		const editor = page.locator('#main-composer')
		const pressBoth = async () => {
			await editor.press('Escape')
			await editor.blur()
			await page.keyboard.press('Escape')
			return page.evaluate(() => chat.actions.splice(0))
		}
		await activatePlugin(page, source)
		await settings(page)
		assert.deepEqual(await pressBoth(), ['editor stop', 'chat stop'])
		await toggle.click()
		assert.deepEqual(await pressBoth(), [])
		await page.evaluate(() => chat.items.push('help'))
		assert.deepEqual(await pressBoth(), ['close suggestions'])
		await page.evaluate(() => { chat.queueEdit = { entryId: 'draft' } })
		assert.deepEqual(await pressBoth(), ['cancel edit'])
		await page.evaluate(() => window.disposePlugin())
		assert.deepEqual(await pressBoth(), ['editor stop', 'chat stop'])
		await activatePlugin(page, source)
		await settings(page)
		assert.deepEqual(await pressBoth(), [])
		await toggle.click()
		assert.deepEqual(await pressBoth(), ['editor stop', 'chat stop'])
	} finally { await page.close() }
})

test('Escape leaves the owning quote to Desktop before protecting the next press, inside and outside the editor', async () => {
	const page = await fixture({ protectEscape: true })
	try {
		await page.evaluate(() => {
			window.pluginHost = { state: { busy: { get: () => true } } }
			window.actions = []
			const dock = document.createElement('div')
			dock.dataset.slot = 'composer-dock'
			dock.innerHTML = '<form data-slot="composer-root"><div data-slot="composer-fade"><div contenteditable="true" data-slot="composer-rich-input"></div></div></form>'
			document.body.append(dock)
			const root = dock.querySelector('form')
			const banners = { queueEdit: true }
			root.__reactProps$fixture = { children: [null] }
			root.firstChild.__reactProps$fixture = { children: [{ props: banners }, { props: { busy: true } }] }
			window.quote = () => root.insertAdjacentHTML('beforebegin', '<div data-slot="composer-reply-bar"><button>Cancel reply</button></div>')
			const cancel = () => {
				if (root.previousElementSibling) { root.previousElementSibling.remove(); actions.push('quote') }
				else actions.push('stop')
			}
			root.onkeydown = event => {
				if (event.key !== 'Escape') return
				event.preventDefault()
				if (banners.queueEdit) { banners.queueEdit = false; actions.push('edit') }
				else cancel()
			}
			window.addEventListener('keydown', event => {
				if (event.key !== 'Escape' || event.defaultPrevented || document.activeElement.isContentEditable) return
				if (document.querySelector('[role="menu"]')) { document.querySelector('[role="menu"]').remove(); actions.push('menu') }
				else cancel()
			})
			quote()
		})
		await activatePlugin(page, source)
		const editor = page.locator('[data-slot="composer-rich-input"]').last()
		await editor.press('Escape')
		await editor.press('Escape')
		await editor.press('Escape')
		assert.deepEqual(await page.evaluate(() => actions.splice(0)), ['edit', 'quote'])
		await editor.blur()
		await page.evaluate(() => {
			// A buried unquoted composer cannot stop a reply or veto the visible quote's dismissal.
			const other = window.otherDock = document.createElement('div')
			other.setAttribute('data-pane-hidden', '')
			other.innerHTML = '<form data-slot="composer-root"><div data-slot="composer-fade"></div></form>'
			other.querySelector('[data-slot="composer-fade"]').__reactProps$fixture = { children: [{ props: { busy: true } }] }
			document.body.append(other)
			quote()
			document.body.insertAdjacentHTML('beforeend', '<div role="menu"></div>')
		})
		await page.keyboard.press('Escape')
		await page.keyboard.press('Escape')
		await page.keyboard.press('Escape')
		assert.deepEqual(await page.evaluate(() => actions.splice(0)), ['menu', 'quote'])
		// With two visible busy splits, a quote on the wrong one must never let a bare Escape through.
		await page.evaluate(() => {
			otherDock.removeAttribute('data-pane-hidden')
			otherDock.insertAdjacentHTML('afterbegin', '<div data-slot="composer-reply-bar"></div>')
		})
		await page.keyboard.press('Escape')
		assert.deepEqual(await page.evaluate(() => actions), [])
	} finally { await page.close() }
})

test('a quote in another split cannot expose a busy replacement notice to Escape, but its Stop still works', async () => {
	const page = await fixture({ protectEscape: true })
	try {
		await page.evaluate(() => {
			window.pluginHost = { state: { busy: { get: () => true } } }
			window.actions = []
			document.body.insertAdjacentHTML('beforeend', '<div data-chat-surface><section data-free-tier-notice data-slot="free-tier-paused-bar"><button>Stop</button></section></div><div data-slot="composer-reply-bar"></div><form data-slot="composer-root"><div data-slot="composer-fade"></div></form>')
			document.querySelector('[data-slot="composer-fade"]').__reactProps$fixture = { children: [{ props: { busy: true } }] }
			const notice = document.querySelector('[data-free-tier-notice]')
			notice.querySelector('button').onclick = () => actions.push('stop')
			// The replacement listens independently of the composer's focus bus, and can win registration order.
			window.addEventListener('keydown', event => {
				if (event.key !== 'Escape' || event.defaultPrevented || notice.closest('[data-pane-hidden]')) return
				event.preventDefault()
				actions.push('interrupt')
			})
			window.addEventListener('keydown', event => {
				if (event.key === 'Escape' && !event.defaultPrevented) actions.push('dismiss quote')
			})
		})
		await activatePlugin(page, source)
		await page.keyboard.press('Escape')
		await page.getByRole('button', { name: 'Stop', exact: true }).click()
		assert.deepEqual(await page.evaluate(() => actions.splice(0)), ['stop'])
		await page.locator('[data-free-tier-notice]').evaluate(el => el.parentElement.setAttribute('data-pane-hidden', ''))
		await page.keyboard.press('Escape')
		assert.deepEqual(await page.evaluate(() => actions), ['dismiss quote'])
	} finally { await page.close() }
})

test('Escape protects the busy split even when another split holds focus or records dictation', async () => {
	const page = await fixture({ protectEscape: true })
	try {
		await page.evaluate(() => {
			// The SDK follows focus. Moving the pointer across a selection can route Escape to the other composer without moving focus.
			window.pluginHost = { state: { busy: { get: () => false } } }
			document.body.insertAdjacentHTML('beforeend', '<div data-composer-owner="working"><div data-slot="composer-fade"></div></div><div data-composer-owner="idle"><div data-slot="composer-reply-bar"></div></div>')
			document.querySelector('[data-slot="composer-fade"]').__reactProps$fixture = { children: [null, { props: { busy: true } }] }
			window.actions = []
			window.addEventListener('keydown', event => {
				if (event.key !== 'Escape' || event.defaultPrevented) return
				event.preventDefault()
				actions.push('stop reply')
			})
		})
		await activatePlugin(page, source)
		await page.keyboard.press('Escape')
		assert.deepEqual(await page.evaluate(() => actions), [])
		await page.evaluate(() => {
			window.pluginHost.state.busy.get = () => true
			const idle = document.querySelector('[data-composer-owner="idle"]')
			idle.innerHTML = '<div data-slot="portal-dictation-strip" data-status="recording"><button>Cancel</button><span data-slot="portal-dictation-waveform"></span><button>Stop</button><button>Send</button></div>'
			const cancel = () => actions.push('cancel recording')
			idle.querySelector('button').onclick = cancel
			const hidden = idle.cloneNode(true)
			hidden.setAttribute('data-pane-hidden', '')
			hidden.querySelector('button').onclick = () => actions.push('cancel hidden recording')
			idle.before(hidden)
			// The recording listener mounts after the busy chat, so merely letting the key through stops that chat first.
			window.addEventListener('keydown', event => { if (event.key === 'Escape' && !event.defaultPrevented) cancel() })
		})
		await page.keyboard.press('Escape')
		assert.deepEqual(await page.evaluate(() => actions), ['cancel recording'])
	} finally { await page.close() }
})

test('Escape dismisses native layout and compact panels during a reply without reaching Stop', async () => {
	const page = await fixture({ protectEscape: true })
	try {
		await page.evaluate(() => {
			window.pluginHost = { state: { busy: { get: () => true } } }
			window.actions = []
			document.body.insertAdjacentHTML('beforeend', '<div data-slot="layout-edit-card"><header><button data-variant="ghost">Reset</button><button data-variant="outline">Done</button></header></div><div data-narrow-overlay="sessions" tabindex="0"></div>')
			const done = document.querySelector('[data-variant="outline"]')
			done.onclick = () => { actions.push('done'); done.closest('[data-slot]').remove() }
			const grid = document.createElement('div')
			grid.innerHTML = '<div><button>Columns</button><input type="number" min="1" max="8"></div><div></div><div><input placeholder="Name"><button data-variant="outline">Save</button><button data-variant="ghost">Cancel</button><span>3 zones</span></div>'
			grid.querySelector('[data-variant="outline"]').onclick = () => actions.push('save grid')
			grid.querySelector('[data-variant="ghost"]').onclick = () => { actions.push('cancel grid'); grid.remove() }
			done.closest('[data-slot]').after(grid)
			window.addEventListener('hermes:pane-toggle-reveal', ({ detail }) => {
				if (detail.id === 'sessions' && detail.mode === 'close') actions.push('close chats')
			})
			window.addEventListener('keydown', event => {
				if (event.key === 'Escape' && !event.defaultPrevented) actions.push('stop reply')
			})
		})
		await activatePlugin(page, source)
		await page.getByText('Columns', { exact: true }).press('Escape')
		assert.deepEqual(await page.evaluate(() => actions.splice(0)), ['cancel grid'])
		await page.getByText('Done', { exact: true }).press('Escape')
		assert.deepEqual(await page.evaluate(() => actions), ['done'])
		await page.locator('[data-narrow-overlay]').press('Escape')
		assert.deepEqual(await page.evaluate(() => actions), ['done', 'close chats'])
	} finally { await page.close() }
})

test('expands queued text and the prompt edit box while sent prompts stay folded', async () => {
	const page = await fixture()
	try {
		await activatePlugin(page, source)
		await expectExpanded(queuedToggle(page), true)
		await expectTallEditBox(page, true)
		await settle(page)
		await fullHistory(page, false)
		for (const id of ['spectator-history', 'touch-history']) assert.equal(await page.locator(`#${id} button[aria-expanded]`).getAttribute('aria-expanded'), 'false')
		assert.equal(await editBoxHeight(page, 'main-composer'), 192, 'the main composer keeps its native cap')
		assert.equal(await page.evaluate(() => window.editClicks), 0)
		assert.equal(await page.locator('#outside').evaluate(el => getComputedStyle(el).maxHeight), '40px')
		await page.locator('#ordinary-history button').click()
		assert.equal(await page.evaluate(() => window.editClicks), 1, 'ordinary native edit action must remain usable')
	} finally { await page.close() }
})

test('text switches work independently and live; manual native collapses survive subsequent refreshes', async () => {
	const page = await fixture({ expandQueuedPromptText: false, tallerPromptEditor: false, expandQueuedPrompts: false })
	try {
		await activatePlugin(page, source)
		await settings(page)
		await expectTallEditBox(page, false)
		await expectExpanded(queuedToggle(page), false)
		await page.getByRole('switch', { name: queuedLabel }).click()
		await expectExpanded(queuedToggle(page), true)
		await expectTallEditBox(page, false)
		await queuedToggle(page).click()
		await expectExpanded(queuedToggle(page), false)
		await page.getByRole('switch', { name: editorLabel }).click()
		await expectTallEditBox(page, true)
		await expectExpanded(queuedToggle(page), false)
		await page.getByRole('switch', { name: editorLabel }).click()
		await expectTallEditBox(page, false)
	} finally { await page.close() }
})

test('queued-text default does not open its list, but handles late rows and revealed inert content', async () => {
	const page = await fixture({ expandQueuedPrompts: false }, { queueOpen: false })
	try {
		await activatePlugin(page, source)
		assert.equal(await page.locator('#queue .status-section-trigger').getAttribute('aria-expanded'), 'false')
		assert.equal(await queuedToggle(page).count(), 0)
		await page.locator('#queue .status-section-trigger').click()
		await expectExpanded(queuedToggle(page), true)
		await page.evaluate(() => { document.querySelector('#queue').inert = true; window.queueEntries.push('late'); window.renderQueue() })
		await settle(page)
		assert.equal(await queuedToggle(page, 'late').getAttribute('aria-expanded'), 'false')
		await page.evaluate(() => { document.querySelector('#queue').inert = false })
		await expectExpanded(queuedToggle(page, 'late'), true)
	} finally { await page.close() }
})

test('text preferences persist across reloads and disposal restores the native edit box cap', async () => {
	const page = await fixture()
	try {
		await activatePlugin(page, source)
		await expectTallEditBox(page, true)
		await settings(page)
		await page.getByRole('switch', { name: queuedLabel }).click()
		await page.getByRole('switch', { name: editorLabel }).click()
		await expectTallEditBox(page, false)
		await page.reload()
		await page.evaluate(nativeFixture, {})
		await activatePlugin(page, source)
		await settings(page)
		for (const label of [queuedLabel, editorLabel]) assert.equal(await page.getByRole('switch', { name: label }).getAttribute('aria-checked'), 'false')
		await expectTallEditBox(page, false)
		await expectExpanded(queuedToggle(page), false)
		await page.getByRole('switch', { name: editorLabel }).click()
		await expectTallEditBox(page, true)
		await page.evaluate(() => window.disposePlugin())
		await expectTallEditBox(page, false)
		assert.equal(await page.locator('style[data-hermes-prompt-defaults]').count(), 0)
		await page.evaluate(() => { window.queueEntries.push('after-dispose'); window.renderQueue() })
		await settle(page)
		assert.equal(await queuedToggle(page, 'after-dispose').getAttribute('aria-expanded'), 'false')
	} finally { await page.close() }
})

test('a queue list opening with several prompts is searched once per delivery, and each prompt still expands', async () => {
	const page = await fixture({ expandQueuedPrompts: false }, { queueOpen: false })
	try {
		await page.evaluate(countSearches)
		await activatePlugin(page, source)
		await settle(page)
		await page.evaluate(() => {
			window.queueEntries.push('second', 'third', 'fourth')
			window.searches.reset()
			// An independent observer sees the same deliveries as the plugin's; count those adding elements.
			window.additions = 0
			new MutationObserver(records => { if (records.some(record => [...record.addedNodes].some(node => node.nodeType === 1))) window.additions++ }).observe(document, { childList: true, subtree: true, attributes: true })
		})
		// Opening the list mounts its body, then every row inside it.
		await page.locator('#queue .status-section-trigger').click()
		for (const id of ['first', 'second', 'third', 'fourth']) await expectExpanded(queuedToggle(page, id), true)
		await settle(page)
		const counts = await page.evaluate(() => ({ searches: window.searches('status-row-actions'), deliveries: window.additions }))
		console.log(`prompt discovery searches for ${counts.deliveries} deliveries adding nested elements: ${counts.searches}`)
		assert.equal(counts.searches, counts.deliveries)
	} finally { await page.close() }
})

test('with the queued-text default off, nothing is searched, and re-enabling expands untouched prompts only', async () => {
	const page = await fixture({ expandQueuedPromptText: false, expandQueuedPrompts: false })
	try {
		await page.evaluate(countSearches)
		await activatePlugin(page, source)
		await expectExpanded(queuedToggle(page), false)
		// While off: a queued prompt opened then closed again.
		for (const expected of [true, false]) {
			await queuedToggle(page).click()
			await expectExpanded(queuedToggle(page), expected)
		}
		await page.evaluate(() => { window.queueEntries.push('late'); window.renderQueue() })
		await settle(page)
		const searches = await page.evaluate(() => window.searches('status-row-actions') + window.searches('aui_user-touch-expand'))
		console.log(`prompt discovery searches with the queued-text default off: ${searches}`)
		assert.equal(searches, 0)
		await settings(page)
		await page.getByRole('switch', { name: queuedLabel }).click()
		await expectExpanded(queuedToggle(page, 'late'), true)
		await settle(page)
		await expectExpanded(queuedToggle(page), false)
		await expectExpanded(page.locator('#spectator-history button[aria-expanded]'), false)
	} finally { await page.close() }
})
