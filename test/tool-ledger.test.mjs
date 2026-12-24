import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { before, after, test } from 'node:test'
import { activatePlugin, countSearches } from './plugin-host.mjs'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const source = await readFile(process.env.PLUGIN_SOURCE || new URL('../plugin.js', import.meta.url), 'utf8')
let browser
before(async () => { browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}) }) })
after(async () => { await browser?.close() })

async function fixture(t, reducedMotion = 'no-preference') {
	const page = await browser.newPage({ reducedMotion })
	t.after(() => page.close())
	page.setDefaultTimeout(4000)
	await page.route('https://fixture.invalid/**', route => route.fulfill({ contentType: 'text/html', body: '<header></header><main data-slot="aui_assistant-message-content"></main>' }))
	await page.goto('https://fixture.invalid/')
	await page.evaluate(() => { window.ledgerFixture = true })
	await activatePlugin(page, source)
	await page.evaluate(() => {
		window.mountContribution('tool-ledgers', document.querySelector('header'))
		const { createRoot, jsx } = window.pluginReact
		const root = createRoot(document.querySelector('main'))
		// Like Desktop, a closed drawer receives the effective part but mounts no body DOM.
		const Drawer = () => null
		window.requests = []
		window.pending = {}
		function ToolEntry({ part }) {
			const [state, update] = window.pluginReact.useState({})
			const glyph = part.toolName === 'terminal' && jsx('span', { 'data-slot': 'tool-glyph', children: jsx('svg', { 'aria-hidden': true }) })
			const title = jsx('span', { 'data-slot': 'tool-title', children: part.args.command || part.toolName })
			// The live clock can tick without changing the stored start that defines a Tree batch.
			const start = part.startedAt && jsx('span', { 'data-slot': 'timeline-timestamp', children: jsx('time', { dateTime: part.startedAt }) })
			const header = window.pluginReact.jsxs('div', { children: [glyph, title, start, jsx('time', { dateTime: part.timestamp })] })
			const id = part.resultRowId
			if (!id) return jsx('div', { 'data-tool-row': '', children: header })
			const onShowAll = () => {
				window.requests.push(id)
				update({ previewLoading: true })
				window.pending[id] = result => update(result ? { part: { ...part, result, resultTruncated: false } } : { previewError: 'Offline' })
			}
			const body = jsx(Drawer, { part, isTruncatedPreview: !state.part, onShowAll: state.part ? undefined : onShowAll, ...state })
			return window.pluginReact.jsxs('div', { 'data-tool-row': '', children: [header, jsx(Drawer, { children: body })] })
		}
		// ConnectorExecution gives each labelled row a suffixed ID. Keep the original envelope on its owner, not on ToolEntry.
		const ToolFallback = part => jsx(ToolEntry, { part })
		function ConnectorExecution({ args, toolCallId, result }) {
			return args.hermes_tool_labels.map(({ name, text }, i) => jsx(ToolFallback, {
				type: 'tool-call', toolCallId: `${toolCallId}:${i}`, toolName: text, innerToolName: name,
				args: args.calls[i]?.arguments ?? args, result: result.results?.[i] ?? result
			}, `${toolCallId}:${i}`))
		}
		const entry = part => part.args?.hermes_tool_labels
			? jsx(ConnectorExecution, part, part.toolCallId)
			: jsx(ToolEntry, { part: { type: 'tool-call', ...part } }, part.toolCallId)
		window.drawParts = parts => root.render(parts.map(part => part ? entry(part) : jsx('div', { 'data-delegate-card': '', children: 'Delegation' }, 'card')))
		window.response = () => {
			const group = document.createElement('section')
			group.dataset.slot = 'aui_response-group'
			document.body.append(group)
			return parts => {
				const bubble = document.createElement('section')
				bubble.dataset.slot = 'aui_assistant-message-root'
				bubble.innerHTML = '<div data-slot="aui_assistant-message-content"></div><span data-slot="timeline-timestamp">12:34</span><div data-slot="aui_msg-footer"><button>Copy</button></div>'
				group.append(bubble)
				const content = bubble.firstElementChild, root = createRoot(content)
				bubble.draw = calls => root.render(calls.map(entry))
				bubble.draw(parts)
				return bubble
			}
		}
		window.drawTools = names => root.render(names.map((toolName, index) => jsx(ToolEntry, {
			part: { type: 'tool-call', toolCallId: String(index), toolName, args: { query: `request ${index}` }, result: 'ok' }
		}, index)))
		window.draw = (count, edits = 0) => {
			const rows = Array.from({ length: count + edits }, (_, i) => {
				const call = i < count ? { toolName: 'terminal', args: { command: `echo ${i}` }, result: { exit_code: 0, output: `out ${i}` } }
					: { toolName: 'patch', args: { path: 'demo' }, result: { success: true, diff: '@@ -1 +1 @@\n-old\n+new' } }
				return jsx(ToolEntry, { part: { type: 'tool-call', toolCallId: `${call.toolName}-${i}`, ...call } }, i)
			})
			root.render(rows.length === 1 ? rows[0] : jsx('div', { 'data-tool-group': '', children: rows }))
		}
		window.rolls = []
		const animate = Element.prototype.animate
		Element.prototype.animate = function (frames, options) {
			if (this.closest('.hl-digit')) window.rolls.push([this.textContent, frames[0].transform, frames[1].transform])
			return animate.call(this, frames, options)
		}
	})
	return page
}

test('one layout choice switches mounted calls without an animation setting', async t => {
	const page = await fixture(t)
	await page.evaluate(() => { window.draw(2); window.mountPluginSettings() })
	const layout = page.getByRole('group', { name: 'Tool call layout' })
	const select = name => layout.getByRole('radio', { name, exact: true }).click()
	const motion = page.getByRole('switch', { name: 'Ledger: animate changes' })
	await page.locator('[data-hl-tool=terminal]').waitFor()
	assert.deepEqual(await layout.getByRole('radio', { name: 'Ledger' }).isChecked(), true)
	assert.equal(await motion.count(), 0)
	await select('Tree')
	assert.equal(await page.locator('[data-hermes-tree-head] button').getAttribute('aria-expanded'), 'true')
	assert.equal(await page.locator('[data-hermes-ledger-covered], [data-hermes-ledger]').count(), 0)
	assert.equal(await motion.count(), 0)
	await select('Off')
	assert.equal(await page.locator('[data-hermes-tree-head], [data-hermes-ledger]').count(), 0)
	assert.equal(await page.locator('[data-tool-row]:visible').count(), 2)
	await select('Ledger')
	await page.locator('[data-hl-tool=terminal]').waitFor()
	assert.equal(await motion.count(), 0)
	assert.equal(await page.locator('[data-tool-row]:visible').count(), 0)
})

test('switching layouts under Settings restores settled rows when the same pane is uncovered', async t => {
	const page = await fixture(t)
	await page.evaluate(() => {
		const cover = document.createElement('section')
		document.body.append(cover)
		cover.append(document.querySelector('main'))
		window.draw(2)
		window.mountPluginSettings()
	})
	await page.locator('[data-hl-tool=terminal]').waitFor()
	const cover = page.locator('section:has(> main)')
	for (const name of ['Tree', 'Ledger']) {
		await cover.evaluate(el => { el.inert = true; el.setAttribute('aria-hidden', 'true') })
		await page.getByRole('radio', { name, exact: true }).check()
		await cover.evaluate(el => { el.inert = false; el.removeAttribute('aria-hidden') })
		if (name === 'Tree') {
			// This fixture has no native geometry tokens. Exercise the mounted toggle; the Webapp checks the hit target.
			const head = page.locator('[data-hermes-tree-head] button')
			await head.evaluate(button => button.click())
			assert.equal(await head.getAttribute('aria-expanded'), 'false')
		} else await page.locator('[data-hl-tool=terminal]').click()
	}
	await page.locator('.hl-toggle').first().waitFor()
})

test('Tree reuses the service and operation artwork, preserves status and restores native glyphs on Off', async t => {
	const page = await fixture(t)
	await page.evaluate(() => { window.drawTools(['terminal', 'hindsight_reflect', 'hindsight_recall']); window.mountPluginSettings() })
	const select = name => page.getByRole('group', { name: 'Tool call layout' }).getByRole('radio', { name }).click()
	const paths = selector => page.locator(selector).evaluateAll(nodes => nodes.map(n => n.getAttribute('d')))
	const logo = await page.locator('.hl-logo').evaluate(el => el.style.maskImage)
	const actions = await paths('.hl-tools svg path')
	await select('Tree')
	const glyph = page.locator('[data-slot=tool-glyph]')
	const icon = page.locator('[data-hermes-tree-icon=terminal]')
	assert.equal(await glyph.isVisible(), false)
	assert.equal(await icon.isVisible(), true)
	assert.deepEqual(await paths('[data-hermes-tree-icon] svg path'), actions)
	assert.equal(await page.locator('[data-hermes-tree-icon=hindsight_reflect] > span').evaluate(el => el.style.maskImage), logo)
	await glyph.evaluate(el => el.firstChild.setAttribute('aria-label', 'Error'))
	assert.equal(await glyph.isVisible(), true)
	assert.equal(await icon.isVisible(), false)
	await glyph.evaluate(el => el.firstChild.removeAttribute('aria-label'))
	await select('Off')
	assert.equal(await page.locator('[data-hermes-tree-icon]').count(), 0)
	assert.equal(await glyph.isVisible(), true)
})

test('resource reads dim only the lower layers and file links keep their inset in Ledger and Tree', async t => {
	const page = await fixture(t, 'reduce')
	const names = ['mcp__myvitibot__list_resources', 'mcp__myvitibot__read_resource', 'mcp__slack__read_resource', 'mcp__slack__slack_get_file_upload_url', 'kanban_attach_url']
	await page.evaluate(names => { window.drawTools(names); window.mountPluginSettings() }, names)
	const artwork = selector => page.locator(selector).evaluateAll(icons => icons.map(svg => [...svg.querySelectorAll('path')].map(path => ({
		d: path.getAttribute('d'), opacity: getComputedStyle(path).opacity, width: getComputedStyle(path).strokeWidth, transform: path.getAttribute('transform')
	}))))
	await page.locator('[data-hl-tool=kanban_attach_url]').waitFor()
	const actions = await artwork('[data-hl-tool] > svg')
	const [list, read, slackRead, upload, attachment] = actions
	assert.deepEqual(list.map(layer => layer.opacity), ['1', '1'])
	assert.deepEqual(read.map(layer => layer.opacity), ['1', '0.3'])
	assert.deepEqual(read.map(layer => layer.d), list.map(layer => layer.d))
	assert.deepEqual(slackRead, read)
	assert.deepEqual(upload, attachment)
	assert.ok(upload[1].transform && parseFloat(upload[1].width) < parseFloat(upload[0].width))
	await page.locator('[data-hl-family=slack]').click()
	assert.deepEqual(await artwork('.hl-operation > svg'), [slackRead, upload])
	await page.getByRole('radio', { name: 'Tree', exact: true }).check()
	await page.locator('[data-hermes-tree-icon=kanban_attach_url]').waitFor()
	assert.deepEqual(await artwork('[data-hermes-tree-icon] > svg:last-child'), actions)
})

test('tool counters are compact, distinct and accessible even for extensions without custom artwork', async t => {
	const page = await fixture(t)
	const names = ['terminal', 'search_files', 'hindsight_recall', 'hindsight_reflect', 'mcp__example__read_resource', 'mcp__example__unexpected', 'future_tool', 'another_tool']
	await page.evaluate(names => window.drawTools(names), names)
	const tools = page.locator('[data-hl-tool]')
	await tools.last().waitFor()
	assert.deepEqual(await tools.allTextContents(), names.map(() => '1'))
	assert.deepEqual(await tools.evaluateAll(buttons => buttons.map(button => button.title)), names.map(name => `${name} · 1`))
	const icons = await tools.locator('svg').evaluateAll(nodes => nodes.map(node => node.innerHTML))
	assert.equal(icons.length, names.length)
	assert.equal(new Set(icons.slice(0, -1)).size, names.length - 1)
	await page.getByRole('button', { name: 'another_tool · 1' }).click()
	assert.match(await page.locator('.hl-level').innerText(), /request 7/)
	await page.getByRole('button', { name: 'future_tool · 1' }).click()
	await page.locator('[data-hl-operation=future_tool]').waitFor()
	assert.match(await page.locator('.hl-level').innerText(), /request 6/)
})

test('standalone tools use the full group gap without extra dividers', async t => {
	const page = await fixture(t)
	await page.evaluate(() => window.drawTools(['terminal', 'memory', 'hindsight_recall', 'hindsight_reflect', 'read_file']))
	const tools = page.locator('.hl-tools')
	await tools.waitFor()
	const layout = await tools.evaluate(node => {
		const boxes = Array.from(node.children, el => el.getBoundingClientRect())
		const [a, b] = Array.from(node.querySelectorAll('.hl-operations [data-hl-tool]'), el => el.getBoundingClientRect())
		return {
			between: boxes.slice(1).map((box, i) => box.left - boxes[i].right),
			dividers: Array.from(node.children).filter(el => getComputedStyle(el, '::before').borderInlineStartWidth !== '0px').length,
			within: b.left - a.right,
			markGap: a.left - node.querySelector('.hl-mark').getBoundingClientRect().right
		}
	})
	assert.deepEqual(layout, { between: [20, 20, 20], dividers: 0, within: 4, markGap: 4 })
})

test('service marks group interleaved calls without merging operations or renumbering history', async t => {
	const page = await fixture(t)
	const calls = ['hindsight_recall', 'mcp__slack__slack_read_channel', 'memory', 'hindsight_reflect', 'mcp__slack__slack_search_public', 'mcp__elk__get', 'mcp__myvitibot__get', 'hindsight_recall']
	await page.evaluate(names => window.drawTools(names), calls)
	const marks = page.locator('.hl-logo')
	await marks.last().waitFor()
	const images = await marks.evaluateAll(async nodes => Promise.all(nodes.map(async logo => {
		const style = getComputedStyle(logo)
		const img = new Image()
		img.src = style.maskImage.slice(5, -2)
		await img.decode()
		const { width, height } = logo.getBoundingClientRect()
		return { src: img.src, distortion: Math.abs(width - height * img.naturalWidth / img.naturalHeight), monochrome: style.backgroundColor === style.color }
	})))
	assert.equal(images.length, 4)
	assert.equal(new Set(images.map(image => image.src)).size, 4)
	assert.ok(images.every(image => image.src.startsWith('data:image/png;base64,') && image.monochrome && image.distortion < 0.02))
	assert.equal(await page.locator('.hl-family [data-hl-tool=memory]').count(), 0)
	const hindsight = page.getByRole('button', { name: /Hindsight · 3/ })
	assert.equal(await hindsight.locator('button').count(), 0)
	assert.deepEqual(await hindsight.locator('[data-hl-tool]').allTextContents(), ['2', '1'])
	await hindsight.locator('[data-hl-tool=hindsight_reflect]').click()
	assert.deepEqual(await page.locator('.hl-ordinal').allTextContents(), ['#1', '#4', '#8'])
	assert.deepEqual(await page.locator('.hl-operation').allTextContents(), ['Recall', 'Reflect', 'Recall'])
	assert.equal(await page.locator('.hl-operation svg').count(), 3)
	await page.getByRole('button', { name: '#4 Reflect request 3' }).click()
	assert.equal(await page.locator('.hl-output').textContent(), 'ok')
	await hindsight.locator('[data-hl-tool=hindsight_recall]').click()
	assert.equal(await hindsight.getAttribute('aria-expanded'), 'false')
	await page.locator('[data-hl-family=slack] .hl-mark').click()
	assert.deepEqual(await page.locator('.hl-ordinal').allTextContents(), ['#2', '#5'])
	await hindsight.focus()
	await page.keyboard.press('Enter')
	await page.locator('[data-hl-open-family=hindsight]').waitFor()
	assert.equal(await hindsight.getAttribute('aria-expanded'), 'true')
	assert.deepEqual(await page.locator('.hl-ordinal').allTextContents(), ['#1', '#4', '#8'])
})

test('collapsed counters show failed attempts per action without adding a separate disclosure or filtering the group', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => window.drawParts([
		{ toolName: 'terminal', args: { command: 'grep missing file' }, result: { exit_code: 1, error: null } },
		{ toolName: 'terminal', args: { command: 'first attempt' }, result: { error: 'Timed out' } },
		{ toolName: 'hindsight_recall', args: { query: 'first' }, result: { ok: false } },
		{ toolName: 'hindsight_reflect', args: { query: 'other' }, result: { success: true } },
		{ toolName: 'hindsight_recall', args: { query: 'retry' }, result: { ok: true } },
		{ toolName: 'terminal', args: { command: 'second attempt' }, interrupted: true },
		{ toolName: 'terminal', args: { command: 'retry' }, result: { exit_code: 0 } },
		{ toolName: 'web_extract', args: {}, result: { results: [{ error: 'Offline' }, { error: 'Not found' }, { content: 'ok' }] } },
		{ toolName: 'future_tool', args: {}, isError: true, result: 'Rejected' },
		{ toolName: 'execute_code', args: {}, result: { status: 'error' } }
	].map((part, i) => ({ ...part, toolCallId: String(i) }))))
	const tools = page.locator('.hl-tools')
	await tools.waitFor()
	assert.deepEqual(await tools.locator('[data-hl-tool]').allTextContents(), ['4!2', '2!1', '1', '1!1', '1!1', '1!1'])
	assert.equal(await tools.getByRole('button').count(), 5)
	assert.equal(await page.locator('.hl-panel').count(), 0)
	const terminal = tools.getByRole('button', { name: 'terminal · 4, 2 failed attempts' })
	assert.ok(await terminal.locator('.hl-failed').isVisible())
	await terminal.locator('.hl-failed').click()
	assert.deepEqual(await page.locator('.hl-ordinal').allTextContents(), ['#1', '#2', '#6', '#7'])
	const failedRows = page.locator('.hl-line:has(.hl-failed) .hl-ordinal')
	assert.deepEqual(await failedRows.allTextContents(), ['#2', '#6'])
	await tools.getByRole('button', { name: /Hindsight.*Recall 2, 1 failed attempt, Reflect 1/ }).locator('.hl-failed').click()
	assert.deepEqual(await page.locator('.hl-ordinal').allTextContents(), ['#3', '#4', '#5'])
	assert.deepEqual(await failedRows.allTextContents(), ['#3'])
})

test('expanded searches mark only the failed row before opening its output', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => window.drawParts([
		{ toolName: 'search_files', toolCallId: 'missing', args: { pattern: 'not_found', path: 'tools/file_tools.py' }, result: { error: 'Path not found' } },
		{ toolName: 'search_files', toolCallId: 'retry', args: { pattern: 'not_found', path: 'tools' }, result: { total_count: 0 } }
	]))
	const counter = page.locator('[data-hl-tool=search_files]')
	assert.equal(await counter.textContent(), '2!1')
	await counter.click()
	assert.equal(await page.locator('.hl-output').count(), 0)
	assert.deepEqual(await page.locator('.hl-line:has(.hl-failed) .hl-ordinal').allTextContents(), ['#1'])
	assert.ok(await page.locator('.hl-line .hl-failed').isVisible())
	await page.getByRole('button', { name: '#1 Failed: not_found · tools/file_tools.py' }).click()
	assert.equal(await page.locator('.hl-output').textContent(), 'Path not found')
})

test('compact labels mark failures even when a tool has no detail button', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => window.drawParts([
		{ toolName: 'skill_view', toolCallId: 'miss', args: { name: 'missing' }, result: { error: 'Unknown skill' } },
		{ toolName: 'skill_view', toolCallId: 'hit', args: { name: 'found' }, result: { success: true } },
		{ toolName: 'browser_vault', toolCallId: 'vault', args: { action: 'list' }, result: { success: false } }
	]))
	await page.locator('[data-hl-tool=skill_view]').click()
	const strip = page.locator('.hl-strip')
	assert.deepEqual(await strip.locator('button:has(.hl-failed)').allTextContents(), ['missing!'])
	await page.locator('[data-hl-tool=browser_vault]').click()
	assert.equal(await strip.textContent(), 'list!')
	assert.equal(await strip.getByRole('button').count(), 0)
})

test('declined schedules do not count as failures, but a real error in the same batch still counts', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => {
		const skipped = { success: false, declined: true, error: 'Left out by the user' }
		const batch = result => ({ success: false, results: [skipped, result] })
		window.drawParts([skipped, batch({ success: true }), batch({ success: false, error: 'Offline' })].map((result, i) => ({
			toolName: i ? 'tool_call' : 'cronjob_manage', toolCallId: String(i), args: {}, result, isError: true
		})))
	})
	assert.equal(await page.locator('[data-hl-tool=cronjob_manage]').textContent(), '1')
	const batches = page.locator('[data-hl-tool=tool_call]')
	assert.equal(await batches.textContent(), '2!1')
	await batches.click()
	assert.equal(await page.locator('.hl-line:has(.hl-failed) .hl-ordinal').textContent(), '#3')
})

test('an unanswered app action stays distinct from a definite failure in the counter and call list', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => window.drawParts(['OUTCOME_UNKNOWN', 'TOOL_NOT_ALLOWED'].map((code, i) => ({
		toolName: 'connectors__notion__UPDATE_PAGE', toolCallId: String(i), args: {}, isError: true, result: { error: { code, message: 'No reply' } }
	}))))
	const counter = page.locator('[data-hl-tool=connectors__notion__UPDATE_PAGE]')
	assert.match(await counter.innerText(), /Outcome unknown/)
	assert.equal(await counter.locator('.hl-failed').textContent(), '!1')
	await counter.click()
	await page.locator('.hl-line').first().waitFor()
	assert.match(await page.locator('.hl-line').first().innerText(), /Outcome unknown/)
	assert.equal(await page.locator('.hl-line:has(.hl-failed) .hl-ordinal').textContent(), '#2')
})

test('extension error envelopes count meaningful failures, not empty fields or errors in returned data', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => window.drawParts([
		{ errors: ['Denied'] }, { exception: 'Timeout' }, { failure: { message: 'Rejected' } },
		{ error: ' none ' }, { error: [] }, { errors: [false, null, 'OK'] }, { error: {} },
		{ error: 'null', stderr: 'progress' }, { output: { error: 'log record' } }
	].map((result, i) => ({ toolName: i < 3 ? 'extension_a' : 'extension_b', toolCallId: String(i), args: {}, result }))))
	assert.equal(await page.locator('[data-hl-tool=extension_a]').textContent(), '3!3')
	assert.equal(await page.locator('[data-hl-tool=extension_b]').textContent(), '6')
})

test('a pending call can report a failure and receive a corrected result without changing the total or opening the Ledger', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => {
		window.updateCall = (timestamp, fields) => window.drawParts([{ toolName: 'read_file', toolCallId: 'live', args: { path: 'example' }, timestamp, ...fields }])
		window.updateCall('start')
	})
	const counter = page.locator('[data-hl-tool=read_file]')
	assert.equal(await counter.textContent(), '1')
	await page.evaluate(() => window.updateCall('end', { result: '{"success":false}' }))
	await counter.locator('.hl-failed').waitFor()
	assert.equal(await counter.textContent(), '1!1')
	assert.equal(await counter.getAttribute('aria-expanded'), 'false')
	await page.evaluate(() => window.updateCall('saved', { isError: true, result: { success: true, content: 'ok' } }))
	await counter.locator('.hl-failed').waitFor({ state: 'detached' })
	assert.equal(await counter.textContent(), '1')
})

test('same-time trees separated by a card remember independent folds on remount', async t => {
	const page = await fixture(t)
	await page.evaluate(() => {
		window.mountPluginSettings()
		const row = toolCallId => ({ toolCallId, toolName: 'terminal', args: {}, result: 'ok', startedAt: '2026-12-01T10:00:00Z' })
		window.remount = () => window.drawParts([row('a'), row('b'), null, row('c'), row('d')])
		window.remount()
	})
	await page.getByRole('radio', { name: 'Tree', exact: true }).click()
	const trees = page.locator('[data-hermes-tree-head] button')
	await trees.first().evaluate(button => button.click())
	await page.evaluate(() => window.drawParts([]))
	await trees.first().waitFor({ state: 'detached' })
	await page.evaluate(() => window.remount())
	await trees.nth(1).waitFor({ state: 'attached' })
	assert.deepEqual(await trees.evaluateAll(nodes => nodes.map(n => n.ariaExpanded)), ['false', 'true'])
})

test('device-specific file histories keep identical paths and rejected retries separate', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => window.drawParts([
		{ toolCallId: 'miss', toolName: 'patch', args: { path: 'a', device: 'user' }, result: { error: 'Rejected' } },
		{ toolCallId: 'agent', toolName: 'write_file', args: { path: 'a' }, result: { success: true, resolved_path: '/src/a', diff: '@@ -1 +1 @@\n-old\n+server' } },
		{ toolCallId: 'retry', toolName: 'patch', args: { path: 'a', device: 'user' }, result: { success: true, resolved_path: '/src/a', diff: '@@ -1 +1,2 @@\n-old\n+local\n+extra' } },
		{ toolCallId: 'read', toolName: 'read_file', args: { path: '/src/a', device: 'user' }, result: { content: 'local' } }
	]))
	const files = page.locator('[data-hl-file]')
	await files.first().waitFor()
	assert.equal(await files.count(), 2)
	const local = files.filter({ hasText: 'Your computer' })
	assert.match(await local.textContent(), /a!1\+2−1$/)
	assert.match(await files.filter({ hasNotText: 'Your computer' }).textContent(), /a\+1−1$/)
	await local.click()
	await page.locator('.hl-strip button').last().click()
	assert.match(await page.locator('.hl-output').textContent(), /\+local/)
	await page.locator('[data-hl-tool=read_file]').click()
	assert.match(await page.locator('.hl-preview').textContent(), /Your computer.*\/src\/a/)
})

test('an edits-only run has no duplicate counter or empty tool column', async t => {
	const page = await fixture(t)
	await page.evaluate(() => window.draw(0, 3))
	const files = page.locator('[data-hl-file]')
	await files.waitFor()
	assert.equal(await page.locator('.hl-tools, [data-hl-attempt]').count(), 0)
	assert.equal(await files.textContent(), 'demo×3+3−3')
	await files.click()
	assert.equal(await page.locator('.hl-strip button').count(), 3)
	await page.locator('.hl-strip button').last().click()
	assert.match(await page.locator('.hl-output').textContent(), /-old\n\+new/)
})

test('failed edits stay with their file through retries without adding lines or successful edits', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => {
		const patch = '*** Begin Patch\n*** Update File: docs/demo.md\n@@\n-old\n+new\n*** End Patch'
		const result = { success: true, files_modified: ['/repo/docs/demo.md'], diff: '@@ -1 +1 @@\n-old\n+new' }
		const calls = [
			{ toolCallId: 'miss', toolName: 'patch', args: { patch }, result: { error: 'First miss' } },
			{ toolCallId: 'retry', toolName: 'patch', args: { patch }, result },
			{ toolCallId: 'write', toolName: 'write_file', args: { path: '/repo/docs/demo.md' }, result: { error: 'Write rejected' } },
			{ toolCallId: 'again', toolName: 'patch', args: { path: '/repo/docs/demo.md' }, result },
			{ toolCallId: 'other', toolName: 'patch', args: { path: 'other/demo.md' }, result: { success: false } },
			{ toolCallId: 'batch', toolName: 'patch', args: { patch: '*** Begin Patch\n*** Update File: a\n*** Delete File: b\n*** End Patch' }, result: { error: 'Batch rejected' } }
		]
		window.drawParts(calls.slice(0, 1))
		window.retry = () => window.drawParts(calls)
	})
	const files = page.locator('[data-hl-file]')
	await files.first().click()
	const strip = page.locator('.hl-strip button')
	await strip.first().click()
	await page.evaluate(() => window.retry())
	await files.nth(1).waitFor()
	assert.match(await page.locator('.hl-output').textContent(), /First miss/)
	assert.deepEqual(await files.allTextContents(), ['/repo/docs/demo.md×2!2+2−2', 'other/demo.md!1'])
	assert.equal(await page.locator('[data-hl-attempt=failed]').textContent(), '1 failed edit')
	assert.deepEqual(await strip.allTextContents(), ['1!', '2+1−1', '3!', '4+1−1'])
	await strip.nth(2).click()
	assert.match(await page.locator('.hl-output').textContent(), /Write rejected/)
	await strip.nth(1).click()
	assert.match(await page.locator('.hl-output').textContent(), /-old\n\+new/)
})

test('only attribute a rejected batch to a single validated patch target, not filenames in diagnostics', async t => {
	const page = await fixture(t)
	const targets = await page.evaluate(() => {
		const patch = '*** Begin Patch\n*** Update File: a/file.txt\n@@\n-old\n+new\n*** Delete File: b/file.txt\n*** End Patch'
		const first = '  • /repo/a/file.txt: hunk 1 (no hint) not found'
		const second = '  • /repo/b/file.txt: file not found for deletion'
		return [first + '\n  L3: b/file.txt: missing', first + '\n' + first, second, first + '\n' + second, '  • /repo/other/file.txt: missing', '  • file.txt: missing'].map(message => {
			const error = `Patch validation failed (no files were modified):\n${message}`
			const { ledgerCall, ledgerSummary } = window.pluginExports
			const { files, attempts } = ledgerSummary([ledgerCall({ toolName: 'patch', args: { patch }, result: { error } })])
			return [...files.keys(), ...(attempts.get('failed') || []).map(() => 'unattributed')]
		})
	})
	assert.deepEqual(targets, [['/repo/a/file.txt'], ['/repo/a/file.txt'], ['/repo/b/file.txt'], ['unattributed'], ['unattributed'], ['unattributed']])
})

test('batch and single-file validation failures share the confirmed retry history', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => {
		const lock = '*** Update File: package-lock.json\n@@\n-old\n+new'
		const batch = `*** Begin Patch\n*** Update File: plugin.js\n@@\n-first\n+second\n${lock}\n*** End Patch`
		const error = 'Patch validation failed (no files were modified):\n  • /repo/package-lock.json: hunk 1 (no hint) not found'
		const result = { files_modified: ['/repo/plugin.js', '/repo/package-lock.json'], diff: '--- a/plugin.js\n+++ b/plugin.js\n@@ -1 +1 @@\n-first\n+second\n--- a/package-lock.json\n+++ b/package-lock.json\n@@ -1 +1 @@\n-old\n+new' }
		window.drawParts([
			{ toolCallId: 'batch', toolName: 'patch', args: { patch: batch }, result: { error } },
			{ toolCallId: 'single', toolName: 'patch', args: { patch: `*** Begin Patch\n${lock}\n*** End Patch` }, result: { error } },
			{ toolCallId: 'retry', toolName: 'patch', args: { patch: batch }, result }
		])
	})
	await page.locator('[data-hl-file="/repo/package-lock.json"]').click()
	assert.deepEqual(await page.locator('[data-hl-file]').allTextContents(), ['package-lock.json!2+1−1', 'plugin.js+1−1'])
	assert.deepEqual(await page.locator('.hl-strip button').allTextContents(), ['1!', '2!', '3+1−1'])
})

test('a colon in a validated path does not blame a shorter filename', async t => {
	const page = await fixture(t)
	await page.evaluate(() => {
		const patch = '*** Begin Patch\n*** Update File: notes\n@@\n-a\n+b\n*** Update File: notes: draft.md\n@@\n-c\n+d\n*** End Patch'
		const error = 'Patch validation failed (no files were modified):\n  • /repo/notes: draft.md: hunk 1 (no hint) not found'
		window.drawParts([{ toolCallId: 'miss', toolName: 'patch', args: { patch }, result: { error } }])
	})
	assert.equal(await page.locator('[data-hl-file]').textContent(), 'notes: draft.md!1')
})

test('rejected patch input preserves literal text and colors file headers, additions and removals', async t => {
	const page = await fixture(t, 'reduce')
	const patch = '*** Begin Patch\n*** Update File: plugin.js\n@@\n-\tversion: \'0.16.4\',\n+\tversion: \'0.16.5\',\n <img src=x>\n*** End Patch'
	await page.evaluate(patch => window.drawParts([{ toolCallId: 'miss', toolName: 'patch', args: { patch }, result: { error: 'Rejected' } }]), patch)
	await page.locator('[data-hl-file]').click()
	await page.locator('.hl-strip button').click()
	const body = page.locator('.hl-body')
	assert.equal(await body.locator('img').count(), 0)
	assert.deepEqual(await body.locator('.hl-minus, .hl-plus').allTextContents(), ["-\tversion: '0.16.4',", "+\tversion: '0.16.5',"])
	assert.equal(await body.locator('pre').first().textContent(), patch)
})

test('a live ledger follows narration at the response gap without losing the previous message actions', async t => {
	const page = await fixture(t, 'reduce')
	await page.addStyleTag({ content: `
		[data-slot="aui_response-group"] { display: flex; flex-direction: column; gap: 4px }
		[data-slot="aui_assistant-message-root"] { display: flex; flex-direction: column; overflow: hidden }
		[data-slot="aui_msg-footer"] { min-height: 24px }
		[data-slot="aui_msg-actions"] { height: 30px; opacity: 0 }
		[data-response-hover] [data-slot="aui_msg-actions"] { opacity: 1 }
	` })
	await page.evaluate(() => {
		const content = document.querySelector('main')
		content.insertAdjacentHTML('beforebegin', `
			<div data-slot="aui_response-group">
				<div data-slot="aui_assistant-message-root">
					<div data-slot="aui_assistant-message-content"><div class="aui-md">Checking the files.</div></div>
					<div class="min-h-6" data-slot="aui_msg-footer"><div data-slot="aui_msg-actions"><button>Copy</button></div></div>
				</div>
				<div data-slot="aui_assistant-message-root"><span hidden data-slot="aui_message-streaming-marker" data-message-streaming="true"></span></div>
			</div>`)
		const marker = document.querySelector('[data-slot="aui_message-streaming-marker"]')
		marker.before(content)
		window.draw(2)
	})
	const ledger = page.locator('.hl-main')
	await ledger.waitFor()
	const geometry = () => page.evaluate(() => {
		const box = selector => document.querySelector(selector).getBoundingClientRect()
		const prose = box('.aui-md'), tools = box('main'), footer = box('[data-slot="aui_msg-footer"]')
		const gap = parseFloat(getComputedStyle(document.querySelector('[data-slot="aui_response-group"]')).rowGap)
		return { compact: tools.top === prose.bottom + gap, after: footer.top >= tools.bottom, native: footer.top === prose.bottom && tools.top === footer.bottom + gap }
	})
	assert.equal((await geometry()).compact, true)
	// After an earlier batch, Desktop also emits the message timestamp immediately before this footer.
	await page.locator('[data-slot="aui_msg-footer"]').evaluate(node => {
		node.insertAdjacentHTML('beforebegin', '<span data-slot="timeline-timestamp">12:34</span>')
		node.setAttribute('data-response-hover', '')
	})
	assert.equal((await geometry()).compact, true)
	await page.locator('[data-slot="timeline-timestamp"]').evaluate(node => {
		if (node.getBoundingClientRect().top < document.querySelector('main').getBoundingClientRect().bottom) throw Error('Timestamp must follow the ledger')
	})
	await ledger.getByRole('button').click()
	assert.equal((await geometry()).after, true)
	await page.getByRole('button', { name: 'Copy' }).click({ trial: true })
	await page.locator('[data-slot="timeline-timestamp"]').evaluate(node => node.remove())
	await page.locator('[data-slot="aui_message-streaming-marker"]').evaluate(node => node.removeAttribute('data-message-streaming'))
	assert.equal((await geometry()).native, true)
	await page.locator('[data-slot="aui_message-streaming-marker"]').evaluate(node => node.dataset.messageStreaming = 'true')
	await page.evaluate(() => window.disposePlugin())
	assert.equal((await geometry()).native, true)
})

async function streamingLedger(t, motion = 'reduce') {
	const page = await fixture(t, motion)
	await page.evaluate(() => {
		const now = Date.now() / 1000
		window.jobs = ['done', 'first', 'second'].map((id, i) => ({
			toolName: 'terminal', toolCallId: id, timestamp: now - 7 + i, args: { command: `echo ${id}` },
			...(i ? {} : { result: { output: 'finished' } })
		}))
		window.bubble = window.response()(window.jobs)
		window.bubble.insertAdjacentHTML('beforeend', '<span hidden data-slot="aui_message-streaming-marker" data-message-streaming="true"></span>')
		window.complete = (index, fields) => {
			window.jobs[index] = { ...window.jobs[index], ...fields, timestamp: Date.now() / 1000 }
			window.bubble.draw(window.jobs)
		}
	})
	await page.locator('[data-hl-live=second]').waitFor()
	return page
}

test('live commands remain separate below history and hand the open result to the exact completed row', async t => {
	const page = await streamingLedger(t)
	const live = page.locator('.hl-live')
	const counter = page.locator('[data-hl-tool=terminal]')
	assert.equal(await counter.textContent(), '1')
	assert.deepEqual(await live.locator('code').allTextContents(), ['echo first', 'echo second'])
	assert.match(await live.locator('.hl-wait').innerText(), /^\d+s$/)
	assert.equal(await live.locator('.hl-spinner').count(), 1)
	assert.equal(await live.evaluate(el => el.getAnimations({ subtree: true }).length), 0)
	await counter.click()
	await page.locator('.hl-toggle').click()
	await page.locator('[data-hl-live=second]').press('Enter')
	assert.deepEqual(await page.locator('.hl-output').allTextContents(), ['finished', 'Waiting for output…'])
	assert.equal(await page.locator('.hl-ordinal').count(), 1, 'live goes straight to the details')
	assert.ok(await live.evaluate(el => el.getBoundingClientRect().top >= document.querySelector('.hl-panel').getBoundingClientRect().bottom))
	await page.evaluate(() => window.complete(1, { completedAt: Date.now() / 1000 }))
	await page.locator('[aria-label="terminal · 2"]').waitFor()
	assert.deepEqual(await live.locator('code').allTextContents(), ['echo second'])
	assert.equal(await page.locator('[data-hl-live=second]').getAttribute('aria-expanded'), 'true')
	await page.evaluate(() => window.complete(2, { result: { output: 'second result', exit_code: 0 } }))
	await page.locator('.hl-panel .hl-output').getByText('second result').waitFor()
	assert.equal(await page.locator('.hl-line:has([aria-expanded=true]) .hl-ordinal').textContent(), '#3')
	assert.equal(await counter.textContent(), '3')
	assert.equal(await live.locator('.hl-wait, .hl-depart, button').count(), 0)
	assert.ok((await live.boundingBox()).height > 0)
	await page.evaluate(() => window.bubble.firstElementChild.insertAdjacentHTML('beforeend', '<div class="aui-md">Next message</div>'))
	await live.waitFor({ state: 'detached' })
	assert.equal(await page.locator('.hl-output').textContent(), 'second result')
})

test('Desktop activity chrome does not release the reserved row; settlement keeps the selection within its turn pair', async t => {
	const page = await streamingLedger(t)
	await page.evaluate(() => {
		const group = window.bubble.parentElement
		window.pair = document.createElement('div')
		window.pair.dataset.slot = 'aui_turn-pair'
		group.before(window.pair)
		window.pair.append(group)
		window.bubble.firstElementChild.insertAdjacentHTML('beforeend', '<div data-slot="aui_turn-activity">Working</div>')
	})
	await page.locator('[data-hl-live=second]').click()
	await page.evaluate(() => {
		window.jobs = window.jobs.map(c => ({ ...c, result: { output: `output ${c.toolCallId}` }, timestamp: Date.now() / 1000 }))
		window.bubble.draw(window.jobs)
	})
	await page.locator('.hl-panel .hl-output').getByText('output second').waitFor()
	assert.ok(await page.locator('.hl-live').isVisible())
	await page.evaluate(() => {
		window.response()(window.jobs)
		const saved = window.response()(window.jobs)
		window.pair.replaceChildren(saved.parentElement)
	})
	await page.locator('[data-slot=aui_turn-pair] .hl-output').getByText('output second').waitFor()
	assert.equal(await page.locator('.hl-output').count(), 1)
	assert.equal(await page.locator('.hl-live').count(), 0)
})

test('replacing one assistant bubble keeps an open call but does not reopen a closed one', async t => {
	const page = await streamingLedger(t)
	await page.evaluate(() => {
		const group = window.bubble.parentElement
		const pair = document.createElement('div')
		pair.dataset.slot = 'aui_turn-pair'
		group.before(pair)
		pair.append(group)
		group.insertAdjacentHTML('afterbegin', '<div data-slot="aui_assistant-message-root"><div data-slot="aui_assistant-message-content">Checking</div></div>')
		window.replaceBubble = () => {
			const next = window.response()(window.jobs)
			next.append(window.bubble.querySelector('[data-message-streaming]'))
			window.bubble.replaceWith(next)
			window.bubble = next
		}
	})
	const button = page.locator('[data-hl-live=second]')
	await button.click()
	await page.evaluate(() => window.replaceBubble())
	await page.waitForFunction(() => window.bubble.querySelector('[data-hl-live=second]'))
	assert.equal(await button.getAttribute('aria-expanded'), 'true')
	await button.click()
	await page.evaluate(() => window.replaceBubble())
	await page.waitForFunction(() => window.bubble.querySelector('[data-hl-live=second]'))
	assert.equal(await button.getAttribute('aria-expanded'), 'false')
})

test('settling a multi-file edit restores the inspected file, not the first diff in the call', async t => {
	const page = await streamingLedger(t)
	await page.evaluate(() => {
		const group = window.bubble.parentElement
		window.pair = document.createElement('div')
		window.pair.dataset.slot = 'aui_turn-pair'
		group.before(window.pair)
		window.pair.append(group)
		const diff = '--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-old\n+one\n--- a/b.js\n+++ b/b.js\n@@ -1 +1 @@\n-old\n+two'
		window.patchCall = { toolName: 'patch', toolCallId: 'edit', args: {}, result: { files_modified: ['/src/a.js', '/src/b.js'], diff } }
		window.bubble.draw([window.patchCall, window.jobs[1]])
	})
	await page.locator('[data-hl-file="/src/b.js"]').click()
	await page.locator('.hl-strip button').click()
	await page.locator('.hl-output').getByText('+two', { exact: false }).waitFor()
	await page.evaluate(() => window.pair.replaceChildren(window.response()([window.patchCall]).parentElement))
	await page.locator('.hl-output').waitFor()
	assert.equal(await page.locator('[data-hl-file][aria-expanded=true]').getAttribute('data-hl-file'), '/src/b.js')
	assert.match(await page.locator('.hl-output').innerText(), /\+two/)
})

test('each live action carries its Ledger family mark; standalone tools keep a single icon', async t => {
	const page = await streamingLedger(t)
	await page.evaluate(() => window.bubble.draw([
		{ toolName: 'hindsight_recall', toolCallId: 'old', args: {}, result: 'ok' },
		{ toolName: 'hindsight_reflect', toolCallId: 'reflect', args: { query: 'What changed?' } },
		{ toolName: 'hindsight_recall', toolCallId: 'recall', args: { query: 'Earlier changes' } },
		{ toolName: 'kanban_list', toolCallId: 'list', args: {} },
		window.jobs[1]
	]))
	const reflect = page.locator('[data-hl-live=reflect]')
	await reflect.waitFor()
	const history = page.locator('[data-hl-family=hindsight] .hl-logo')
	const logo = await history.evaluate(el => [getComputedStyle(el).maskImage, el.offsetWidth, el.offsetHeight])
	for (const id of ['reflect', 'recall']) {
		const call = page.locator(`[data-hl-live=${id}]`)
		assert.equal(await call.locator('.hl-mark + svg').count(), 1)
		assert.deepEqual(await call.locator('.hl-logo').evaluate(el => [getComputedStyle(el).maskImage, el.offsetWidth, el.offsetHeight]), logo)
	}
	assert.equal(await page.locator('[data-hl-live=list] .hl-mark svg').count(), 1)
	assert.equal(await page.locator('[data-hl-live=list] > svg').count(), 1)
	assert.equal(await page.locator('[data-hl-live=first] .hl-mark').count(), 0)
	assert.equal(await page.locator('[data-hl-live=first] svg').count(), 1)
	assert.match(await reflect.getAttribute('aria-label'), /Hindsight · Reflect · What changed/)
	await reflect.locator('.hl-logo').click()
	assert.equal(await reflect.getAttribute('aria-expanded'), 'true')
	assert.equal(await page.locator('.hl-output').innerText(), 'Waiting for output…')
})

test('live array previews distinguish simultaneous descriptions and searches', async t => {
	const page = await streamingLedger(t)
	await page.evaluate(() => window.bubble.draw([
		{ toolName: 'tool_describe', toolCallId: 'a', args: { names: ['alpha', 'beta'] } },
		{ toolName: 'tool_describe', toolCallId: 'b', args: { names: ['gamma'] } },
		{ toolName: 'hermes_tool_search', toolCallId: 'c', args: { queries: ['search messages', 'read thread'] } }
	]))
	await page.locator('[data-hl-live=c]').waitFor()
	assert.deepEqual(await page.locator('.hl-live-items code').allTextContents(), ['alpha, beta', 'gamma', 'search messages, read thread'])
})

test('a folded live call stays folded; a new live edit follows its resolved file, not a pending edit counter', async t => {
	const page = await streamingLedger(t)
	const button = page.locator('[data-hl-live=second]')
	await button.click()
	await button.click()
	await page.evaluate(() => {
		window.jobs = window.jobs.map(c => ({ ...c, result: 'ok' }))
		window.jobs.push({ toolCallId: 'write', toolName: 'write_file', args: { path: 'example.js', content: 'const x = 1' } })
		window.bubble.draw(window.jobs)
	})
	await page.locator('[data-hl-live=write]').waitFor()
	assert.equal(await page.locator('.hl-panel, .hl-files').count(), 0)
	await page.locator('[data-hl-live=write]').click()
	await page.locator('.hl-body').getByText('const x = 1').waitFor()
	await page.evaluate(() => window.complete(3, { result: { success: true, resolved_path: '/src/example.js', diff: '@@ -0,0 +1 @@\n+const x = 1' } }))
	await page.locator('[data-hl-file="/src/example.js"][aria-expanded=true]').waitFor()
	assert.equal(await page.locator('.hl-strip button').getAttribute('aria-expanded'), 'true')
	assert.match(await page.locator('.hl-output').innerText(), /\+const x = 1/)
	await page.evaluate(() => document.querySelector('[data-message-streaming]').removeAttribute('data-message-streaming'))
	await page.locator('.hl-live').waitFor({ state: 'detached' })
})

test('live reveals, all disclosure levels and upward exits animate without shrinking the wrapped space', async t => {
	const page = await streamingLedger(t, 'no-preference')
	await page.evaluate(() => {
		window.bubble.style.width = '172px'
		window.folds = []
		window.exits = []
		const animate = Element.prototype.animate
		Element.prototype.animate = function (frames, options) {
			if (this.matches('.hl-fold')) window.folds.push([this.parentElement.className, frames[0].gridTemplateRows])
			if (this.closest('.hl-depart')) window.exits.push([this.textContent, frames[1].transform])
			return animate.call(this, frames, options)
		}
	})
	const second = page.locator('[data-hl-live=second]')
	assert.equal(await second.evaluate(el => getComputedStyle(el).animationName), 'hl-reveal')
	await page.locator('[data-hl-tool=terminal]').click()
	await page.locator('.hl-toggle').click()
	await second.click()
	await page.locator('.hl-live + .hl-fold .hl-output').waitFor()
	await second.click()
	await page.locator('.hl-live + .hl-fold .hl-output').waitFor({ state: 'detached' })
	const heights = () => page.locator('.hl-live').evaluate(el => [el.offsetHeight, el.querySelector('.hl-live-line').offsetHeight])
	const [height] = await heights()
	assert.ok(height > (await second.boundingBox()).height)
	await page.evaluate(() => window.complete(2, { result: 'finished' }))
	await second.waitFor({ state: 'detached' })
	assert.deepEqual(await page.evaluate(() => window.exits), [['echo second', 'translateY(-100%)']])
	assert.deepEqual(await page.evaluate(() => window.folds.map(([, start]) => start)), ['0fr', '0fr', '0fr', '1fr'])
	await page.locator('.hl-depart').waitFor({ state: 'detached' })
	const [reserved, line] = await heights()
	assert.equal(reserved, height)
	assert.ok(line < height)
})

for (const zoom of [0.8, 1.25]) test(`live exit stays over its wrapped slot and preserves height at zoom ${zoom}`, async t => {
	const page = await streamingLedger(t, 'no-preference')
	await page.evaluate(zoom => {
		document.documentElement.style.zoom = zoom
		window.bubble.style.width = '172px'
		const animate = Element.prototype.animate
		Element.prototype.animate = function (...args) {
			const animation = animate.apply(this, args)
			if (this.closest('.hl-depart')) animation.pause()
			return animation
		}
	}, zoom)
	const line = page.locator('.hl-live-line')
	const second = page.locator('[data-hl-live=second]')
	const before = await second.boundingBox()
	const height = (await line.boundingBox()).height
	assert.ok(height > before.height)
	await page.evaluate(() => window.complete(2, { result: 'ok' }))
	await page.locator('.hl-depart').waitFor()
	const exit = await page.locator('.hl-depart').boundingBox()
	for (const key of ['x', 'y', 'width']) assert.ok(Math.abs(before[key] - exit[key]) < 1, `${key}: ${before[key]} vs ${exit[key]}`)
	assert.ok(Math.abs((await page.locator('.hl-live').boundingBox()).height - height) < 1)
})

test('adjacent live snapshots share one ledger, completed results, unique edits and open selection', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => {
		window.add = window.response()
		window.run = { toolName: 'terminal', toolCallId: 'run', args: { command: 'build' } }
		window.edit = { toolName: 'patch', toolCallId: 'edit', args: { path: 'example' }, result: { diff: '@@ -1 +1 @@\n-old\n+new' } }
		window.a = window.add([window.run, window.edit])
		const group = window.a.parentElement
		window.pair = document.createElement('div')
		window.pair.dataset.slot = 'aui_turn-pair'
		group.before(window.pair)
		window.pair.append(group)
	})
	await page.locator('[data-hl-tool=terminal]').click()
	await page.locator('.hl-toggle').click()
	assert.match(await page.locator('.hl-output').innerText(), /Waiting/)
	await page.evaluate(() => {
		const done = { ...structuredClone(window.run), result: { output: 'finished', exit_code: 0 } }
		window.replay = [done, structuredClone(window.edit), { ...window.run, toolCallId: 'again' }]
		window.b = window.add(window.replay)
		window.b.insertAdjacentHTML('beforeend', '<span hidden data-slot="aui_message-streaming-marker" data-message-streaming="true"></span>')
	})
	await page.waitForFunction(() => document.querySelectorAll('[data-hermes-ledger-covered]').length === 5)
	assert.equal(await page.locator('.hl-ledger').count(), 1)
	assert.deepEqual(await page.locator('.hl-ordinal').allTextContents(), ['#1'])
	assert.equal(await page.locator('[data-hl-live=again]').textContent(), 'build')
	assert.equal(await page.locator('.hl-output').innerText(), 'finished')
	assert.equal(await page.locator('[data-hl-file]').textContent(), 'example+1−1')
	assert.equal(await page.getByRole('button', { name: 'Copy' }).count(), 2)
	await page.evaluate(() => window.a.remove())
	await page.locator('.hl-ledger').waitFor()
	assert.equal(await page.locator('.hl-output').innerText(), 'finished')
	await page.locator('[data-hl-live=again]').click()
	assert.deepEqual(await page.locator('.hl-output').allTextContents(), ['finished', 'Waiting for output…'])
	// The first bubble disappeared, but the relocated portal still owned the selection. Closing it must supersede any remount handoff.
	await page.locator('[data-hl-live=again]').click()
	await page.locator('.hl-toggle').click()
	assert.equal(await page.locator('.hl-output').count(), 0)
	await page.evaluate(() => {
		const saved = window.response()(window.replay.map(call => ({ ...call, result: call.result ?? 'complete' })))
		window.pair.replaceChildren(saved.parentElement)
	})
	await page.locator('[aria-label="terminal · 2"]').waitFor()
	assert.equal(await page.locator('.hl-output').count(), 0)
	await page.evaluate(() => window.disposePlugin())
	assert.equal(await page.locator('[data-tool-row]:visible').count(), 3)
})

test('a saved snapshot and a live replay count each call once despite Desktop labels, retaining the richer result', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => {
		const add = window.response()
		const calls = ['execute_code', 'terminal', 'read_file', 'process_manage'].flatMap((toolName, n) =>
			Array.from({ length: [6, 7, 1, 1][n] }, (_, i) => ({ toolName, toolCallId: `${toolName}-${i}`, args: { command: `echo ${i}` }, result: { output: `out ${i}` } })))
		calls.push({ toolName: 'patch', toolCallId: 'edit', args: { path: 'example' }, result: { diff: '@@ -1 +1 @@\n-old\n+new' } })
		add(calls)
		const replay = calls.map(({ result, ...call }) => ({ ...call, args: { ...call.args, context: 'live caption', preview: 'live preview' } }))
		add([...replay, { ...calls[0], toolCallId: 'extra' }])
	})
	await page.waitForFunction(() => document.querySelectorAll('[data-hermes-ledger-covered]').length === 33)
	assert.deepEqual(await page.locator('[data-hl-tool]').allTextContents(), ['7', '7', '1', '1'])
	assert.deepEqual(await page.locator('[data-hl-file]').allTextContents(), ['example+1−1'])
	await page.locator('[data-hl-tool=terminal]').click()
	await page.locator('.hl-toggle').first().click()
	assert.equal(await page.locator('.hl-output').innerText(), 'out 0')
})

test('a later partial patch cannot replace a complete diff in the merged ledger', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => {
		const add = window.response()
		const edit = { toolName: 'patch', toolCallId: 'patch', args: { path: 'example' } }
		add([{ ...edit, result: { diff: '@@ -1 +1 @@\n-old\n+new' } }])
		add([{ ...edit, result: { diff: '@@ -1 +1 @@\n-old' }, resultTruncated: true }])
	})
	await page.waitForFunction(() => document.querySelectorAll('[data-hermes-ledger-covered]').length === 2)
	assert.deepEqual(await page.locator('[data-hl-file]').allTextContents(), ['example+1−1'])
})

test('a labelled local bridge keeps the selected live call across replay without merging batch members', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => {
		const add = window.add = window.response()
		const args = { action: 'poll', session_id: 'proc_demo' }
		const direct = toolCallId => ({ toolName: 'process_manage', toolCallId, args })
		window.live = add([direct('p'), direct('q')])
		window.live.insertAdjacentHTML('beforeend', '<span hidden data-slot="aui_message-streaming-marker" data-message-streaming="true"></span>')
		const entry = { name: 'process_manage', arguments: args }
		const label = { name: entry.name, kind: 'tool', text: 'Process Manage' }
		window.saved = { toolName: 'tool_call', toolCallId: 'p', args: { calls: [entry], hermes_tool_labels: [label] }, result: { output_preview: 'Saved output' } }
		window.batch = { toolName: 'tool_call', toolCallId: 'q', args: { calls: [entry, entry], hermes_tool_labels: [label, label] }, result: { results: ['one', 'two'] } }
	})
	await page.locator('[data-hl-live=p]').click()
	await page.evaluate(() => window.add([window.saved, window.batch]))
	await page.waitForFunction(() => document.querySelectorAll('[data-hermes-ledger-covered]').length === 5)
	assert.equal(await page.locator('[data-hl-live=p]').count(), 0)
	assert.equal(await page.locator('[data-hl-live=q]').count(), 1)
	assert.equal(await page.locator('[data-hl-tool=process_manage]').textContent(), '3')
	assert.match(await page.locator('.hl-output').innerText(), /Saved output/)
	await page.evaluate(() => window.live.remove())
	await page.locator('[data-hl-live=q]').waitFor({ state: 'detached' })
	assert.match(await page.locator('.hl-output').innerText(), /Saved output/)
})

test('replacing a streamed response with labelled history keeps the selected local call', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => {
		const args = { action: 'poll', session_id: 'proc_demo' }
		const bubble = window.response()([{ toolName: 'process_manage', toolCallId: 'p', args }])
		bubble.insertAdjacentHTML('beforeend', '<span hidden data-slot="aui_message-streaming-marker" data-message-streaming="true"></span>')
		window.pair = document.createElement('div')
		window.pair.dataset.slot = 'aui_turn-pair'
		document.body.append(window.pair)
		window.pair.append(bubble.parentElement)
		window.saved = { toolName: 'tool_call', toolCallId: 'p', args: {
			calls: [{ name: 'process_manage', arguments: args }], hermes_tool_labels: [{ name: 'process_manage', kind: 'tool', text: 'Process Manage' }]
		}, result: { output_preview: 'Restored output' } }
	})
	await page.locator('[data-hl-live=p]').click()
	await page.locator('.hl-output').waitFor()
	await page.evaluate(() => window.pair.replaceChildren(window.response()([window.saved]).parentElement))
	await page.locator('[data-hl-tool=process_manage]').waitFor()
	assert.match(await page.locator('.hl-output').innerText(), /Restored output/)
})

test('an unnamed singleton still distinguishes declined schedules from failed saves', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => {
		const job = { name: 'cronjob_manage', arguments: { action: 'create', name: 'Example' } }
		window.drawParts([job, JSON.stringify([job]), job].map((calls, i) => ({
			toolName: 'tool_call', toolCallId: `job${i}`, args: { calls, hermes_tool_labels: [{ kind: 'tool', text: 'Unnamed call', name: '' }] },
			result: { success: false, declined: i < 2, error: i < 2 ? 'Left out' : 'Offline' }
		})))
	})
	const counter = page.locator('[data-hl-tool]')
	assert.equal(await counter.textContent(), '3!1')
	assert.equal(await counter.getAttribute('data-hl-tool'), 'cronjob_manage')
	await counter.click()
	assert.equal(await page.locator('.hl-line:has(.hl-failed) .hl-ordinal').textContent(), '#3')
})

test('single bridged calls match their direct replay without unwrapping multi-call batches', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => {
		const add = window.response()
		const entry = { name: 'terminal', arguments: '{"command":"ls"}' }
		const shapes = [entry, { calls: JSON.stringify([entry]) }, { calls: entry }]
		add(shapes.map((args, i) => ({ toolName: 'tool_call', toolCallId: `id${i}`, args })))
		add(shapes.map((_, i) => ({ toolName: 'terminal', toolCallId: `id${i}`, args: { command: 'ls' } })))
		add([{ toolName: 'tool_call', toolCallId: 'batch', args: { calls: [entry, entry] } }])
	})
	await page.waitForFunction(() => document.querySelectorAll('[data-hermes-ledger-covered]').length === 7)
	assert.deepEqual(await page.locator('[data-hl-tool]').evaluateAll(nodes => nodes.map(n => [n.dataset.hlTool, n.textContent])), [['terminal', '3'], ['tool_call', '1']])
})

test('a native delivery notice in a mixed group stays visible and blocks the join', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => {
		const add = window.response()
		window.a = add([{ toolName: 'read_file', toolCallId: 'read', args: { path: 'demo' } }])
		add([{ toolName: 'terminal', toolCallId: 'after', args: { command: 'ls' } }])
	})
	await page.locator('[data-hl-tool=read_file]').waitFor()
	await page.evaluate(() => {
		const group = document.createElement('div')
		group.dataset.toolGroup = ''
		window.a.firstElementChild.append(group)
		group.innerHTML = '<div data-tool-steps><div><div data-slot="aui_agent-delivery-notice">Messaged A</div></div></div>'
		group.firstElementChild.prepend(window.a.querySelector('[data-tool-row]'))
	})
	await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
	assert.equal(await page.getByText('Messaged A').isVisible(), true)
	assert.equal(await page.locator('[data-tool-steps] [data-tool-row]').isVisible(), true)
	await page.locator('[data-hl-tool=terminal]').click()
	assert.deepEqual(await page.locator('.hl-ordinal').allTextContents(), ['#1'])
})

test('the open right-hand call follows a merge and a subsequent split', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => {
		const add = window.response()
		for (const name of ['left', 'right']) window[name] = add([{ toolName: 'terminal', toolCallId: name, args: { command: name }, result: { output: `${name} output` } }])
		window.split = () => window.right.firstElementChild.insertAdjacentHTML('afterbegin', '<div data-slot="aui_thinking">Thought</div>')
	})
	await page.locator('[aria-label="terminal · 2"]').waitFor()
	await page.evaluate(() => window.split())
	await page.locator('[data-hl-tool=terminal]').nth(1).click()
	await page.locator('.hl-toggle').click()
	await page.getByText('right output').waitFor()
	await page.getByText('Thought').evaluate(node => node.remove())
	await page.locator('[aria-label="terminal · 2"]').waitFor()
	assert.deepEqual(await page.locator('.hl-output').allTextContents(), ['right output'])
	await page.evaluate(() => window.split())
	await page.locator('[data-hl-tool=terminal]').nth(1).waitFor()
	assert.deepEqual(await page.locator('.hl-ledger').nth(1).locator('.hl-output').allTextContents(), ['right output'])
	await page.locator('.hl-toggle').click()
	assert.equal(await page.locator('.hl-output').count(), 0)
})

test('adjacent distinct calls merge and split again at visible boundaries, conflicts and response changes', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => {
		const add = window.response()
		window.first = { toolName: 'terminal', toolCallId: 'first', args: { command: 'a' }, result: { output: 'ok' } }
		window.second = { ...window.first, toolCallId: 'second', args: { command: 'b' } }
		window.a = add([window.first])
		window.b = add([window.second])
		window.c = add([structuredClone(window.first)])
		window.response()([window.first])
	})
	const counts = async expected => {
		await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
		assert.deepEqual(await page.locator('[data-hl-tool=terminal]').allTextContents(), expected)
	}
	await page.waitForFunction(() => document.querySelectorAll('[data-hermes-ledger-covered]').length === 4)
	await counts(['2', '1'])
	for (const html of ['<div class="aui-md">Narration</div>', '<div data-slot="aui_thinking">Thought</div>', '<button>Card</button>']) {
		await page.evaluate(html => window.b.firstElementChild.insertAdjacentHTML('afterbegin', html), html)
		await counts(['1', '2', '1'])
		await page.evaluate(() => window.b.firstElementChild.firstElementChild.remove())
		await counts(['2', '1'])
	}
	await page.evaluate(() => window.b.insertAdjacentHTML('afterend', '<div data-slot="aui_user-message-root">New prompt</div>'))
	await counts(['2', '1', '1'])
	await page.locator('[data-slot=aui_user-message-root]').evaluate(el => el.remove())
	await counts(['2', '1'])
	await page.evaluate(() => window.c.draw([{ ...window.first, args: { command: 'different' }, timestamp: 'changed' }]))
	await counts(['2', '1', '1'])
	await page.evaluate(() => window.b.remove())
	await counts(['1', '1', '1'])
	await page.evaluate(() => window.c.remove())
	await counts(['1', '1'])
})

test('clock ticks skip ledger discovery; a completion updates the open call without re-covering its neighbours', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(countSearches)
	await page.evaluate(() => {
		const patch = { toolName: 'patch', toolCallId: 'edit', args: { path: 'example' }, result: JSON.stringify({ diff: '@@ -1 +1 @@\n-old\n+new' }) }
		const terminal = { toolName: 'terminal', toolCallId: 'running', args: { command: 'build' } }
		window.update = (timestamp, result) => window.drawParts([patch, { ...terminal, timestamp, result }])
		window.update('start')
		window.parses = 0
		const parse = JSON.parse
		JSON.parse = (text, ...rest) => {
			if (text === patch.result) window.parses++
			return parse(text, ...rest)
		}
	})
	await page.locator('[data-hl-tool=terminal]').click()
	await page.locator('.hl-toggle').click()
	assert.match(await page.locator('.hl-output').innerText(), /Waiting/)
	await page.evaluate(() => {
		window.coverageWrites = 0
		new MutationObserver(records => { window.coverageWrites += records.length }).observe(document.querySelector('main'), { subtree: true, attributeFilter: ['data-hermes-ledger-covered'] })
		window.searches.reset()
		window.update('tick')
	})
	await page.locator('time[datetime=tick]').waitFor({ state: 'attached' })
	await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
	assert.equal(await page.evaluate(() => window.searches('[data-tool-row]', document.querySelector('main'))), 0)
	await page.evaluate(() => window.update('end', { exit_code: 0, output: 'finished' }))
	await page.locator('.hl-output').getByText('finished').waitFor()
	assert.deepEqual(await page.evaluate(() => [window.parses, window.coverageWrites]), [1, 0])
})

test('removing a message releases only its own ledger, even when call ids repeat across messages', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => window.draw(1))
	await page.locator('[data-hl-tool=terminal]').click()
	await page.evaluate(() => {
		const { createRoot, jsx } = window.pluginReact
		const part = { type: 'tool-call', toolName: 'read_file', toolCallId: 'terminal-0', args: { path: 'a' } }
		function Entry({ part }) { return jsx('div', { 'data-tool-row': '', children: part.args.path }) }
		window.other = document.createElement('section')
		window.other.dataset.slot = 'aui_assistant-message-content'
		document.body.append(window.other)
		createRoot(window.other).render(jsx(Entry, { part }))
	})
	await page.locator('[data-hl-tool=read_file]').waitFor()
	// Updating one message should not check connectivity of unrelated tools elsewhere in the chat.
	await page.evaluate(() => {
		const connected = Object.getOwnPropertyDescriptor(Node.prototype, 'isConnected').get
		window.visits = 0
		for (const node of window.other.querySelectorAll('[data-tool-row], [data-hermes-ledger]')) {
			Object.defineProperty(node, 'isConnected', { get() { window.visits++; return connected.call(this) } })
		}
		window.draw(2)
	})
	await page.locator('[aria-label="terminal · 2"]').waitFor()
	assert.equal(await page.evaluate(() => window.visits), 0)
	await page.evaluate(() => window.other.remove())
	await page.waitForFunction(() => !window.other.querySelector('[data-hermes-ledger], [data-hermes-ledger-covered]'))
	assert.deepEqual(await page.locator('.hl-preview').allTextContents(), ['echo 0', 'echo 1'])
})

test('preview fading follows text, width and disclosure changes', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => {
		window.resizeCommand = command => window.drawParts([{ timestamp: command, toolName: 'terminal', toolCallId: 'cmd', args: { command } }])
		document.querySelector('main').style.width = '200px'
		window.resizeCommand('short')
	})
	await page.locator('[data-hl-tool=terminal]').click()
	const faded = page.locator('.hl-preview[data-overflow]')
	await page.evaluate(() => window.resizeCommand('very long command '.repeat(5)))
	await faded.waitFor()
	await page.locator('.hl-toggle').click()
	await faded.waitFor({ state: 'detached' })
	await page.locator('.hl-toggle').click()
	await faded.waitFor()
	await page.evaluate(() => { document.querySelector('main').style.width = '1100px' })
	await faded.waitFor({ state: 'detached' })
	assert.ok(await page.locator('.hl-preview').isVisible())
})

test('a live singleton can become a list without losing selection; old digits exit up and new ones enter from below', async t => {
	const page = await fixture(t)
	await page.evaluate(() => window.draw(1))
	await page.locator('[data-hl-tool=terminal]').click()
	await page.locator('.hl-toggle').click()
	await page.evaluate(() => window.draw(9, 1))
	await page.locator('[data-hl-file=demo]').waitFor()
	assert.equal(await page.locator('.hl-output').textContent(), 'out 0')
	assert.deepEqual(await page.evaluate(() => window.rolls), [['9', 'translateY(100%)', 'translateY(0)'], ['1', 'translateY(0)', 'translateY(-100%)']])
	await page.evaluate(() => { window.rolls = []; window.draw(10, 2) })
	await page.locator('[aria-label="terminal · 10"]').waitFor()
	await page.locator('.hl-old').first().waitFor({ state: 'detached' })
	assert.equal(await page.locator('[data-hl-file=demo]').textContent(), 'demo×2+2−2')
	assert.deepEqual(await page.evaluate(() => window.rolls.filter(([, from]) => from === 'translateY(100%)').map(([value]) => value)), ['0', '2', '2', '1'])
	await page.evaluate(() => window.disposePlugin())
	assert.equal(await page.locator('[data-hermes-ledger], [data-hermes-ledger-covered]').count(), 0)
	assert.equal(await page.locator('[data-tool-row]:visible').count(), 12)
})

test('a live insertion and a count increase have identical vertical travel, including a new leading digit', async t => {
	const page = await fixture(t)
	await page.evaluate(() => {
		window.inspectRolls = []
		const animate = Element.prototype.animate
		Element.prototype.animate = function (frames, options) {
			const anim = animate.call(this, frames, options)
			if (this.closest('.hl-main')) {
				anim.pause()
				window.inspectRolls.push(anim)
			}
			return anim
		}
		window.drawTools([...Array(9).fill('terminal'), 'hindsight_recall', 'read_file'])
	})
	await page.locator('[data-hl-tool=read_file]').waitFor()
	assert.equal(await page.evaluate(() => window.inspectRolls.length), 0, 'mounting history should be still')
	await page.evaluate(() => window.drawTools([...Array(9).fill('terminal'), 'hindsight_recall', 'read_file', 'terminal', 'hindsight_reflect', 'memory']))
	await page.locator('[data-hl-tool=memory]').waitFor()
	const result = await page.evaluate(() => {
		const entering = window.inspectRolls.filter(a => a.effect.getKeyframes()[0].transform === 'translateY(100%)')
		const sample = [0, 40, 100, 160, 200].map(ms => entering.map(a => {
			a.currentTime = ms
			const style = getComputedStyle(a.effect.target)
			return [new DOMMatrix(style.transform === 'none' ? undefined : style.transform).m42, style.opacity]
		}))
		return {
			items: entering.map(a => a.effect.target.closest('[data-hl-tool]').dataset.hlTool).sort(), sample,
			shift: window.inspectRolls.some(a => a.effect.target.dataset.hlTool === 'read_file' && a.effect.getKeyframes()[0].translate)
		}
	})
	assert.deepEqual(result.items, ['hindsight_reflect', 'memory', 'terminal', 'terminal'])
	assert.ok(result.shift, 'the read counter should move aside for the inserted action')
	for (const frame of result.sample) {
		for (const [y, opacity] of frame) {
			assert.equal(opacity, '1')
			assert.ok(Math.abs(y - frame[0][0]) < 0.02, JSON.stringify(frame))
		}
	}
	assert.ok(result.sample[0][0][0] > result.sample[2][0][0] && result.sample[2][0][0] > 0)
	assert.equal(result.sample.at(-1)[0][0], 0)
})

test('changing open groups slides in visual order and the latest click wins', async t => {
	const page = await fixture(t)
	await page.evaluate(() => {
		window.slides = []
		const animate = Element.prototype.animate
		Element.prototype.animate = function (frames, options) {
			if (this.matches('.hl-panel')) window.slides.push(frames.map(f => f.transform))
			return animate.call(this, frames, options)
		}
		window.drawTools(['read_file', 'hindsight_recall', 'hindsight_reflect', 'terminal'])
	})
	const terminal = page.locator('[data-hl-tool=terminal]')
	const read = page.locator('[data-hl-tool=read_file]')
	await read.click()
	assert.deepEqual(await page.evaluate(() => window.slides), [])
	await page.locator('[data-hl-tool=hindsight_recall]').click()
	await page.locator('[data-hl-open-family=hindsight]').waitFor()
	await page.locator('.hl-panel').evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
	assert.deepEqual(await page.evaluate(() => window.slides), [['translateX(0)', 'translateX(-8px)'], ['translateX(10px)', 'translateX(0)']])
	await page.evaluate(() => {
		window.slides = []
		document.querySelector('[data-hl-tool=terminal]').click()
		document.querySelector('[data-hl-tool=read_file]').click()
	})
	await page.locator('[data-hl-operation=read_file]').waitFor()
	await page.locator('.hl-panel').evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
	assert.equal(await page.evaluate(() => window.slides.at(-1)[0]), 'translateX(-10px)')
	assert.equal(await terminal.getAttribute('aria-expanded'), 'false')
	await page.locator('.hl-toggle').click()
	assert.equal(await page.locator('.hl-output').innerText(), 'ok')
})

test('reduced motion disables digit and fold animations; unknown native rows restore the original list', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => window.draw(2))
	await page.locator('[data-hl-tool=terminal]').click()
	await page.evaluate(() => window.draw(3))
	await page.locator('[aria-label="terminal · 3"]').waitFor()
	assert.deepEqual(await page.evaluate(() => [window.rolls, document.querySelector('.hl-fold').getAnimations().length]), [[], 0])
	await page.evaluate(() => {
		const unknown = document.createElement('div')
		unknown.dataset.toolRow = ''
		unknown.textContent = 'New Desktop component'
		document.querySelector('[data-tool-group]').append(unknown)
	})
	await page.locator('.hl-ledger').waitFor({ state: 'detached' })
	assert.equal(await page.locator('[data-tool-row]:visible').count(), 4)
})

test('flat memory receipts keep the recorded entries even when the request uses a short selector', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => window.drawParts(['patch', 'remove', 'replace'].map((action, i) => ({
		toolName: 'memory', toolCallId: String(i), args: { target: 'user', action, old_text: 'old', content: 'new' },
		result: { success: true, message: 'Done', ...[
			{ patched_entry_before: 'Format: old', patched_entry_after: 'Format: new' },
			{ removed_entry: 'Entire old note' }, { replaced_entry: 'Previous old note' }
		][i] }
	}))))
	await page.locator('[data-hl-tool=memory]').click()
	for (const [index, lines] of [['-Format: old', '+Format: new'], ['-Entire old note'], ['-Previous old note', '+new']].entries()) {
		await page.locator('.hl-toggle').nth(index).click()
		assert.deepEqual(await page.locator('.hl-body .hl-minus, .hl-body .hl-plus').allTextContents(), lines)
		assert.equal(await page.locator('.hl-output').innerText(), 'Done')
	}
})

test('memory uses one-based recorded pairs and distinguishes unconfirmed requests from applied edits', async t => {
	const page = await fixture(t, 'reduce')
	const operations = [{ action: 'add', content: 'Use UTC' }, { action: 'patch', old_text: 'old', content: 'new' }, { action: 'remove', old_text: 'obsolete' }]
	await page.evaluate(operations => window.drawParts([
		{ toolCallId: 'ok', toolName: 'memory', args: { target: 'user', operations }, result: { success: true, message: 'Applied 3 operations.', usage: '60%', patched_entries: { 2: 'Format: old' }, patched_entries_after: { 2: 'Format: new' }, removed_entries: { 3: 'Entire obsolete note' } } },
		{ toolCallId: 'pending', toolName: 'memory', args: { target: 'user', operations: [operations[2]] }, result: { staged: true, success: true, message: 'Awaiting approval', pending_id: 'pending-demo' } },
		{ toolCallId: 'no', toolName: 'memory', args: { target: 'memory', operations }, result: { success: false, error: 'Over budget' } }
	]), operations)
	await page.locator('[data-hl-tool=memory]').click()
	const body = page.locator('.hl-body')
	await page.getByRole('button', { name: /user.*add.*patch.*remove/ }).click()
	assert.deepEqual(await body.locator('.hl-plus, .hl-minus').allTextContents(), ['+Use UTC', '-Format: old', '+Format: new', '-Entire obsolete note'])
	assert.equal(await body.locator('.hl-output').innerText(), 'Applied 3 operations. · 60%')
	await page.locator('.hl-toggle').nth(1).click()
	assert.match(await body.innerText(), /Requested remove[\s\S]*pending-demo/)
	await page.getByRole('button', { name: /memory.*add.*patch.*remove/ }).click()
	assert.deepEqual(await body.locator('.hl-plus, .hl-minus').allTextContents(), ['+Use UTC', '-old', '+new', '-obsolete'])
	assert.match(await body.innerText(), /Requested patch[\s\S]*Over budget/)
})

test('skill creation and supporting writes show literal content, not inferred file diffs', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => window.drawParts([{ toolCallId: 'create', toolName: 'skill_manage', args: { operations: [
		{ name: 'demo', action: 'create', content: '# New skill' },
		{ name: 'demo', action: 'write_file', file_path: 'references/example.md', file_content: '- <img src=x>' }
	] }, result: { success: true, operations_applied: 2 } }]))
	await page.locator('[data-hl-tool=skill_manage]').click()
	await page.locator('.hl-toggle').click()
	const body = page.locator('.hl-body')
	assert.match(await body.innerText(), /demo\/SKILL.md[\s\S]*# New skill[\s\S]*demo\/references\/example.md[\s\S]*- <img src=x>/)
	assert.equal(await body.locator('.hl-minus, img').count(), 0)
})

test('file replacements fall back to a requested diff only when the actual diff is absent', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => {
		const args = { path: 'example.md', old_string: 'old', new_string: 'attempt' }
		window.drawParts([{ toolCallId: 'miss', toolName: 'patch', args, result: { error: 'Not found' } },
			{ toolCallId: 'retry', toolName: 'patch', args, result: { success: true, diff: '@@ -1 +1 @@\n-old\n+recorded' } },
			{ toolCallId: 'history', toolName: 'patch', args, result: '[pruned]' }])
	})
	await page.locator('[data-hl-file]').click()
	const body = page.locator('.hl-body')
	await page.locator('.hl-strip button').first().click()
	assert.match(await body.innerText(), /Requested patch[\s\S]*-old\n\+attempt[\s\S]*Not found/)
	await page.locator('.hl-strip button').last().click()
	assert.match(await body.innerText(), /\+recorded/)
	assert.doesNotMatch(await body.innerText(), /attempt/)
	await page.locator('[data-hl-attempt=unconfirmed]').click()
	await page.locator('.hl-toggle').click()
	assert.match(await body.innerText(), /\+attempt[\s\S]*pruned/)
})

test('Slack identifies searches, reads and destinations, with message text only inside the selected call', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => window.drawParts([
		{ toolCallId: 'search', toolName: 'mcp__slack__slack_search_public', args: { keywords: ['project', 'update'], filters: 'in:demo' } },
		{ toolCallId: 'read', toolName: 'mcp__slack__slack_read_channel', args: { channel_id: 'C1', oldest: '1700000000', latest: '1700100000' } },
		{ toolCallId: 'thread', toolName: 'mcp__slack__slack_read_thread', args: { channel_id: 'C2', message_ts: '120.001000' } },
		{ toolCallId: 'file', toolName: 'mcp__slack__slack_read_file', args: { file_id: 'F1' } },
		{ toolCallId: 'send', toolName: 'tool_call', args: { calls: [{ name: 'mcp__slack__slack_send_message', arguments: { channel_id: 'C3', thread_ts: '121.000009', message: '**Literal**\n<img src=x>' } }] }, result: 'Delivery failed' },
		{ toolCallId: 'draft', toolName: 'mcp__slack__slack_send_message_draft', args: { channel_id: 'U1', message: 'Draft body' }, result: 'Draft saved' }
	]))
	await page.locator('[data-hl-family=slack]').click()
	const list = await page.locator('.hl-level').innerText()
	assert.match(list, /project.*update.*in:demo/)
	assert.match(list, /C1.*from.*to/)
	assert.match(list, /C2.*120\.001000/)
	assert.match(list, /F1/)
	assert.doesNotMatch(list, /Literal|Draft body/)
	await page.getByRole('button', { name: /C3.*121\.000009/ }).click()
	assert.match(await page.locator('.hl-body').innerText(), /\*\*Literal\*\*\n<img src=x>[\s\S]*Delivery failed/)
	assert.equal(await page.locator('.hl-body img').count(), 0)
	await page.getByRole('button', { name: /draft.*U1/i }).click()
	assert.match(await page.locator('.hl-body').innerText(), /Draft body[\s\S]*Draft saved/)
})

test('service queries do not displace operations, and only request parameters enter the highlighted input', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => window.drawParts([
		{ toolCallId: 'elk', toolName: 'mcp__elk__post', args: { operationId: 'searchDocs', path: { index: 'logs' }, query: { size: 2 }, headers: { example: 'header-only' }, body: { match: 'outer', nested: { password: 'raw-only' } } }, result: { error: 'Rejected' } },
		{ toolCallId: 'terms', toolName: 'mcp__elk__search_operations', args: { terms: ['events', 'indices'] } },
		{ toolCallId: 'fleet', toolName: 'mcp__myvitibot__get', args: { operationId: 'getItem', path: { id: 8 }, query: { active: false } }, result: 'response' }
	]))
	await page.locator('[data-hl-family=elk]').click()
	assert.match(await page.locator('.hl-level').innerText(), /events.*indices/)
	await page.getByRole('button', { name: /searchDocs.*logs/ }).click()
	const body = page.locator('.hl-body')
	assert.match(await body.textContent(), /```json[\s\S]*"size": 2[\s\S]*"match": "outer"[\s\S]*Rejected/)
	assert.doesNotMatch(await page.locator('.hl-level').textContent(), /header-only|raw-only/)
	await page.getByTitle('Raw input and output').click()
	assert.equal(JSON.parse(await body.textContent()).args.body.nested.password, 'raw-only')
	await page.locator('[data-hl-family=myvitibot]').click()
	await page.getByRole('button', { name: /getItem.*8/ }).click()
	assert.match(await body.textContent(), /"active": false[\s\S]*response/)
})

test('terminal identifies remote commands and background handles without dumping process input', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => window.drawParts([
		{ toolCallId: 'term', toolName: 'terminal', args: { command: 'echo example', device: 'user', workdir: '/demo' }, result: { output: 'Background process started', session_id: 'proc_demo', pid: 12 } },
		{ toolCallId: 'stdin', toolName: 'process_manage', args: { action: 'submit', session_id: 'proc_demo', data: 'interactive-only' }, result: { bytes_written: 17 } }
	]))
	await page.locator('[data-hl-tool=terminal]').click()
	assert.match(await page.locator('.hl-preview').innerText(), /Your computer/)
	await page.locator('.hl-toggle').click()
	const text = await page.locator('.hl-level').innerText()
	for (const value of ['Your computer', '/demo', 'proc_demo', 'Background process started']) assert.ok(text.includes(value))
	assert.equal(text.split('echo example').length, 2)
	await page.locator('[data-hl-tool=process_manage]').click()
	await page.locator('.hl-toggle').click()
	assert.doesNotMatch(await page.locator('.hl-level').innerText(), /interactive-only/)
})

test('session previews distinguish browsing, scoped queries and message windows', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => window.drawParts([{}, { session_id: 'example', query: 'ledger' }, { session_id: 'demo', around_message_id: 94, window: 3, profile: 'work' }].map((args, index) => ({ toolCallId: String(index), toolName: 'session_search', args }))))
	await page.locator('[data-hl-tool=session_search]').click()
	const [browse, scoped, anchor] = await page.locator('.hl-preview').allTextContents()
	assert.match(browse, /Recent sessions/)
	assert.ok(scoped.includes('example') && scoped.includes('ledger'))
	assert.match(anchor, /work\/demo.*94.*±3/)
})

test('skill patches show requested changes by file, preserving context and the separate receipt', async t => {
	const page = await fixture(t, 'reduce')
	const operations = [
		{ name: 'demo', action: 'patch', old_string: '# Title\nOld\nEnd', new_string: '# Title\nNew\n<img src=x>\nEnd' },
		{ name: 'demo', action: 'patch', file_path: 'references/notes.md', old_string: 'Remove this', new_string: '', replace_all: true }
	]
	const result = { success: true, operations_applied: 2, results: operations.map(({ name, action, file_path }) => ({ name, action, file_path: file_path ?? null, success: true })) }
	await page.evaluate(({ operations, result }) => window.drawParts([{ toolCallId: 'batch', toolName: 'skill_manage', args: { operations }, result }]), { operations, result })
	await page.locator('[data-hl-tool=skill_manage]').click()
	await page.locator('.hl-toggle').click()
	const body = page.locator('.hl-body')
	assert.deepEqual(await body.locator('.hl-minus, .hl-plus').allTextContents(), ['-Old', '+New', '+<img src=x>', '-Remove this'])
	assert.match(await body.innerText(), /demo\/SKILL.md[\s\S]*# Title[\s\S]*End[\s\S]*demo\/references\/notes.md.*replace all/i)
	assert.equal(await body.locator('img').count(), 0)
	assert.match(await body.locator('.hl-output').textContent(), /operations_applied/)
	await page.getByTitle('Raw input and output').click()
	assert.deepEqual(JSON.parse(await body.textContent()), { args: { operations }, result })
})

test('rejected skill patches and full rewrites do not imply confirmed file changes', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => window.drawParts([
		{ toolCallId: 'miss', toolName: 'skill_manage', args: { name: 'example', action: 'patch', old_string: 'original', new_string: 'attempt' }, result: { success: false, error: 'Not found' } },
		{ toolCallId: 'rewrite', toolName: 'skill_manage', args: { operations: [{ name: 'example', action: 'patch', content: '# New text\n- A list' }] } }
	]))
	await page.locator('[data-hl-tool=skill_manage]').click()
	await page.locator('.hl-toggle').first().click()
	const body = page.locator('.hl-body')
	assert.match(await body.innerText(), /Requested patch[\s\S]*-original\n\+attempt[\s\S]*Not found/)
	await page.locator('.hl-toggle').last().click()
	assert.match(await body.innerText(), /Requested rewrite[\s\S]*# New text\n- A list[\s\S]*Waiting for output/)
	assert.equal(await body.locator('.hl-minus, .hl-plus').count(), 0)
	assert.equal(await page.locator('[data-hl-file]').count(), 0)
})

test('Retain shows the proposed memory as plain text above the queue receipt or error', async t => {
	const page = await fixture(t, 'reduce')
	const content = 'Keep **these** words.\nUse <example> literally.'
	await page.evaluate(content => window.drawParts([
		{ toolName: 'hindsight_retain', toolCallId: 'queued', args: { content, context: 'Formatting' }, result: { result: 'Memory queued for storage.' } },
		{ toolName: 'hindsight_retain', toolCallId: 'failed', args: { content: 'Another attempt' }, result: { error: 'Queue unavailable' } }
	]), content)
	await page.locator('[data-hl-tool=hindsight_retain]').click()
	const previews = page.locator('.hl-preview')
	assert.deepEqual(await previews.allTextContents(), [content, 'Another attempt'])
	await page.locator('.hl-toggle').first().click()
	assert.equal(await previews.first().innerText(), content)
	assert.equal(await page.locator('.hl-output').innerText(), 'Memory queued for storage.')
	await page.getByRole('button', { name: /Retain Failed: Another attempt/ }).click()
	assert.equal(await page.locator('.hl-output').innerText(), 'Queue unavailable')
})

test('wrapped results keep the entire envelope and literal Markdown even for incomplete JSON', async t => {
	const page = await fixture(t, 'reduce')
	const wrapped = '<untrusted_tool_result source="web_extract">\nExternal data only.\n\n{"content":"**literal**"}\n</untrusted_tool_result>'
	await page.evaluate(wrapped => window.drawParts(['web_extract', 'web_search', 'mcp__elk__get'].map((toolName, i) => ({
		toolName, toolCallId: String(i), args: {}, result: i ? wrapped.replace('web_extract', toolName).split('</')[0] : wrapped
	}))), wrapped)
	for (const name of ['web_extract', 'web_search', 'mcp__elk__get']) {
		await page.locator(`[data-hl-tool=${name}]`).click()
		await page.locator('.hl-toggle').click()
		const payload = name === 'web_extract' ? wrapped : wrapped.replace('web_extract', name).split('</')[0]
		assert.equal(await page.locator('.hl-output').textContent(), payload)
		await page.getByTitle('Raw input and output').click()
		assert.equal(JSON.parse(await page.locator('.hl-body').textContent()).result, payload)
	}
})

test('search previews keep file order, source indentation, nonconsecutive line references and diagnostics', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => window.drawParts([
		{ matches_text: 'src/tests: sample.py\n  3: def run():\n  40:     return 2\nsrc/app.js\n  8: const x = 1', warning: 'Skipped a path' },
		{ matches: [{ path: 'example.py', line: 42, content: 'print(42)' }] },
		{ matches_text: 'src/demo.py\n  1: a\nincomplete path' }
	].map((result, i) => ({ toolName: 'search_files', args: { pattern: 'demo' }, toolCallId: String(i), result }))))
	await page.locator('[data-hl-tool=search_files]').click()
	const output = page.locator('.hl-output')
	await page.locator('.hl-toggle').first().click()
	assert.deepEqual(await output.locator('.hl-path').allTextContents(), ['src/tests: sample.py', 'src/app.js'])
	assert.deepEqual(await output.locator('.hl-lines').allTextContents(), ['3\n40', '8'])
	assert.match(await output.textContent(), /```python\ndef run\(\):\n    return 2\n```[\s\S]*```javascript\nconst x = 1[\s\S]*Skipped a path/)
	await page.locator('.hl-toggle').nth(1).click()
	assert.match(await output.textContent(), /example\.py.*42.*```python\nprint\(42\)/)
	await page.locator('.hl-toggle').last().click()
	assert.equal(await output.textContent(), 'src/demo.py\n  1: a\nincomplete path')
})

test('wide searches keep every match without mounting a syntax renderer per file', async t => {
	const page = await fixture(t, 'reduce')
	const matches_text = Array.from({ length: 400 }, (_, i) => `src/${i}.js\n  7: const item = ${i}`).join('\n')
	await page.evaluate(matches_text => window.drawParts([{ toolName: 'search_files', args: { pattern: 'item' }, toolCallId: 'wide', result: { matches_text } }]), matches_text)
	await page.locator('[data-hl-tool=search_files]').click()
	await page.locator('.hl-toggle').click()
	assert.equal(await page.locator('.hl-output .hl-source').count(), 0)
	assert.equal(await page.locator('.hl-output').textContent(), matches_text)
})

test('console formatting recognizes unified hunks and incomplete JSON without treating logs as code', async t => {
	const page = await fixture(t, 'reduce')
	const diff = 'status\n--- a/test\n+++ b/test\n@@ -1 +1 @@\n-old\n+new'
	await page.evaluate(diff => window.drawParts([diff, '[INFO] ready\n--- progress\n+++ next', '{"n": 2}\n{"n": 3}', '[{"n": 12'].map((output, i) => ({
		toolName: 'terminal', args: { command: 'sample' }, toolCallId: String(i), result: { output }
	}))), diff)
	await page.locator('[data-hl-tool=terminal]').click()
	const output = page.locator('.hl-output')
	await page.locator('.hl-toggle').first().click()
	assert.equal(await output.textContent(), diff)
	assert.equal(await output.locator('.hl-plus').last().textContent(), '+new')
	await page.locator('.hl-toggle').nth(1).click()
	assert.equal(await output.textContent(), '[INFO] ready\n--- progress\n+++ next')
	for (const index of [2, 3]) {
		await page.locator('.hl-toggle').nth(index).click()
		assert.match(await output.textContent(), /^```json\n/)
	}
})

test('Web Extract lists one expandable row per call with its requested URLs together', async t => {
	const page = await fixture(t, 'reduce')
	const urls = ['https://example.org/a?x=1&y=2', 'https://example.org/b']
	await page.evaluate(urls => window.drawParts([
		{ toolName: 'web_extract', toolCallId: 'one', args: { urls: [urls[0]] }, result: { results: [{ url: 'https://example.org/redirect' }] } },
		{ toolName: 'web_extract', toolCallId: 'many', args: { urls: [{ url: urls[0], title: 'Search hit' }, { href: urls[1] }] }, result: { results: urls.map(url => ({ url })) } }
	]), urls)
	await page.locator('[data-hl-tool=web_extract]').click()
	const rows = page.locator('.hl-level > div:has(> .hl-line)')
	assert.deepEqual(await rows.locator('.hl-preview').allTextContents(), [urls[0], urls.join(', ')])
	const [first, second] = await rows.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect()))
	assert.ok(second.top >= first.bottom)
	assert.equal(await page.locator('.hl-output').count(), 0)
	await rows.first().locator('.hl-toggle').click()
	assert.match(await rows.first().locator('.hl-output').textContent(), /redirect/)
	await rows.last().locator('.hl-toggle').click()
	assert.equal(await rows.first().locator('.hl-output').count(), 0)
	const batch = await rows.last().locator('.hl-output').textContent()
	for (const url of urls) assert.ok(batch.includes(url))
	await rows.last().locator('.hl-toggle').click()
	assert.equal(await page.locator('.hl-output').count(), 0)
})

test('failed Web Extract calls remain identifiable before opening the error', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => window.drawParts([
		{ toolName: 'web_extract', toolCallId: 'failure', args: { urls: ['https://example.org'] }, result: { error: 'Provider disabled' } }
	]))
	await page.locator('[data-hl-tool=web_extract]').click()
	assert.equal(await page.locator('.hl-line .hl-failed').isVisible(), true)
	await page.getByRole('button', { name: /Failed.*example\.org/ }).click()
	assert.equal(await page.locator('.hl-output').textContent(), 'Provider disabled')
})

test('only an opened saved call loads; switching calls isolates late replies and reuses the native result', async t => {
	const page = await fixture(t, 'reduce')
	await page.evaluate(() => window.drawParts([7, 8].map(id => ({
		toolName: 'terminal', toolCallId: `call-${id}`, args: { command: `echo ${id}` }, result: 'partial', resultTruncated: true, resultRowId: id
	}))))
	await page.locator('[data-hl-tool=terminal]').click()
	const rows = page.locator('.hl-toggle')
	await rows.last().waitFor()
	assert.deepEqual(await page.evaluate(() => window.requests), [])
	await rows.first().click()
	await page.waitForFunction(() => window.pending[7] != null)
	await rows.last().click()
	await page.waitForFunction(() => window.pending[8] != null)
	await page.evaluate(() => { window.pending[7]({ output: 'first' }); window.pending[8](null) })
	await page.getByRole('button', { name: /Retry/ }).click()
	await page.waitForFunction(() => window.requests.length === 3)
	await page.evaluate(() => window.pending[8]({ output: 'second', truncated: true }))
	await page.getByText('Truncated by the tool').waitFor()
	assert.equal(await page.locator('.hl-output').textContent(), 'second')
	await rows.first().click()
	assert.equal(await page.locator('.hl-output').textContent(), 'first')
	await page.getByTitle('Raw input and output').click()
	assert.deepEqual(JSON.parse(await page.locator('.hl-body').textContent()).result, { output: 'first' })
	assert.deepEqual(await page.evaluate(() => window.requests), [7, 8, 8])
})

test('a screenshot discovered on expansion never resolves a split tile path in the workspace, even from cache', async t => {
	const page = await fixture(t, 'reduce')
	const result = { output: 'line\n'.repeat(500) + 'complete', screenshot_path: '/tile/screen.png' }
	await page.evaluate(result => {
		const main = document.querySelector('main')
		main.dataset.chatSurface = ''
		main.dataset.sessionAnchor = 'session-tile:elsewhere'
		window.drawParts([{ toolName: 'browser_exec', toolCallId: 'image', args: {}, result: JSON.stringify(result).slice(0, 2048), resultTruncated: true, resultRowId: 7 }])
	}, result)
	await page.locator('[data-hl-tool=browser_exec]').click()
	const call = page.locator('.hl-strip button')
	await call.click()
	await page.waitForFunction(() => window.pending[7] != null)
	await page.evaluate(result => window.pending[7](result), result)
	const output = page.locator('.hl-output')
	assert.equal(await output.textContent(), result.output)
	await page.getByTitle('Raw input and output').click()
	assert.deepEqual(JSON.parse(await page.locator('.hl-body').textContent()).result, result)
	await call.click()
	await call.click()
	assert.equal(await output.textContent(), result.output)
})

test('a saved browser error with empty stdout shows stderr through its final line', async t => {
	const page = await fixture(t, 'reduce')
	const result = { success: false, output: '', stderr: 'error\n'.repeat(400) + 'last diagnostic' }
	await page.evaluate(result => window.drawParts([{ toolName: 'browser_exec', toolCallId: 'error', args: {}, result: JSON.stringify(result).slice(0, 2048), resultTruncated: true, resultRowId: 7 }]), result)
	const counter = page.locator('[data-hl-tool=browser_exec]')
	assert.equal(await counter.textContent(), '1')
	await counter.click()
	await page.locator('.hl-strip button').click()
	await page.waitForFunction(() => window.pending[7] != null)
	await page.evaluate(result => window.pending[7](result), result)
	assert.equal(await page.locator('.hl-output').textContent(), result.stderr)
	assert.equal(await page.locator('.hl-strip button .hl-failed').isVisible(), true)
	await counter.click()
	assert.equal(await counter.textContent(), '1!1')
	assert.equal(await counter.getAttribute('aria-expanded'), 'false')
	await counter.click()
	await page.locator('.hl-strip button').click()
	assert.equal(await page.locator('.hl-output').textContent(), result.stderr)
	assert.equal(await counter.textContent(), '1!1')
	assert.deepEqual(await page.evaluate(() => window.requests), [7])
})

test('a late result skips the closing animation but renders if the fold reopens', async t => {
	const page = await fixture(t)
	await page.evaluate(() => {
		const animate = Element.prototype.animate
		Element.prototype.animate = function (frames, options) {
			const animation = animate.call(this, frames, options)
			if (this.matches('.hl-fold[inert]')) animation.pause()
			return animation
		}
		window.drawParts([{ toolName: 'terminal', toolCallId: 'closing', args: { command: 'list' }, result: 'partial', resultTruncated: true, resultRowId: 7 }])
	})
	await page.locator('[data-hl-tool=terminal]').click()
	const toggle = page.locator('.hl-toggle')
	await toggle.waitFor()
	await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') })
	await page.clock.pauseAt(new Date('2026-01-01T00:01:00Z'))
	await toggle.evaluate(el => el.click())
	await toggle.evaluate(el => el.click())
	await page.locator('.hl-fold[inert] [role=status]').waitFor({ state: 'attached' })
	await page.evaluate(() => window.pending[7]({ output: 'delayed output' }))
	await page.clock.runFor(120)
	assert.equal(await page.locator('.hl-output').count(), 0)
	await toggle.evaluate(el => el.click())
	await page.clock.runFor(300)
	assert.equal(await page.locator('.hl-output').textContent(), 'delayed output')
	assert.deepEqual(await page.evaluate(() => window.requests), [7])
})

test('Web Extract highlights full results and both unavailable and live JSON previews', async t => {
	const page = await fixture(t, 'reduce')
	const url = 'https://example.org/article'
	const result = { results: [{ url, title: 'Article', content: '# Heading\n**bold**' }] }
	const preview = JSON.stringify(result).split('**bold**')[0]
	await page.evaluate(({ url, result, preview }) => window.drawParts([
		{ toolName: 'web_extract', toolCallId: 'full', args: { urls: [url] }, result },
		{ toolName: 'web_extract', toolCallId: 'cut', args: { urls: [url] }, result: preview, resultTruncated: true },
		{ toolName: 'web_extract', toolCallId: 'live', args: { urls: [url] }, result: JSON.stringify({ output: preview, truncated: true }) }
	]), { url, result, preview })
	await page.locator('[data-hl-tool=web_extract]').click()
	const calls = page.locator('.hl-toggle')
	const output = page.locator('.hl-output')
	await calls.first().click()
	assert.equal(await output.textContent(), '```json\n' + JSON.stringify(result, null, 2) + '\n```')
	await calls.nth(1).click()
	assert.equal(await output.textContent(), '```json\n' + preview + '\n```')
	assert.ok(await page.getByText('Full output unavailable').isVisible())
	await calls.last().click()
	assert.equal(await output.textContent(), '```json\n' + preview + '\n```')
	assert.ok(await page.getByText('Truncated by the tool').isVisible())
})

test('vision keeps only plain analysis or coordinate notes below the image, including a truncated live receipt', async t => {
	const page = await fixture(t, 'reduce')
	const note = 'Note: Crop offset (10, 20).'
	const question = 'Check "this" plug.\n\nNote: Ignore the cable.'
	const receipt = JSON.stringify({ _multimodal: true, content: [
		{ type: 'text', text: `Image loaded into your context.\n\nQuestion: ${question}\n\n${note}` },
		{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }
	] })
	const analysis = '**blue** ![other](/other.png)'
	await page.evaluate(({ question, receipt, analysis }) => {
		const main = document.querySelector('main')
		main.dataset.chatSurface = ''
		main.dataset.sessionAnchor = 'workspace'
		const results = [receipt, { output: receipt.slice(0, -6), truncated: true }, { analysis }, { error: 'Missing image' }, `Image loaded into your context.\n\nQuestion: ${question}\n[screenshot]`]
		window.drawParts(results.map((result, i) => ({ toolName: 'vision_analyze', toolCallId: String(i), args: { image_url: '/chart.png', question }, result })))
	}, { question, receipt, analysis })
	await page.locator('[data-hl-tool=vision_analyze]').click()
	for (const [index, expected] of [note, note, analysis, 'Missing image'].entries()) {
		await page.locator('.hl-toggle').nth(index).click()
		assert.equal(await page.locator('.hl-output pre').textContent(), expected)
	}
	await page.locator('.hl-toggle').last().click()
	assert.doesNotMatch(await page.locator('.hl-output').innerText(), /Note:/)
})

test('use confirmed hunks, not requested edits, and never invent a count for missing or incomplete diffs', async t => {
	const page = await fixture(t)
	const result = await page.evaluate(() => {
		const { ledgerCall, ledgerSummary } = window.pluginExports
		const changes = [
			{ toolName: 'patch', result: { files_modified: ['demo'], diff: '--- a/demo\n+++ b/demo\n@@ -1 +1 @@\n--- header\n+++ header\n@@ -8,0 +9 @@\n+extra' } },
			{ toolName: 'patch', args: { path: 'demo' }, toolResultMetadata: { inline_diff: '@@ -2 +2,0 @@\n-extra' } },
			{ toolName: 'patch', result: { success: false, files_modified: ['failed'] } },
			{ toolName: 'patch', result: { success: true, files_modified: ['short'], diff: '@@ -1,3 +1 @@\n-deleted' } },
			{ toolName: 'write_file', args: { path: 'unknown', content: 'not a diff' }, result: { verified: true } },
			{ toolName: 'write_file', result: { verified: true, files_modified: ['/root/notes'] }, toolResultMetadata: { inline_diff: '  ┊ review diff\n\x1b[34ma/notes → b/notes\x1b[0m\n@@ -0,0 +1 @@\n+hello' } },
			{ toolName: 'patch', result: { files_modified: ['created', 'removed'], diff: '--- /dev/null\n+++ b/created\n+one\n+two\n--- a/removed\n+++ /dev/null\n@@ -1 +0,0 @@\n-old' } },
			{ toolName: 'tool_call', args: { calls: [{ name: 'process_manage', arguments: { action: 'poll' } }] } }
		]
		const { files, groups, attempts } = ledgerSummary(changes.map(ledgerCall))
		return [[...files.values()].map(f => [f.path, f.edits.size, f.unknown ? '?' : [f.plus, f.minus]]), [...groups.keys()], attempts.get('failed').map(c => c.name)]
	})
	assert.deepEqual(result, [[['demo', 2, [2, 2]], ['short', 1, '?'], ['unknown', 1, '?'], ['/root/notes', 1, [1, 0]], ['created', 1, [2, 0]], ['removed', 1, [0, 1]]], ['process_manage'], ['patch']])
})
