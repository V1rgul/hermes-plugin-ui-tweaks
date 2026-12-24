import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { before, after, test } from 'node:test'
import { activatePlugin, countSearches } from './plugin-host.mjs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const source = await readFile(process.env.PLUGIN_SOURCE || new URL('../plugin.js', import.meta.url), 'utf8')
const preferenceKey = 'hermes.plugin.hermes-wide-previews.preferences'
const nativeKey = 'hermes.desktop.collapsedStatusDrawers.v1'
const opensKey = 'hermes.plugin.hermes-wide-previews.openStatusDrawers'
const label = 'Status stack: fold by default'
let browser
before(async () => { browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}) }) })
after(async () => { await browser?.close() })

// Mirror useStatusDrawer: native storage holds only collapsed scoped keys,
// two mounted drawer bodies share one grip, and React commits after persistence.
// `anchor` wraps the dock in a chat surface naming its session as Desktop does ('workspace' for the routed primary chat, 'session-tile:<id>' for a tile).
function nativeFixture({ scope = ['local', 'default', 'default', 'chat-a'], collapsed = [], queued = 0, paused = false, anchor = null } = {}) {
	const key = 'hermes.desktop.collapsedStatusDrawers.v1'
	window.fixtureCollapsedDrawers = collapsed
	let currentScope = scope
	let draftCollapsed = false
	window.clicks = []
	try { localStorage.setItem(key, JSON.stringify(collapsed)) } catch {}
	const listeners = new Set()
	window.pluginHost = { state: { focusedStoredSessionId: { listen(fn) { listeners.add(fn); return () => listeners.delete(fn) } } } }
	window.focusListenerCount = () => listeners.size
	window.focusSession = id => { for (const listener of listeners) listener(id) }
	const root = document.createElement('section')
	root.dataset.slot = 'composer-dock'
	root.innerHTML = '<div class="status-drawer" id="activity"><div data-slot="composer-status-stack"><input value="retained activity"></div></div><div data-slot="composer-root"><button type="button" data-slot="status-drawer-toggle" aria-controls="activity coding"><span>Grip</span></button><div class="status-drawer" id="coding"><div class="coding-status-bar">main</div></div><textarea>Unsent draft</textarea></div>'
	const suffix = document.querySelectorAll('[data-slot="composer-dock"]').length
	for (const drawer of root.querySelectorAll('.status-drawer')) drawer.id += `-${suffix}`
	root.querySelector('button').setAttribute('aria-controls', `activity-${suffix} coding-${suffix}`)
	if (anchor) {
		const surface = document.createElement('div')
		surface.dataset.chatSurface = ''
		surface.dataset.sessionAnchor = anchor
		surface.append(root)
		document.body.append(surface)
	} else document.body.append(root)
	const button = root.querySelector('button')
	const scopedKey = () => currentScope ? JSON.stringify(currentScope) : null
	const renderDrawer = () => {
		const collapsed = scopedKey() ? window.fixtureCollapsedDrawers.includes(scopedKey()) : draftCollapsed
		button.setAttribute('aria-expanded', String(!collapsed))
		button.setAttribute('aria-label', collapsed ? 'Show status stack' : 'Hide status stack')
		for (const drawer of root.querySelectorAll('.status-drawer')) {
			drawer.inert = collapsed
			drawer.toggleAttribute('hidden', collapsed)
			if (collapsed) drawer.setAttribute('aria-hidden', 'true')
			else drawer.removeAttribute('aria-hidden')
		}
	}
	button.onclick = () => {
		const id = scopedKey()
		let saved = window.fixtureCollapsedDrawers
		const collapsed = id ? !saved.includes(id) : !draftCollapsed
		window.clicks.push({ id, collapsed })
		if (id) {
			saved = saved.filter(item => item !== id)
			if (collapsed) saved.push(id)
			window.fixtureCollapsedDrawers = saved
			try { localStorage.setItem(key, JSON.stringify(saved)) } catch {}
		} else draftCollapsed = collapsed
		queueMicrotask(renderDrawer)
	}
	window.switchDrawer = (scope, signal = 'focus') => {
		currentScope = scope
		draftCollapsed = false
		renderDrawer()
		if (signal === 'focus') for (const listener of listeners) listener()
		else location.hash = `/${scope?.join('/') || 'draft'}`
	}
	// A number is that many prompts; an array lists entries as { text, actions, server }. Like Desktop, the fixture stores the queue under the drawer's session key before rendering: prompts are local entries with edit/send actions (`server`: an admitted row offering steer/replace), automatic notices server rows without controls.
	window.setFixtureQueue = (rows, paused = false) => {
		if (typeof rows === 'number') rows = Array.from({ length: rows }, (_, i) => ({ text: i ? `Invented queued prompt ${i + 1}` : 'Invented queued prompt', actions: true }))
		window.fixtureQueueRows = rows
		try {
			const queueKey = 'hermes.desktop.composerQueue.v1'
			const store = JSON.parse(localStorage.getItem(queueKey) || '{}')
			const id = currentScope?.[3] ?? 'draft'
			if (rows.length) store[id] = rows.map(({ text, actions, server, automatic }, index) => ({ id: `${id}-${index}`, text, attachments: [], queuedAt: index, ...(actions && !server ? {} : { serverStatus: 'queued', serverControls: actions ? ['steer', 'replace'] : [], automatic }) }))
			else delete store[id]
			localStorage.setItem(queueKey, JSON.stringify(store))
		} catch {}
		let section = root.querySelector('[data-slot="status-section"]')
		if (!rows.length) { section?.remove(); return }
		const renderBody = () => {
			section.querySelector('.status-section-body')?.remove()
			if (section.querySelector('button').getAttribute('aria-expanded') !== 'true') return
			const body = document.createElement('div')
			body.className = 'status-section-body'
			for (const { text, actions } of window.fixtureQueueRows) {
				const row = document.createElement('div')
				row.dataset.slot = 'status-row'
				row.className = 'status-row'
				row.innerHTML = `<span class="status-row-dismiss"><button aria-label="Delete">×</button></span><div class="status-row-content"><div><p></p></div></div><div class="status-row-actions">${actions ? '<button aria-label="Edit">✎</button><button aria-label="Send">↵</button>' : ''}</div>`
				row.querySelector('p').textContent = text
				body.append(row)
			}
			section.append(body)
		}
		if (!section) {
			section = document.createElement('div')
			section.dataset.slot = 'status-section'
			section.innerHTML = '<div class="status-section-header"><button class="status-section-trigger" aria-expanded="false"><span class="status-section-icon"><i class="codicon"></i></span><span></span></button></div>'
			root.querySelector('[data-slot="composer-status-stack"]').append(section)
			const trigger = section.querySelector('button')
			window.queueClicks = 0
			trigger.onclick = () => {
				window.queueClicks++
				const expanded = trigger.getAttribute('aria-expanded') === 'false'
				queueMicrotask(() => {
					trigger.setAttribute('aria-expanded', String(expanded))
					renderBody()
				})
			}
		}
		section.querySelector('i').className = `codicon codicon-${paused ? 'debug-pause' : 'layers'}`
		const label = section.querySelector('button > span:last-child')
		const text = `${rows.length} en attente${paused ? ' (pause)' : ''}`
		if (label.firstChild) label.firstChild.nodeValue = text
		else label.textContent = text
		renderBody()
	}
	window.setFixtureQueue(queued, paused)
	window.renderDrawer = renderDrawer
	renderDrawer()
}

async function fixture(options = {}, preferences) {
	const page = await browser.newPage()
	page.setDefaultTimeout(3000)
	await page.route('https://fixture.invalid/**', route => route.fulfill({ contentType: 'text/html', body: '<button aria-expanded="true" id="unrelated">Unrelated disclosure</button>' }))
	await page.goto('https://fixture.invalid/')
	if (preferences) await page.evaluate(({ key, preferences }) => localStorage.setItem(key, JSON.stringify(preferences)), { key: preferenceKey, preferences })
	await page.evaluate(nativeFixture, options)
	return page
}
const toggle = page => page.locator('[data-slot="status-drawer-toggle"]')
async function expanded(page, value) {
	await page.waitForFunction(value => document.querySelector('[data-slot="status-drawer-toggle"]')?.getAttribute('aria-expanded') === String(value), value)
}
async function settle(page) { await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))) }
async function settings(page) { await page.evaluate(() => window.mountPluginSettings()); await page.getByRole('switch', { name: label, exact: true }).waitFor() }

test('folds both native drawer bodies without touching their contents, draft or unrelated disclosures', async () => {
	const page = await fixture()
	try {
		await activatePlugin(page, source)
		await expanded(page, false)
		assert.equal(await page.locator('.status-drawer[inert]').count(), 2)
		assert.equal(await page.locator('input').inputValue(), 'retained activity')
		assert.equal(await page.locator('textarea').inputValue(), 'Unsent draft')
		assert.equal(await page.locator('#unrelated').getAttribute('aria-expanded'), 'true')
		assert.equal(await page.evaluate(() => window.clicks.length), 1)
		await toggle(page).click()
		await expanded(page, true)
		assert.equal(await page.locator('.status-drawer[inert]').count(), 0)
		assert.equal(await page.locator('.coding-status-bar').innerText(), 'main')
	} finally { await page.close() }
})

test('the new switch is independent, applies live, persists false, and does not force the opposite layout', async () => {
	const page = await fixture({}, { foldStatusStack: false, toolLayout: 'tree' })
	try {
		await activatePlugin(page, source)
		await settings(page)
		await expanded(page, true)
		assert.equal(await page.getByRole('switch', { name: label }).getAttribute('aria-checked'), 'false')
		await page.getByRole('switch', { name: label }).click()
		await expanded(page, false)
		for (const name of ['Taller output and diff boxes', 'Fold file diffs by default']) assert.equal(await page.getByRole('switch', { name, exact: true }).getAttribute('aria-checked'), 'true')
		await page.getByRole('switch', { name: label }).click()
		await expanded(page, false)
		assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).foldStatusStack, preferenceKey), false)
		await page.reload()
		await page.evaluate(nativeFixture, {})
		await activatePlugin(page, source)
		await settings(page)
		await expanded(page, true)
		assert.equal(await page.getByRole('switch', { name: label }).getAttribute('aria-checked'), 'false')
	} finally { await page.close() }
})

test('manual keyboard opens survive plugin and browser reloads and stay isolated by native scope', async () => {
	const page = await fixture()
	try {
		await activatePlugin(page, source)
		await expanded(page, false)
		await toggle(page).focus()
		await page.keyboard.press('Space')
		await expanded(page, true)
		await settle(page)
		assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), opensKey), [JSON.stringify(['local', 'default', 'default', 'chat-a'])])
		await page.evaluate(() => window.disposePlugin())
		await activatePlugin(page, source)
		await settle(page)
		await expanded(page, true)
		await page.reload()
		await page.evaluate(nativeFixture, {})
		await activatePlugin(page, source)
		await settle(page)
		await expanded(page, true)
		await page.evaluate(() => window.switchDrawer(['remote', 'default', 'default', 'chat-a']))
		await settle(page)
		await expanded(page, false)
		await page.evaluate(() => window.switchDrawer(['local', 'other', 'other', 'chat-a']))
		await settle(page)
		await expanded(page, false)
	} finally { await page.close() }
})

test('reused grips get defaults after focus and hash navigation, while explicit opens and closes win', async () => {
	const page = await fixture()
	try {
		await activatePlugin(page, source)
		await expanded(page, false)
		await toggle(page).click()
		await expanded(page, true)
		await settle(page)
		await page.evaluate(() => window.switchDrawer(['local', 'default', 'default', 'chat-b']))
		await settle(page)
		await expanded(page, false)
		await page.evaluate(() => window.switchDrawer(['local', 'default', 'default', 'chat-a'], 'hash'))
		await settle(page)
		await expanded(page, true)
		await toggle(page).click()
		await expanded(page, false)
		await settle(page)
		assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), opensKey), [])
		await page.evaluate(() => window.switchDrawer(['local', 'default', 'default', 'chat-c'], 'hash'))
		await settle(page)
		await expanded(page, false)
	} finally { await page.close() }
})

test('native closed choices require no click and hidden or dynamically inserted grips initialize on reveal', async () => {
	const id = JSON.stringify(['local', 'default', 'default', 'chat-a'])
	const page = await fixture({ collapsed: [id] })
	try {
		await activatePlugin(page, source)
		await expanded(page, false)
		assert.equal(await page.evaluate(() => window.clicks.length), 0)
		await page.evaluate(() => {
			document.querySelector('[data-slot="composer-dock"]').remove()
			window.disposePlugin()
		})
		await page.evaluate(nativeFixture, { scope: ['local', 'default', 'default', 'late'] })
		await page.evaluate(() => { document.querySelector('[data-slot="composer-dock"]').inert = true })
		await activatePlugin(page, source)
		await settle(page)
		await expanded(page, true)
		await page.evaluate(() => { document.querySelector('[data-slot="composer-dock"]').inert = false })
		await expanded(page, false)
		await page.evaluate(() => document.querySelector('[data-slot="composer-dock"]').remove())
		await page.evaluate(nativeFixture, { scope: ['local', 'default', 'default', 'inserted'] })
		await expanded(page, false)
	} finally { await page.close() }
})

test('denied storage still permits defaults and manual overrides on the mounted drawer', async () => {
	const page = await fixture({ scope: null })
	try {
		await page.evaluate(() => {
			Storage.prototype.getItem = () => { throw new DOMException('Denied', 'SecurityError') }
			Storage.prototype.setItem = () => { throw new DOMException('Denied', 'SecurityError') }
		})
		await activatePlugin(page, source)
		await expanded(page, false)
		await toggle(page).click()
		await expanded(page, true)
		await page.evaluate(() => window.renderDrawer())
		await settle(page)
		await expanded(page, true)
		await settings(page)
		await page.getByRole('switch', { name: label }).click()
		assert.equal(await page.getByRole('switch', { name: label }).getAttribute('aria-checked'), 'false')
	} finally { await page.close() }
})

test('disposal removes focus/navigation listeners and observers without resetting the native layout', async () => {
	const page = await fixture()
	try {
		for (let index = 0; index < 3; index++) {
			await activatePlugin(page, source)
			await settle(page)
			assert.equal(await page.evaluate(() => window.focusListenerCount()), 1)
			await page.evaluate(() => window.disposePlugin())
			assert.equal(await page.evaluate(() => window.focusListenerCount()), 0)
		}
		await expanded(page, false)
		await page.evaluate(() => window.switchDrawer(['local', 'default', 'default', 'after-dispose'], 'hash'))
		await settle(page)
		await expanded(page, true)
	} finally { await page.close() }
})

test('split focus preserves a folded queue until its prompts change', async () => {
	const page = await fixture({ anchor: 'session-tile:chat-a', queued: 1 })
	try {
		await activatePlugin(page, source)
		const list = page.locator('.status-section-trigger')
		await page.locator('.status-section-body').waitFor()
		await list.click()
		await toggle(page).click()
		await expanded(page, false)
		for (const id of ['chat-b', 'chat-a']) {
			await page.evaluate(id => window.focusSession(id), id)
			await settle(page)
			assert.equal(await toggle(page).getAttribute('aria-expanded'), 'false')
			assert.equal(await list.getAttribute('aria-expanded'), 'false')
		}
		await page.evaluate(() => window.setFixtureQueue(2))
		await page.getByText('Invented queued prompt 2').waitFor()
	} finally { await page.close() }
})

test('queued prompts reveal the drawer and list, reopen on updates, and refold after an automatic reveal empties', async () => {
	const page = await fixture()
	const queueToggle = page.locator('.status-section-trigger')
	try {
		await activatePlugin(page, source)
		await expanded(page, false)
		await page.evaluate(() => window.setFixtureQueue(1))
		await expanded(page, true)
		await page.waitForFunction(() => document.querySelector('.status-section-trigger')?.getAttribute('aria-expanded') === 'true')
		assert.equal(await page.locator('.status-section-body p').innerText(), 'Invented queued prompt')
		assert.equal(await page.evaluate(key => localStorage.getItem(key), opensKey), null, 'automatic queue reveal must not become a permanent manual-open preference')
		await queueToggle.click()
		await toggle(page).click()
		await expanded(page, false)
		await settle(page)
		await expanded(page, false)
		assert.equal(await queueToggle.getAttribute('aria-expanded'), 'false', 'manual collapse lasts until the queue changes')
		await page.evaluate(() => window.setFixtureQueue(2))
		await expanded(page, true)
		await page.waitForFunction(() => document.querySelector('.status-section-trigger')?.getAttribute('aria-expanded') === 'true')
		await page.evaluate(() => window.setFixtureQueue(0))
		await expanded(page, false)
	} finally { await page.close() }
})

const backgroundNotice = { text: '[IMPORTANT: Background process proc_invented completed (exit code 0).]', actions: false }
const subagentNotice = { text: '[ASYNC DELEGATION invented result]', actions: false }
const watchNotice = { text: '[IMPORTANT: Watch patterns disabled for process proc_example — too many matches]', actions: false }
const queueOpen = page => page.locator('.status-section-trigger').getAttribute('aria-expanded')

test('background and subagent notices alone neither reveal the drawer nor leave the list open, and status folding still applies', async () => {
	const page = await fixture({ queued: [backgroundNotice] })
	try {
		await activatePlugin(page, source)
		await settle(page)
		await expanded(page, false)
		assert.equal(await queueOpen(page), 'false')
		assert.equal(await page.evaluate(() => window.queueClicks), 0, 'the list is never opened to read it')
		await toggle(page).click()
		await expanded(page, true)
		await page.evaluate(notices => window.setFixtureQueue(notices), [backgroundNotice, subagentNotice,
			{ text: '[Background process proc_example heartbeat #2 — still running after 60s]', actions: false },
			{ text: '[IMPORTANT: 2 background process results arrived while this session was busy.]', actions: false },
			{ text: '[IMPORTANT: 2 background subagent delegations completed.]', actions: false }])
		await settle(page)
		await expanded(page, true)
		assert.equal(await queueOpen(page), 'false', 'a notice must not open the list of a drawer the user opened')
		await toggle(page).click()
		await expanded(page, false)
		await page.evaluate(rows => window.setFixtureQueue(rows), [backgroundNotice, subagentNotice, { text: 'Invented queued prompt', actions: true }])
		await expanded(page, true)
		await queueExpanded(page, true)
	} finally { await page.close() }
})

test('a restored queue trusts the native automatic flag over notice wording in either direction', async () => {
	const wake = { text: 'Invented plugin wake', automatic: true }
	const page = await fixture({ queued: [wake] })
	try {
		await activatePlugin(page, source)
		await settle(page)
		assert.equal(await toggle(page).getAttribute('aria-expanded'), 'false')
		assert.equal(await queueOpen(page), 'false')
		await page.evaluate(rows => window.setFixtureQueue(rows), [wake, { ...backgroundNotice, automatic: false }])
		await expanded(page, true)
		await queueExpanded(page, true)
	} finally { await page.close() }
})

test('a watch limit alone or added to a folded prompt stays quiet', async () => {
	const page = await fixture({ queued: [watchNotice] })
	try {
		await activatePlugin(page, source)
		await settle(page)
		assert.equal(await queueOpen(page), 'false')
		const prompt = { text: '[draft] Example', actions: false }
		await page.evaluate(rows => window.setFixtureQueue(rows), [prompt, backgroundNotice])
		await expanded(page, true)
		await toggle(page).click()
		await expanded(page, false)
		await page.evaluate(rows => window.setFixtureQueue(rows), [prompt, backgroundNotice, watchNotice])
		await settle(page)
		assert.equal(await toggle(page).getAttribute('aria-expanded'), 'false')
	} finally { await page.close() }
})

test('a detached hold reveals its recovery controls once, not the notices beside it, even after a hidden tab returns', async () => {
	const page = await fixture({ anchor: 'session-tile:chat-a' })
	try {
		await activatePlugin(page, source)
		await expanded(page, false)
		await page.evaluate(() => {
			const dock = document.querySelector('[data-slot="composer-dock"]')
			dock.inert = true
			// renderComposerQueueSlot renders the pause separately from QueuePanel. The store still contains both.
			const hold = { id: 'held', text: 'Previous send', serverStatus: 'unknown', detachedHold: { firstDetectedAt: 1, duration: 1, deadline: 2 } }
			window.pause = rows => {
				window.setFixtureQueue(rows)
				const key = 'hermes.desktop.composerQueue.v1'
				const store = JSON.parse(localStorage.getItem(key))
				const entries = store['chat-a'] || []
				localStorage.setItem(key, JSON.stringify({ 'chat-a': [hold, ...entries] }))
				const pause = { props: { admissionId: hold.id, hold: hold.detachedHold, queueKey: 'chat-a' } }
				const queue = { props: { children: [pause, rows.length ? { props: { entries } } : null] } }
				dock.__reactProps$fixture = { children: [{ props: { children: { props: { queue } } } }] }
			}
			dock.querySelector('[data-slot="composer-status-stack"]').insertAdjacentHTML('afterbegin', '<div data-slot="status-row"><button>Check again</button></div>')
			window.pause([])
		})
		await settle(page)
		assert.equal(await toggle(page).getAttribute('aria-expanded'), 'false')
		await page.evaluate(() => { document.querySelector('[data-slot="composer-dock"]').inert = false })
		await settle(page)
		assert.equal(await page.getByText('Check again').isVisible(), true)
		await page.evaluate(notice => window.pause([notice]), backgroundNotice)
		await settle(page)
		assert.equal(await queueOpen(page), 'false')
		await toggle(page).click()
		await expanded(page, false)
		await page.evaluate(() => { document.querySelector('[data-slot="status-row"] button').textContent = 'Checking' })
		await settle(page)
		assert.equal(await toggle(page).getAttribute('aria-expanded'), 'false')
		await page.evaluate(notice => window.pause([notice, { text: 'Real queued prompt', actions: true }]), backgroundNotice)
		await expanded(page, true)
		await queueExpanded(page, true)
	} finally { await page.close() }
})

test('same-count replacements use pending admissions and storage without opening for changing notices', async () => {
	const page = await fixture({ queued: [backgroundNotice], anchor: 'session-tile:chat-a' })
	try {
		await page.evaluate(() => {
			window.pluginHost.onEvent = (type, fn) => {
				if (type === 'session.info') window.pending = fn
				return () => { if (type === 'session.info') delete window.pending }
			}
			window.replace = (text, automation) => {
				const key = 'hermes.desktop.composerQueue.v1'
				const oldValue = localStorage.getItem(key)
				const store = JSON.parse(oldValue)
				const entry = store['chat-a'][0]
				entry.text = text
				entry.id += '-next'
				if (automation !== undefined) window.pending?.({ session_id: 'chat-a', payload: { pending: [{ admission_id: entry.id, automation }] } })
				const newValue = JSON.stringify(store)
				localStorage.setItem(key, newValue)
				if (automation === undefined) window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue, storageArea: localStorage, url: location.href }))
			}
		})
		await activatePlugin(page, source)
		await expanded(page, false)
		await page.evaluate(() => window.replace('Automated wake', true))
		await settle(page)
		assert.equal(await queueOpen(page), 'false')
		await page.evaluate(() => window.replace('[draft] Invented request', false))
		await expanded(page, true)
		await toggle(page).click()
		await expanded(page, false)
		// A hidden split skips the storage event's refresh. On reveal, the same count can still mean a different prompt.
		await page.evaluate(() => { document.querySelector('[data-chat-surface]').inert = true; window.focusSession('chat-b') })
		await settle(page)
		await page.evaluate(() => window.replace('Edited in another window'))
		await settle(page)
		assert.equal(await toggle(page).getAttribute('aria-expanded'), 'false')
		await page.evaluate(() => { document.querySelector('[data-chat-surface]').inert = false; window.focusSession('chat-a') })
		await expanded(page, true)
		await page.evaluate(() => window.disposePlugin())
		assert.equal(await page.evaluate(() => Boolean(window.pending)), false)
	} finally { await page.close() }
})

test('only a changed set of prompts reveals again, and the drawer refolds once only notices remain', async () => {
	const prompt = { text: 'Invented queued prompt', actions: true }
	const page = await fixture()
	try {
		await activatePlugin(page, source)
		await expanded(page, false)
		await page.evaluate(rows => window.setFixtureQueue(rows), [prompt])
		await expanded(page, true)
		await queueExpanded(page, true)
		await toggle(page).click()
		await expanded(page, false)
		await page.evaluate(rows => window.setFixtureQueue(rows), [prompt, backgroundNotice])
		await settle(page)
		await expanded(page, false)
		await toggle(page).click()
		await expanded(page, true)
		await page.evaluate(rows => window.setFixtureQueue(rows), [prompt, backgroundNotice, subagentNotice])
		await settle(page)
		await expanded(page, true)
		await page.evaluate(rows => window.setFixtureQueue(rows), [backgroundNotice, subagentNotice, { text: 'Second invented prompt', actions: true }])
		await settle(page)
		await expanded(page, true)
		await page.evaluate(rows => window.setFixtureQueue(rows), [backgroundNotice])
		await settle(page)
		// The user opened this drawer: only an automatic reveal refolds.
		await expanded(page, true)
		await toggle(page).click()
		await expanded(page, false)
		await page.evaluate(rows => window.setFixtureQueue(rows), [backgroundNotice, prompt])
		await expanded(page, true)
		await page.evaluate(rows => window.setFixtureQueue(rows), [backgroundNotice])
		await expanded(page, false)
		await page.evaluate(rows => window.setFixtureQueue(rows), [backgroundNotice, subagentNotice])
		await settle(page)
		await expanded(page, false)
	} finally { await page.close() }
})

test('a prompt without actions or starting with a bracket still counts as a prompt', async () => {
	for (const prompt of [{ text: 'Attachment only', actions: false }, { text: '[draft] Invented queued prompt', actions: true }, { text: '[draft] Invented admitted prompt', actions: true, server: true }, { text: '[draft] Prompt with an attachment', actions: false }]) {
		const page = await fixture({ queued: [backgroundNotice] })
		try {
			await activatePlugin(page, source)
			await settle(page)
			await expanded(page, false)
			await page.evaluate(rows => window.setFixtureQueue(rows), [backgroundNotice, prompt])
			await expanded(page, true)
			await queueExpanded(page, true)
		} finally { await page.close() }
	}
})

test('a removed queue is forgotten when the same notice later returns beside an unchanged prompt', async () => {
	const page = await fixture({ queued: [backgroundNotice] }, { foldStatusStack: false })
	try {
		await activatePlugin(page, source)
		await settle(page)
		await page.evaluate(() => { window.setFirstQueue = window.setFixtureQueue; window.setFirstQueue(0) })
		await settle(page)
		await page.evaluate(nativeFixture, { scope: ['local', 'default', 'default', 'chat-b'], queued: 1 })
		await queueExpanded(page, true)
		await page.evaluate(notice => window.setFirstQueue([notice]), backgroundNotice)
		await settle(page)
		assert.deepEqual(await page.locator('.status-section-trigger').evaluateAll(nodes => nodes.map(node => node.ariaExpanded)), ['false', 'true'])
	} finally { await page.close() }
})

test('a notice in one composer stays folded while another composer holds a prompt queue of the same length', async () => {
	const page = await fixture()
	try {
		await page.evaluate(() => { window.setFirstQueue = window.setFixtureQueue })
		await page.evaluate(nativeFixture, { scope: ['local', 'default', 'default', 'chat-b'] })
		await activatePlugin(page, source)
		await settle(page)
		const grips = page.locator('[data-slot="status-drawer-toggle"]')
		await page.evaluate(() => window.setFixtureQueue(1))
		await page.waitForFunction(() => [...document.querySelectorAll('[data-slot="status-drawer-toggle"]')].map(el => el.getAttribute('aria-expanded')).join(',') === 'false,true')
		await grips.nth(1).click()
		await page.waitForFunction(() => [...document.querySelectorAll('[data-slot="status-drawer-toggle"]')].map(el => el.getAttribute('aria-expanded')).join(',') === 'false,false')
		await page.evaluate(notice => window.setFirstQueue([notice]), backgroundNotice)
		await settle(page)
		assert.deepEqual(await grips.evaluateAll(els => els.map(el => el.getAttribute('aria-expanded'))), ['false', 'false'])
		// After a reload nothing has changed yet and both drawers are folded: each composer's own session key tells the queues apart.
		await page.reload()
		const both = [JSON.stringify(['local', 'default', 'default', 'chat-a']), JSON.stringify(['local', 'default', 'default', 'chat-b'])]
		await page.evaluate(() => { location.hash = '/chat-a' })
		await page.evaluate(nativeFixture, { queued: [backgroundNotice], collapsed: both, anchor: 'workspace' })
		await page.evaluate(nativeFixture, { scope: ['local', 'default', 'default', 'chat-b'], queued: 1, collapsed: both, anchor: 'session-tile:chat-b' })
		await page.evaluate(() => {
			for (const surface of document.querySelectorAll('[data-chat-surface]')) {
				const dock = surface.firstElementChild
				dock.dataset.composerOwner = surface.dataset.composerSurfaceId = surface.dataset.sessionAnchor
				document.body.append(dock)
			}
		})
		await activatePlugin(page, source)
		await settle(page)
		assert.deepEqual(await grips.evaluateAll(els => els.map(el => el.getAttribute('aria-expanded'))), ['false', 'true'])
		// Without session anchors or a change, Hermes's folded-drawer keys still tell a folded composer's queue from an open one's.
		await page.reload()
		await page.evaluate(nativeFixture, { queued: [backgroundNotice], collapsed: [both[0]] })
		await page.evaluate(nativeFixture, { scope: ['local', 'default', 'default', 'chat-b'], queued: 1, collapsed: [both[0]] })
		await activatePlugin(page, source)
		await settle(page)
		assert.deepEqual(await grips.evaluateAll(els => els.map(el => el.getAttribute('aria-expanded'))), ['false', 'true'])
	} finally { await page.close() }
})

test('queue expansion is independent of status folding, including native closed and paused queues', async () => {
	const id = JSON.stringify(['local', 'default', 'default', 'chat-a'])
	for (const enabled of [true, false]) {
		const page = await fixture({ collapsed: [id], queued: 1, paused: true }, { foldStatusStack: !enabled, expandQueuedPrompts: enabled })
		try {
			await activatePlugin(page, source)
			await settle(page)
			await expanded(page, enabled)
			assert.equal(await page.locator('.status-section-trigger').getAttribute('aria-expanded'), String(enabled))
			if (enabled) {
				await toggle(page).click()
				await expanded(page, false)
				await toggle(page).click()
				await expanded(page, true)
				await page.evaluate(() => window.setFixtureQueue(0))
				await settle(page)
				await expanded(page, true)
			}
		} finally { await page.close() }
	}
})

test('a queue opens only its own controlled composer and unrelated activity never opens the drawer', async () => {
	const page = await fixture()
	try {
		await page.evaluate(() => { window.setFirstQueue = window.setFixtureQueue })
		await page.evaluate(nativeFixture, { scope: ['local', 'default', 'default', 'chat-b'] })
		await activatePlugin(page, source)
		await settle(page)
		const grips = page.locator('[data-slot="status-drawer-toggle"]')
		assert.deepEqual(await grips.evaluateAll(els => els.map(el => el.getAttribute('aria-expanded'))), ['false', 'false'])
		await page.evaluate(() => {
			const unrelated = document.createElement('div')
			unrelated.innerHTML = '<button aria-expanded="false"><i class="codicon codicon-layers"></i>Not a queue section</button>'
			document.querySelector('[data-slot="composer-dock"]').append(unrelated)
		})
		await settle(page)
		assert.deepEqual(await grips.evaluateAll(els => els.map(el => el.getAttribute('aria-expanded'))), ['false', 'false'])
		await page.evaluate(() => window.setFixtureQueue(1))
		await page.waitForFunction(() => [...document.querySelectorAll('[data-slot="status-drawer-toggle"]')].map(el => el.getAttribute('aria-expanded')).join(',') === 'false,true')
		await page.evaluate(() => window.switchDrawer(['local', 'default', 'default', 'chat-b']))
		await settle(page)
		assert.deepEqual(await grips.evaluateAll(els => els.map(el => el.getAttribute('aria-expanded'))), ['false', 'true'], 'focus refresh must not reveal another composer’s queue')
		await page.evaluate(() => window.setFixtureQueue(0))
		await settle(page)
		assert.deepEqual(await grips.evaluateAll(els => els.map(el => el.getAttribute('aria-expanded'))), ['false', 'false'])
		await page.evaluate(() => window.setFirstQueue(1))
		await page.waitForFunction(() => [...document.querySelectorAll('[data-slot="status-drawer-toggle"]')].map(el => el.getAttribute('aria-expanded')).join(',') === 'true,false')
	} finally { await page.close() }
})

test('queue and status switches apply independently without reload and persist separately', async () => {
	const page = await fixture({}, { foldStatusStack: false, expandQueuedPrompts: false })
	const queueLabel = 'Queued prompts: expand list by default'
	try {
		await activatePlugin(page, source)
		await settings(page)
		await page.evaluate(() => window.setFixtureQueue(1))
		await settle(page)
		await expanded(page, true)
		assert.equal(await page.locator('.status-section-trigger').getAttribute('aria-expanded'), 'false')
		await page.getByRole('switch', { name: queueLabel, exact: true }).click()
		await page.waitForFunction(() => document.querySelector('.status-section-trigger')?.getAttribute('aria-expanded') === 'true')
		assert.equal(await page.getByRole('switch', { name: label, exact: true }).getAttribute('aria-checked'), 'false')
		await page.getByRole('switch', { name: label, exact: true }).click()
		await expanded(page, true)
		await page.getByRole('switch', { name: queueLabel, exact: true }).click()
		await page.locator('.status-section-trigger').click()
		await page.evaluate(() => window.setFixtureQueue(2))
		await settle(page)
		assert.equal(await page.locator('.status-section-trigger').getAttribute('aria-expanded'), 'false')
		await page.reload()
		await page.evaluate(nativeFixture, { queued: 1 })
		await activatePlugin(page, source)
		await settings(page)
		assert.equal(await page.getByRole('switch', { name: queueLabel, exact: true }).getAttribute('aria-checked'), 'false')
		assert.equal(await page.getByRole('switch', { name: label, exact: true }).getAttribute('aria-checked'), 'true')
		assert.equal(await page.locator('.status-section-trigger').getAttribute('aria-expanded'), 'false')
	} finally { await page.close() }
})

const queueLabel = 'Queued prompts: expand list by default'
const queueExpanded = (page, value) => page.waitForFunction(value => document.querySelector('.status-section-trigger')?.getAttribute('aria-expanded') === String(value), value)

test('editing a draft does not search the status drawer or the tool transcript', async () => {
	const page = await fixture()
	try {
		await page.evaluate(countSearches)
		await activatePlugin(page, source)
		await page.evaluate(() => document.querySelector('[data-slot="composer-dock"]').insertAdjacentHTML('beforeend', '<div data-slot="composer-rich-input" contenteditable="true">Start</div>'))
		await settle(page)
		await page.evaluate(() => window.searches.reset())
		await page.locator('[contenteditable]').pressSequentially('draft')
		await page.evaluate(() => document.querySelector('[contenteditable]').insertAdjacentHTML('beforeend', '<span> @file</span>'))
		await settle(page)
		assert.deepEqual(await page.evaluate(() => ['status-drawer-toggle', 'data-tool-', 'status-row-actions', 'aui_assistant-message-content'].map(s => window.searches(s))), [0, 0, 0, 0])
		await page.evaluate(() => window.setFixtureQueue(1))
		await queueExpanded(page, true)
	} finally { await page.close() }
})

test('one delivery of many changes in a composer searches its dock once and leaves the other composer alone', async () => {
	const page = await fixture()
	try {
		await page.evaluate(() => { window.setFirstQueue = window.setFixtureQueue })
		await page.evaluate(nativeFixture, { scope: ['local', 'default', 'default', 'chat-b'] })
		await page.evaluate(countSearches)
		await activatePlugin(page, source)
		await settle(page)
		const grips = page.locator('[data-slot="status-drawer-toggle"]')
		assert.deepEqual(await grips.evaluateAll(els => els.map(el => el.getAttribute('aria-expanded'))), ['false', 'false'])
		await page.evaluate(() => {
			window.searches.reset()
			const [first, second] = document.querySelectorAll('[data-slot="composer-dock"]')
			window.docks = { first, second }
			// An independent observer with the plugin's options sees the same deliveries; count those touching the first dock.
			window.deliveries = 0
			new MutationObserver(records => { if (records.some(record => first.contains(record.target))) window.deliveries++ }).observe(document, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['aria-expanded', 'inert', 'aria-hidden'] })
			// Activity rows appear and stream text while a prompt is queued, all in one task.
			const stack = first.querySelector('[data-slot="composer-status-stack"]')
			const rows = Array.from({ length: 5 }, (_, i) => {
				const row = document.createElement('div')
				row.textContent = `Invented activity ${i}`
				stack.append(row)
				return row
			})
			for (const row of rows) row.firstChild.nodeValue += ' (running)'
			window.setFirstQueue(1)
		})
		// Read the grips without a selector search of the kind being counted.
		await page.waitForFunction(() => [...document.getElementsByTagName('button')].filter(el => el.dataset.slot === 'status-drawer-toggle').map(el => el.getAttribute('aria-expanded')).join(',') === 'true,false')
		await queueExpanded(page, true)
		await settle(page)
		const counts = await page.evaluate(() => ({ first: window.searches('status-drawer-toggle', window.docks.first), second: window.searches('status-drawer-toggle', window.docks.second), all: window.searches('status-drawer-toggle'), deliveries: window.deliveries }))
		console.log(`status grip searches for ${counts.deliveries} deliveries in one dock: ${JSON.stringify(counts)}`)
		assert.deepEqual(counts, { first: counts.deliveries, second: 0, all: counts.deliveries, deliveries: counts.deliveries })
		assert.ok(counts.deliveries > 0)
	} finally { await page.close() }
})

test('with status defaults off, nothing is searched, manual opens persist, and re-enabling applies without overriding them', async () => {
	const page = await fixture({}, { foldStatusStack: false, expandQueuedPrompts: false })
	try {
		await page.evaluate(countSearches)
		await activatePlugin(page, source)
		await expanded(page, true)
		// While off, an explicit close then open is still saved for this exact scope.
		await toggle(page).click()
		await expanded(page, false)
		await toggle(page).click()
		await expanded(page, true)
		await settle(page)
		await page.evaluate(() => window.setFixtureQueue(1))
		await settle(page)
		const searches = await page.evaluate(() => window.searches('status-drawer-toggle'))
		console.log(`status grip searches with both defaults off: ${searches}`)
		assert.equal(searches, 0)
		assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), opensKey), [JSON.stringify(['local', 'default', 'default', 'chat-a'])])
		assert.equal(await page.locator('.status-section-trigger').getAttribute('aria-expanded'), 'false')
		await settings(page)
		await page.getByRole('switch', { name: queueLabel, exact: true }).click()
		await queueExpanded(page, true)
		await page.getByRole('switch', { name: label, exact: true }).click()
		await page.evaluate(() => window.setFixtureQueue(0))
		await settle(page)
		await expanded(page, true)
	} finally { await page.close() }
})

test('switching queue expansion off and on again reopens a queue collapsed meanwhile', async () => {
	const page = await fixture({ queued: 1 }, { foldStatusStack: false })
	try {
		await activatePlugin(page, source)
		await queueExpanded(page, true)
		await settings(page)
		await page.getByRole('switch', { name: queueLabel, exact: true }).click()
		await page.locator('.status-section-trigger').click()
		await queueExpanded(page, false)
		await settle(page)
		await page.getByRole('switch', { name: queueLabel, exact: true }).click()
		await queueExpanded(page, true)
	} finally { await page.close() }
})

test('native drawer storage is reread at every click boundary but parsed only when its text changes', async () => {
	const page = await fixture()
	try {
		await page.evaluate(key => {
			// Malformed storage reads as no closed drawer; the fixture's next native click replaces it.
			localStorage.setItem(key, '[not json')
			window.storage = { reads: 0, parses: 0 }
			const raws = new Set()
			const { getItem } = Storage.prototype
			Storage.prototype.getItem = function (name) {
				const raw = getItem.call(this, name)
				if (name === key) { window.storage.reads++; raws.add(raw) }
				return raw
			}
			const { parse } = JSON
			JSON.parse = (text, ...rest) => {
				if (raws.has(text)) window.storage.parses++
				return parse(text, ...rest)
			}
		}, nativeKey)
		await activatePlugin(page, source)
		await expanded(page, false)
		for (const open of [true, false, true]) {
			await toggle(page).click()
			await expanded(page, open)
		}
		await settle(page)
		const clicks = await page.evaluate(() => window.clicks.length)
		const { reads, parses } = await page.evaluate(() => window.storage)
		console.log(`native drawer storage for ${clicks} clicks: ${reads} reads, ${parses} parses`)
		// Each click is read before and after; consecutive boundaries share a text, which is parsed once.
		assert.deepEqual({ reads, parses }, { reads: 2 * clicks, parses: clicks + 1 })
		assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), opensKey), [JSON.stringify(['local', 'default', 'default', 'chat-a'])], 'the last explicit open is the saved choice')
	} finally { await page.close() }
})
