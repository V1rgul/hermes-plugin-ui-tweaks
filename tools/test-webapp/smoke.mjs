import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// Execute against the persistent real Webapp. No fixture DOM, SDK replacement or model request.
async function smoke(page, context, shot) {
	const check = (condition, message) => { if (!condition) throw new Error(message) }
	const preferencesKey = 'hermes.plugin.hermes-wide-previews.preferences'
	const disclosuresKey = 'hermes.desktop.toolDisclosure.v1'
	const hideDiffsKey = 'hermes.desktop.toolView.hideCodeDiffs'
	const decisionsKey = 'hermes.desktop.pluginDecisions.v2'
	const drawersKey = 'hermes.desktop.collapsedStatusDrawers.v1'
	const opensKey = 'hermes.plugin.hermes-wide-previews.openStatusDrawers'
	const queueKey = 'hermes.desktop.composerQueue.v1'
	const treeChoicesKey = 'hermes.plugin.hermes-wide-previews.treeChoices'
	const keys = [preferencesKey, disclosuresKey, hideDiffsKey, decisionsKey, drawersKey, opensKey, queueKey, treeChoicesKey]
	const saved = await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), keys)
	const errors = []
	page.on('pageerror', error => errors.push(error.message))
	const report = { environment: 'real Hermes Webapp', data: 'invented; no live model turns', checks: [] }
	const style = page.locator('style[data-hermes-plugin="hermes-wide-previews"]')
	const ready = async () => {
		await style.waitFor({ state: 'attached', timeout: 60000 })
		await page.getByRole('button', { name: /^backend v/ }).waitFor({ timeout: 60000 })
		const later = page.getByRole('button', { name: "I'll choose a provider later", exact: true })
		// The credential check can finish after the gateway connects. A fresh profile must wait for its picker; a profile with a configured provider never shows it.
		const skipped = await page.evaluate(() => localStorage.getItem('hermes-onboarding-skipped-v1') === '1' || localStorage.getItem('hermes-desktop-onboarded-v1') !== null)
		if (!skipped) await later.waitFor({ state: 'visible', timeout: 60000 })
		if (await later.isVisible()) await later.click()
		const decline = page.getByRole('button', { name: 'No thanks', exact: true })
		if (await decline.isVisible()) await decline.click()
		// Hermes 1.0 introduces its redesigned shell once per profile. Its button has a typographic apostrophe.
		const newLook = page.getByRole('button', { name: /^Let[’']s get to work$/ })
		if (await newLook.isVisible()) await newLook.click()
	}
	const route = async hash => {
		await page.evaluate(hash => { location.hash = hash }, hash)
		// Provisional history can paint even when the gateway refuses to adopt the session.
		if (hash.startsWith('/ui-tweaks-example-')) {
			// The first resume after a reload can still be in flight ten seconds after the backend badge appears.
			await page.waitForFunction(id => window.__HERMES_PLUGIN_SDK__.host.state.activeSessionId.get() === id, hash.slice(1), { timeout: 30000 }).catch(error => {
				throw new Error(`Could not resume ${hash}. Check the fixture gateway log; older model-free seeds need a fresh test home.`, { cause: error })
			})
		}
	}
	// Hermes 1.0 folds a finished turn's work under one "Worked for" line; its calls mount only while it is open.
	const workToggle = () => page.locator('[data-slot="aui_turn-work-summary"] button[aria-expanded]').first()
	const openWork = async () => {
		await workToggle().waitFor()
		if (await workToggle().getAttribute('aria-expanded') !== 'true') await workToggle().click()
		await expanded(workToggle(), true)
	}
	const treeMarks = () => page.evaluate(() => Array.from(document.querySelectorAll('[data-slot="aui_assistant-message-content"] [data-tool-row]'), row => (row.dataset.hermesTree || '-') + ('hermesTreeFolded' in row.dataset ? '+folded' : '')).join(' '))
	const awaitMarks = async (expected, message) => {
		await page.waitForFunction(expected => Array.from(document.querySelectorAll('[data-slot="aui_assistant-message-content"] [data-tool-row]'), row => (row.dataset.hermesTree || '-') + ('hermesTreeFolded' in row.dataset ? '+folded' : '')).join(' ') === expected, expected, { timeout: 10000 }).catch(async () => { throw new Error(`${message}, got ${await treeMarks()}`) })
	}
	const statusToggle = () => page.locator('[data-slot="status-drawer-toggle"]').first()
	const queueToggle = () => page.locator('[data-slot="composer-status-stack"] .status-section-trigger:has(.codicon-layers, .codicon-debug-pause)').first()
	const queuedTextToggle = () => page.locator('[data-slot="status-row"]').filter({ hasText: 'Invented queued prompt 1 — renderer test only' }).locator('.status-row-actions button[aria-expanded]').first()
	const historyExpanded = async expected => {
		await page.getByText('Invented long history prompt — renderer test only', { exact: false }).waitFor()
		await page.waitForFunction(expected => {
			const el = document.querySelector('[data-slot="aui_user-message-root"] .sticky-human-clamp')
			return el && (el.clientHeight >= el.scrollHeight) === expected
		}, expected)
	}
	// Clicking the sent prompt opens the native inline editor; the plugin only raises that editor's cap.
	const editBoxTall = async expected => {
		await historyExpanded(false)
		await page.locator('[data-slot="aui_user-message-root"] button.composer-human-message').first().click()
		const editor = page.locator('[data-slot="aui_edit-composer-root"] .ui-prompt-input-editor__input').first()
		await editor.waitFor()
		const { max, height, scroll, tall } = await editor.evaluate(el => ({ max: parseFloat(getComputedStyle(el).maxHeight), height: el.clientHeight, scroll: el.scrollHeight, tall: Math.min(36 * parseFloat(getComputedStyle(document.documentElement).fontSize), innerHeight * 0.7) }))
		check(Math.abs(max - (expected ? tall : 192)) < 1, `The prompt edit box cap must be ${expected ? 'raised' : 'native'}: ${max}px`)
		if (expected) check(height === scroll && height > 192, `The seeded prompt must fit the raised edit box: ${height}/${scroll}px`)
		await page.keyboard.press('Escape')
		await page.locator('[data-slot="aui_edit-composer-root"]').waitFor({ state: 'detached' })
	}
	// `notices` invented background-process results come first, as the gateway lists automatic turns: no edit/send controls, bracketed text.
	const setQueue = async (count, notices = 0) => {
		// Invented input through the real cross-window queue store, not replacement DOM/SDK or a model turn.
		// Server-owned rows are excluded from both native auto-drainers; never submit these test prompts.
		await page.evaluate(({ key, count, notices }) => {
			const oldValue = localStorage.getItem(key)
			const state = JSON.parse(oldValue || '{}')
			if (count || notices) state['ui-tweaks-example-preview'] = [...Array.from({ length: notices }, (_, index) => ({
				id: `ui-tweaks-notice-${index}`, text: `Invented notice ${index + 1} — renderer test only`, automatic: true, attachments: [], queuedAt: Date.now(), serverStatus: 'queued', serverControls: []
			})), ...Array.from({ length: count }, (_, index) => ({
				id: `ui-tweaks-queue-${index}`, text: `Invented queued prompt ${index + 1} — renderer test only\n` + Array.from({ length: 8 }, (_, line) => `Long queued text line ${line + 1}`).join('\n'), attachments: [], queuedAt: Date.now(), serverStatus: 'queued'
			}))]
			else delete state['ui-tweaks-example-preview']
			const newValue = JSON.stringify(state)
			localStorage.setItem(key, newValue)
			window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue, storageArea: localStorage, url: location.href }))
		}, { key: queueKey, count, notices })
	}
	const editToggle = () => page.locator('[data-tool-row]').filter({ hasText: 'example.txt' }).filter({ has: page.locator('button[aria-expanded]') }).last().locator('button[aria-expanded]').first()
	const expanded = async (locator, expected) => {
		await locator.waitFor()
		await page.waitForFunction(({ selector, expected }) => document.querySelector(selector)?.getAttribute('aria-expanded') === String(expected), { selector: await locator.evaluate(el => {
			// A test-owned attribute only identifies the real control; it does not replace its behavior.
			el.setAttribute('data-smoke-toggle', 'target')
			return '[data-smoke-toggle="target"]'
		}), expected })
		await locator.evaluate(el => el.removeAttribute('data-smoke-toggle'))
	}
	try {
		await page.evaluate(({ preferencesKey, disclosuresKey, hideDiffsKey, decisionsKey, drawersKey, opensKey, queueKey }) => {
			localStorage.setItem(preferencesKey, JSON.stringify({ toolLayout: 'tree', expandWorkedFor: false, expandToolCalls: true, foldFileEdits: true, foldStatusStack: true, expandQueuedPrompts: true, expandQueuedPromptText: true, tallerPromptEditor: true }))
			localStorage.removeItem(disclosuresKey)
			localStorage.removeItem(drawersKey)
			localStorage.removeItem(opensKey)
			localStorage.removeItem(queueKey)
			localStorage.setItem(hideDiffsKey, 'false')
			const decisions = JSON.parse(localStorage.getItem(decisionsKey) || '{}')
			localStorage.setItem(decisionsKey, JSON.stringify({ ...decisions, 'hermes-wide-previews': true }))
		}, { preferencesKey, disclosuresKey, hideDiffsKey, decisionsKey, drawersKey, opensKey, queueKey })
		await page.reload()
		await ready()
		// Starts with the "Worked for" default off and no stored fold choice: the turn rests folded as in native Desktop.
		await route('/ui-tweaks-example-tools')
		await page.getByText('Invented history for testing only.', { exact: false }).waitFor()
		await workToggle().waitFor()
		await page.waitForTimeout(500)
		check(await workToggle().getAttribute('aria-expanded') === 'false' && await page.locator('[data-tool-row]').count() === 0, 'With its switch off, a finished turn must stay folded under “Worked for”')
		await route('/settings?tab=plugins&plugin=hermes-wide-previews%3Asettings')
		const workedForSwitch = page.getByRole('switch', { name: 'Finished turns: expand work by default', exact: true })
		await workedForSwitch.waitFor()
		check(await workedForSwitch.getAttribute('aria-checked') === 'false', 'The “Worked for” switch must read the stored off state')
		await workedForSwitch.click()
		check(await workedForSwitch.getAttribute('aria-checked') === 'true', 'The “Worked for” switch must turn on')
		await route('/ui-tweaks-example-tools')
		await page.getByText('Invented history for testing only.', { exact: false }).waitFor()
		// No click from the test: the plugin opens it.
		await expanded(workToggle(), true)
		await page.locator('[data-tool-row]').first().waitFor()
		report.checks.push('“Worked for” stays natively folded with its switch off; switched on live, a finished turn opens by itself and its calls mount')
		await expanded(editToggle(), false)
		check(await page.locator('[data-tool-row]').count() >= 3, 'Real tool rows must render the read/search list and the separate edit')
		await awaitMarks('first middle last', 'One stored batch across the list and the separate edit card must form one tree')
		const treeIcons = page.locator('[data-hermes-tree-icon]:visible')
		check(await treeIcons.count() === 3 && !await page.locator('[data-tool-row] [data-slot="tool-glyph"]:visible').count(), 'Tree replaces the native read, search and edit icons without doubling them')
		// Hit tests need the startup Connecting overlay gone: it covers the shell while the app underneath is already interactive.
		await page.getByText(/^connecting[.… ]*$/i).waitFor({ state: 'hidden' })
		const connectors = await page.evaluate(() => {
			const rows = Array.from(document.querySelectorAll('[data-slot="aui_assistant-message-content"] [data-hermes-tree]'))
			const toggle = rows[0].querySelector(':scope > [data-hermes-tree-head] > button')
			const at = toggle.getBoundingClientRect()
			const box = getComputedStyle(toggle, '::before')
			const boxRect = { left: at.left + parseFloat(box.left), top: at.top + parseFloat(box.top), width: parseFloat(box.width), height: parseFloat(box.height) }
			const center = { x: boxRect.left + boxRect.width / 2, y: boxRect.top + boxRect.height / 2 }
			const first = rows[0].querySelector('[data-slot="disclosure-row-toggle"]')
			const firstAt = first.getBoundingClientRect()
			const hit = document.elementFromPoint(center.x, center.y)
			return {
				box: boxRect,
				boxHit: toggle.contains(hit),
				hitTag: (({ tagName, className, dataset }) => `${tagName} ${String(className).slice(0, 60)} ${JSON.stringify(dataset)}`)(hit || { tagName: 'none', className: '', dataset: {} }),
				firstHit: first.contains(document.elementFromPoint(firstAt.left + 4, firstAt.top + firstAt.height / 2)),
				indent: rows[0].querySelector(':scope > div:first-child').getBoundingClientRect().left - rows[0].getBoundingClientRect().left,
				name: toggle.textContent.trim(),
				rows: rows.map(row => {
					const rect = row.getBoundingClientRect()
					const before = getComputedStyle(row, '::before')
					const after = getComputedStyle(row, '::after')
					return { top: rect.top, bottom: rect.bottom, content: before.content, railTop: rect.top + parseFloat(before.top), railBottom: rect.top + parseFloat(before.top) + parseFloat(before.height), branch: rect.top + parseFloat(after.top), stroke: before.borderInlineStartWidth, branchStroke: after.borderBlockStartWidth, pointerEvents: before.pointerEvents }
				})
			}
		})
		check(Math.abs(connectors.indent - 16) < 1, `Tree calls must be indented 16px, got ${connectors.indent}`)
		check(connectors.boxHit && connectors.name === '3 tool calls', `The minus box must be the tree's own labelled button, got ${JSON.stringify({ box: connectors.box, hit: connectors.boxHit, name: connectors.name, hitTag: connectors.hitTag })}`)
		check(connectors.firstHit, 'The box must not cover the first call’s own toggle')
		check(Math.abs(connectors.rows[0].branch - (connectors.box.top + connectors.box.height / 2)) < 1, 'The box must sit level with the first call')
		check(Math.abs(connectors.rows[0].railTop - (connectors.box.top + connectors.box.height)) < 1, 'Tree rail must start at the box without a gap')
		for (const [index, line] of connectors.rows.entries()) {
			check(line.content === '""' && line.stroke === '1px' && line.branchStroke === '1px', 'Each tree row must paint both connector strokes')
			check(line.pointerEvents === 'none', 'Connectors must not intercept native controls')
			if (index) check(Math.abs(connectors.rows[index - 1].railBottom - line.railTop) < 1 && Math.abs(connectors.rows[index - 1].bottom - line.top) < 1, `Tree rail must stay continuous between calls, including into the edit card: ${JSON.stringify(connectors.rows)}`)
		}
		check(Math.abs(connectors.rows.at(-1).railBottom - connectors.rows.at(-1).branch) < 1, 'Last branch must end in an L')
		report.checks.push('one stored batch across the list and the separate edit card forms one tree: box on a continuous rail, final L, noninteractive decoration')
		const sizes = await page.evaluate(() => {
			const content = document.querySelector('[data-slot="aui_assistant-message-content"]')
			// A probe in the message content resolves Desktop's own token there, outside the tool blocks.
			const probe = document.createElement('span')
			probe.style.fontSize = 'var(--conversation-tool-font-size)'
			content.append(probe)
			const native = parseFloat(getComputedStyle(probe).fontSize)
			probe.remove()
			const titles = Array.from(content.querySelectorAll('[data-tool-row] [data-slot="tool-title"]'), title => parseFloat(getComputedStyle(title).fontSize))
			const list = content.querySelector(':scope > [data-tool-group]')
			const edit = content.querySelector(':scope > [data-tool-row]')
			return { native, titles, editGap: edit.getBoundingClientRect().top - list.getBoundingClientRect().bottom }
		})
		check(sizes.titles.every(size => Math.abs(size / sizes.native - 10 / 11) < 0.01), `Tool calls must run one native step smaller, inside and outside lists, got ${JSON.stringify(sizes)}`)
		check(Math.abs(sizes.editGap) < 0.5, `The edit after the list must touch it, got ${sizes.editGap}`)
		report.checks.push('tool calls one native step smaller in lists and cards alike, adjacent tool blocks gapless')
		report.treeScreenshot = await shot('integration-tool-tree')
		await route('/ui-tweaks-example-batches')
		await page.getByText('Invented history for the batch tree check', { exact: false }).waitFor()
		await openWork()
		await awaitMarks('first last first last - first last', 'Seeded batches of 2, 2 and 1 calls, a thought, then 2 must form one tree per batch')
		report.checks.push('text-less batches drawn as one run split back into one tree per stored batch; a single call stays a plain row; a thought ends the run')
		await page.locator('[data-hermes-tree="first"] > [data-hermes-tree-head] > button').nth(1).click()
		await awaitMarks('first last first+folded last+folded - first last', 'The second box must fold only its own tree')
		const folded = await page.evaluate(() => {
			const head = document.querySelectorAll('[data-hermes-tree="first"]')[1]
			const button = head.querySelector('[data-hermes-tree-head] > button')
			return { height: head.getBoundingClientRect().height, label: button.textContent, expanded: button.getAttribute('aria-expanded'), next: head.nextElementSibling?.getClientRects().length, call: document.querySelector('[data-hermes-tree="first"]').getBoundingClientRect().height }
		})
		check(folded.label === '2 tool calls' && folded.expanded === 'false' && folded.next === 0 && Math.abs(folded.height - folded.call) < 0.5, `A folded tree must take one labelled line as tall as a call: ${JSON.stringify(folded)}`)
		report.batchesScreenshot = await shot('integration-batch-trees')
		await page.reload()
		await ready()
		await route('/ui-tweaks-example-batches')
		await page.getByText('Invented history for the batch tree check', { exact: false }).waitFor()
		await openWork()
		await awaitMarks('first last first+folded last+folded - first last', 'A folded tree must stay folded after a real app reload')
		await page.locator('[data-hermes-tree-folded] > [data-hermes-tree-head] > button').click()
		await awaitMarks('first last first last - first last', 'The plus box must reopen the tree')
		report.checks.push('a tree folds into one labelled line behind a plus box, stays folded across a real reload and reopens')
		await route('/ui-tweaks-example-first-blocks')
		await page.getByText('Invented text after the math.').waitFor()
		await page.locator('[data-slot="aui_assistant-message-content"] iframe').first().waitFor()
		// The last message can mount before Desktop fills in the earlier timestamped blocks.
		await page.locator('[data-slot="aui_assistant-message-content"] > [data-slot="timeline-timestamp"] + .aui-md').nth(4).waitFor({ state: 'attached' })
		report.firstBlocks = await page.evaluate(() => Array.from(document.querySelectorAll('[data-slot="aui_assistant-message-content"] > [data-slot="timeline-timestamp"] + .aui-md'), md => {
			const block = md.firstElementChild.firstElementChild
			const at = block.getBoundingClientRect()
			return { block: block.dataset.slot || block.tagName, width: at.width, contentWidth: md.getBoundingClientRect().width, top: at.top, stampBottom: md.previousElementSibling.getBoundingClientRect().bottom }
		}))
		check(report.firstBlocks.length === 5, `The seeded opening blocks must render: ${JSON.stringify(report.firstBlocks)}`)
		for (const box of report.firstBlocks.filter(box => box.block !== 'BLOCKQUOTE')) check(Math.abs(box.width - box.contentWidth) < 1 && box.top >= box.stampBottom - 0.5, `A code card, table, preview or display math opening a text block must keep the full width below the time: ${JSON.stringify(box)}`)
		report.checks.push('code cards, tables, previews and display math that open a text block keep the full width')
		report.firstBlocksScreenshot = await shot('integration-first-blocks')
		await route('/ui-tweaks-example-tools')
		await page.getByText('Invented history for testing only.', { exact: false }).waitFor()
		await openWork()
		await editToggle().click()
		await page.locator('[data-tool-row] [data-slot="file-diff-panel"]').waitFor()
		check((await page.locator('[data-tool-row] [data-slot="file-diff-panel"]').innerText()).includes('After the invented edit.'), 'Native diff contents must reopen')
		await page.reload()
		await ready()
		await route('/ui-tweaks-example-tools')
		await page.getByText('Invented history for testing only.', { exact: false }).waitFor()
		await openWork()
		await expanded(editToggle(), true)
		report.checks.push('a manual diff choice survives a real app reload')
		report.toolsScreenshot = await shot('integration-tools')
		await workToggle().click()
		await expanded(workToggle(), false)
		await page.reload()
		await ready()
		await route('/ui-tweaks-example-tools')
		await page.getByText('Invented history for testing only.', { exact: false }).waitFor()
		await workToggle().waitFor()
		// The plugin opens a remounted fold and restores the stored choice on the next frame; give it a few.
		await page.waitForTimeout(500)
		check(await workToggle().getAttribute('aria-expanded') === 'false' && await page.locator('[data-tool-row]').count() === 0, 'A “Worked for” folded by hand must stay folded after a real app reload')
		await openWork()
		await expanded(editToggle(), true)
		report.checks.push('a “Worked for” folded by hand stays folded across a real app reload, and the diff opened inside it stays open')

		const details = async () => {
			await route('/ui-tweaks-example-long-output')
			await page.getByText('Invented history for the tool detail height check', { exact: false }).waitFor()
			await openWork()
			for (const name of ['seq 80', 'long.ts']) {
				const toggle = page.locator('[data-tool-row]').filter({ hasText: name }).locator('button[aria-expanded]').first()
				if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
				await expanded(toggle, true)
			}
			await page.locator('[data-tool-row] [data-slot="file-diff-panel"]').waitFor()
			// Wait for the highlighted renderer, so the measured box is the one code-file diffs use.
			await page.waitForFunction(() => document.querySelector('[data-tool-row] [data-slot="file-diff-panel"] .shiki, [data-tool-row] [data-slot="file-diff-panel"] [style*="color"]'))
			return page.evaluate(() => Array.from(document.querySelectorAll('[data-tool-row] :is(pre.max-h-20, [data-slot="file-diff-panel"])'), el => ({ slot: el.dataset.slot || 'output', height: el.getBoundingClientRect().height, scrolls: el.scrollHeight > el.clientHeight, native: el.dataset.slot ? 192 : 80, cap: Math.min(el.dataset.slot ? 576 : 240, innerHeight * 0.7) })))
		}
		report.details = await details()
		check(report.details.length === 2, `Opened long output and diff must render one box each: ${JSON.stringify(report.details)}`)
		for (const box of report.details) check(Math.abs(box.height - box.cap) < 1 && box.scrolls, `Long ${box.slot} must fill its tripled cap and still scroll: ${JSON.stringify(box)}`)
		report.checks.push('opened native terminal output and highlighted diff use three times their height caps, then scroll')
		report.detailsScreenshot = await shot('integration-tool-details')
		await route('/settings?tab=plugins&plugin=hermes-wide-previews%3Asettings')
		const tallerSwitch = page.getByRole('switch', { name: 'Taller output and diff boxes', exact: true })
		await tallerSwitch.waitFor()
		check(await tallerSwitch.getAttribute('aria-checked') === 'true', 'Taller boxes must be on by default')
		await tallerSwitch.click()
		report.nativeDetails = await details()
		for (const box of report.nativeDetails) check(Math.abs(box.height - box.native) < 1, `Switching off must restore the native ${box.slot} height: ${JSON.stringify(box)}`)
		await route('/settings?tab=plugins&plugin=hermes-wide-previews%3Asettings')
		await tallerSwitch.click()
		check(await tallerSwitch.getAttribute('aria-checked') === 'true', 'Taller boxes must switch back on')
		report.checks.push('one native switch restores and reapplies both output and diff heights without reloading')

		await route('/ui-tweaks-example-tools')
		await page.getByText('Invented history for testing only.', { exact: false }).waitFor()

		await expanded(statusToggle(), false)
		await page.locator('.coding-status-bar').waitFor({ state: 'attached' })
		check(await page.locator('.coding-status-bar').isVisible() === false, 'Folded native drawer must hide the branch row')
		await statusToggle().click()
		await expanded(statusToggle(), true)
		await page.locator('.coding-status-bar').waitFor({ state: 'visible' })
		check((await page.locator('.coding-status-bar').innerText()).includes('ui-tweaks-test'), 'Grip must reopen the real test branch')
		await page.reload()
		await ready()
		await route('/ui-tweaks-example-tools')
		await expanded(statusToggle(), true)
		await route('/ui-tweaks-example-preview')
		await expanded(statusToggle(), false)
		await route('/ui-tweaks-example-tools')
		await expanded(statusToggle(), true)
		report.checks.push('native branch drawer starts folded, reopens with its grip, and preserves per-session manual opens across reload/navigation')

		await route('/ui-tweaks-example-preview')
		await page.locator('iframe[src*="/assets/webapp-preview.html"]').waitFor({ state: 'attached' })
		await expanded(statusToggle(), false)
		await setQueue(1)
		await expanded(statusToggle(), true)
		await expanded(queueToggle(), true)
		await page.getByText('Invented queued prompt 1 — renderer test only', { exact: false }).waitFor()
		await expanded(queuedTextToggle(), true)
		await queueToggle().click()
		await statusToggle().click()
		await expanded(statusToggle(), false)
		await setQueue(2)
		await expanded(statusToggle(), true)
		await expanded(queueToggle(), true)
		await page.getByText('Invented queued prompt 2 — renderer test only', { exact: false }).waitFor()
		check(await page.evaluate(key => (JSON.parse(localStorage.getItem(key) || '[]')).every(scope => JSON.parse(scope)[3] !== 'ui-tweaks-example-preview'), opensKey), 'Automatic queue reveals must not create a saved manual-open choice')
		await setQueue(0)
		await expanded(statusToggle(), false)
		report.checks.push('adding seeded queue entries reveals the native drawer/list, another addition reopens them, and emptying refolds without creating manual-open preferences')

		await setQueue(0, 1)
		await queueToggle().waitFor({ state: 'attached' })
		// Give the plugin a few frames to decide; it reads the stored queue and never opens the list to look.
		await page.waitForTimeout(500)
		await expanded(statusToggle(), false)
		check(await queueToggle().getAttribute('aria-expanded') === 'false', 'A background-process notice alone must leave the queue list closed')
		await setQueue(0, 2)
		await page.waitForTimeout(500)
		await expanded(statusToggle(), false)
		check(await queueToggle().getAttribute('aria-expanded') === 'false', 'Another notice must leave the queue list closed')
		await setQueue(1, 2)
		await expanded(statusToggle(), true)
		await expanded(queueToggle(), true)
		await page.getByText('Invented notice 2 — renderer test only', { exact: false }).waitFor()
		await setQueue(0, 2)
		await expanded(statusToggle(), false)
		await setQueue(0)
		report.checks.push('seeded background-process notices alone keep the drawer and list folded; a prompt joining them reveals both, and its removal refolds')

		await route('/settings?tab=plugins&plugin=hermes-wide-previews%3Asettings')
		const expandSwitch = page.getByRole('switch', { name: 'Expand trees by default', exact: true })
		const foldSwitch = page.getByRole('switch', { name: 'Fold file diffs by default', exact: true })
		const statusSwitch = page.getByRole('switch', { name: 'Status stack: fold by default', exact: true })
		const queueSwitch = page.getByRole('switch', { name: 'Queued prompts: expand list by default', exact: true })
		const queuedTextSwitch = page.getByRole('switch', { name: 'Queued prompts: expand long text by default', exact: true })
		const historySwitch = page.getByRole('switch', { name: 'Long messages: taller edit box', exact: true })
		await expandSwitch.waitFor()
		for (const title of ['Conversation', 'Tool calls', 'Composer']) await page.getByRole('heading', { name: title, exact: true }).waitFor()
		const headings = page.locator('section[aria-label] h3')
		check(JSON.stringify(await headings.allTextContents()) === JSON.stringify(['Conversation', 'Tool calls', 'Composer']), 'Settings groups must run top-down: Conversation, Tool calls, Composer')
		// Desktop's SectionHeading look: its shell icon (Tabler in classic, a pixel icon in the redesign), muted, 16px, before the title.
		const headingIcons = await headings.evaluateAll(headings => headings.map(h => { const svg = h.querySelector(':scope > svg'); return svg && { cls: svg.getAttribute('class'), w: svg.getBoundingClientRect().width } }))
		check(headingIcons.every(icon => icon && icon.w === 16 && icon.cls.includes('text-muted-foreground')), `Settings headings must lead with a 16px muted icon: ${JSON.stringify(headingIcons)}`)
		report.headingIcons = headingIcons.map(icon => icon.cls.split(' ').find(c => /^(tabler-icon-|pixel-icon)/.test(c)) || icon.cls)
		const timestampRow = page.getByText('Timestamps: share existing lines', { exact: true }).locator('xpath=ancestor::div[contains(@class, "@container")][1]')
		check(await timestampRow.getByText('Always on', { exact: true }).count() === 1, 'Timestamp placement must be visible as an always-on feature')
		check(await timestampRow.locator('button, input, [role="switch"]').count() === 0, 'The always-on feature must not have a toggle, including a disabled one')
		report.checks.push('categorized settings and a native always-on row without a switch')
		const timestamps = page.locator('[data-hermes-timestamps-status]')
		await page.waitForFunction(() => document.querySelector('[data-hermes-timestamps-status]')?.dataset.hermesTimestampsStatus !== 'checking')
		check(await timestamps.getAttribute('data-hermes-timestamps-status') === 'on' && await page.getByRole('button', { name: /Copy command|Prompt the agent/ }).count() === 0, 'The seed enables display.timestamps, so the status row must read on without actions')
		report.checks.push('the timestamps status row reads the profile’s display.timestamps through the gateway')
		const layout = page.getByRole('group', { name: 'Tool call layout' })
		const radios = layout.getByRole('radio')
		const options = await radios.evaluateAll(inputs => inputs.map(input => [input.value, !!input.closest('label').querySelector('svg')?.getBoundingClientRect().width]))
		check(JSON.stringify(options) === JSON.stringify([['ledger', true], ['tree', true], ['off', false]]), 'Ledger first, with custom icons on Ledger and Tree only')
		const choose = name => layout.getByRole('radio', { name, exact: true }).check()
		const selected = name => layout.getByRole('radio', { name, exact: true }).isChecked()
		const treeStyled = () => page.evaluate(() => Boolean(document.querySelector('style[data-hermes-tree-toggle]')?.textContent))
		check(await selected('Tree') && await treeStyled(), 'Restore the saved tree layout')
		await choose('Off')
		await timestamps.waitFor({ state: 'detached' })
		check(await selected('Off') && !await treeStyled() && !await expandSwitch.count() && await foldSwitch.isEnabled(), 'Off must restore native rows and keep diff folding available')
		await choose('Ledger')
		const tracks = page.locator('[data-hermes-empty-switch]')
		const size = node => [node.offsetWidth, node.offsetHeight].join('x')
		const dimensions = await tallerSwitch.evaluate(size)
		check(await tracks.count() === 2 && await tracks.first().evaluate(size) === dimensions && await tracks.last().evaluate(size) === dimensions, 'Both unavailable controls must keep the native switch footprint')
		check(!await foldSwitch.count() && await tallerSwitch.isEnabled(), 'Ledger has no diff switch but keeps the shared height switch')
		await choose('Tree')
		check(await treeStyled(), 'Tree must reapply live')
		report.checks.push('native layout control restores original rows and tree styling live')
		check(await expandSwitch.getAttribute('aria-checked') === 'true', 'Native settings must show expand enabled')
		await expandSwitch.click()
		check(await expandSwitch.getAttribute('aria-checked') === 'false', 'Native switch must turn off')
		check(await foldSwitch.getAttribute('aria-checked') === 'true', 'Independent fold switch must stay on')
		check(await statusSwitch.getAttribute('aria-checked') === 'true', 'Status-stack default must start enabled')
		await statusSwitch.click()
		check(await statusSwitch.getAttribute('aria-checked') === 'false', 'Status-stack switch must turn off independently')
		for (const control of [queueSwitch, queuedTextSwitch, historySwitch]) check(await control.getAttribute('aria-checked') === 'true', 'Each prompt setting must start enabled independently')
		await queuedTextSwitch.click()
		await historySwitch.click()
		check(await queueSwitch.getAttribute('aria-checked') === 'true', 'Disabling text defaults must not disable queue expansion')
		await page.reload()
		await ready()
		await route('/settings?tab=plugins&plugin=hermes-wide-previews%3Asettings')
		await expandSwitch.waitFor()
		check(await expandSwitch.getAttribute('aria-checked') === 'false', 'Native SDK storage must persist the switch')
		check(await statusSwitch.getAttribute('aria-checked') === 'false', 'Native SDK storage must persist the status-stack switch')
		for (const control of [queuedTextSwitch, historySwitch]) check(await control.getAttribute('aria-checked') === 'false', 'Text switches must persist independently')
		await route('/ui-tweaks-example-long-prompts')
		await editBoxTall(false)
		await route('/ui-tweaks-example-preview')
		await page.locator('iframe[src*="/assets/webapp-preview.html"]').waitFor({ state: 'attached' })
		await setQueue(1)
		await expanded(statusToggle(), true)
		await expanded(queueToggle(), true)
		await expanded(queuedTextToggle(), false)
		// Desktop can keep the chat mounted across Settings. Start the next check with a closed list in either case.
		await queueToggle().click()
		await expanded(queueToggle(), false)
		report.checks.push('queue list expands with status folding disabled while long queued text stays collapsed and the prompt edit box keeps its native cap')
		await route('/settings?tab=plugins&plugin=hermes-wide-previews%3Asettings')
		await queueSwitch.waitFor()
		await queueSwitch.click()
		await queuedTextSwitch.click()
		await historySwitch.click()
		await route('/ui-tweaks-example-preview')
		await page.locator('iframe[src*="/assets/webapp-preview.html"]').waitFor({ state: 'attached' })
		await expanded(queueToggle(), false)
		await queueToggle().click()
		await expanded(queuedTextToggle(), true)
		await setQueue(0)
		await expanded(statusToggle(), true)
		await route('/ui-tweaks-example-long-prompts')
		await editBoxTall(true)
		report.checks.push('long queued text does not open its closed list; the sent prompt stays folded and its edit box opens taller')
		await route('/settings?tab=plugins&plugin=hermes-wide-previews%3Asettings')
		await queueSwitch.waitFor()
		await queueSwitch.click()
		report.settingsScreenshot = await shot('integration-settings')
		report.checks.push('real SDK settings render, independent switch updates and reload persistence')

		await route('/ui-tweaks-example-preview')
		const frame = page.locator('iframe[src*="/assets/webapp-preview.html"]')
		await frame.waitFor()
		await frame.scrollIntoViewIfNeeded()
		// The real Webapp's served bridge contains a second, sandboxed document frame.
		const documentFrame = page.frameLocator('iframe[src*="/assets/webapp-preview.html"]').frameLocator('iframe')
		const button = documentFrame.getByRole('button', { name: 'Clicks: 0', exact: true })
		await button.click()
		const widths = () => frame.evaluate(el => {
			const message = el.closest('[data-slot="aui_assistant-message-content"]')
			const css = getComputedStyle(message)
			return { frame: el.getBoundingClientRect().width, available: message.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) }
		})
		report.preview = await widths()
		check(Math.abs(report.preview.frame - report.preview.available) < 1, `Preview must fill its real content box: ${JSON.stringify(report.preview)}`)
		for (const width of [800, 1600]) {
			await page.setViewportSize({ width, height: 900 })
			await page.waitForFunction(() => {
				const el = document.querySelector('iframe[src*="/assets/webapp-preview.html"]')
				if (!el) return false
				const message = el.closest('[data-slot="aui_assistant-message-content"]')
				const css = getComputedStyle(message)
				return Math.abs(el.getBoundingClientRect().width - (message.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight))) < 1
			})
			check(await documentFrame.getByRole('button', { name: 'Clicks: 1', exact: true }).count() === 1, 'Resizing must retain preview state')
		}
		report.checks.push('native preview fills its message at wide/narrow sizes without losing interaction state')
		await page.setViewportSize({ width: 1440, height: 900 })
		report.previewScreenshot = await shot('integration-preview')
		const cards = async () => {
			await route('/ui-tweaks-example-wide-cards')
			await page.getByText('Invented history for the card width check', { exact: false }).waitFor()
			await page.locator('[data-slot="aui_artifact-card"]').waitFor()
			await page.locator('.aui-md span:has(> audio)').waitFor()
			// A lone delegation now belongs to the summary. Open the list by default, not its individual tasks.
			await expanded(workToggle(), true)
			await expanded(page.locator('[data-slot="aui_work-task"] button[aria-expanded]').first(), false)
			const sizes = await page.evaluate(() => {
				const width = selector => document.querySelector(selector).getBoundingClientRect().width
				return { available: width('[data-slot="aui_assistant-message-content"] .aui-md'), audio: width('.aui-md span:has(> audio)'), artifact: width('[data-slot="aui_artifact-card"]') }
			})
			await route('/ui-tweaks-example-card-outcomes')
			await page.locator('[data-delegate-card]').waitFor()
			return { ...sizes, delegate: (await page.locator('[data-delegate-card]').boundingBox()).width }
		}
		report.cards = await cards()
		for (const name of ['audio', 'artifact', 'delegate']) check(Math.abs(report.cards[name] - report.cards.available) < 1, `The ${name} card must fill the message width: ${JSON.stringify(report.cards)}`)
		report.checks.push('audio player, artifact card and subagent card fill the message width')
		report.cardsScreenshot = await shot('integration-wide-cards')
		await route('/settings?tab=plugins&plugin=hermes-wide-previews%3Asettings')
		const widthSwitch = page.getByRole('switch', { name: 'Previews and cards: full width', exact: true })
		await widthSwitch.waitFor()
		check(await widthSwitch.getAttribute('aria-checked') === 'true', 'Full width must be on by default')
		await widthSwitch.click()
		report.nativeCards = await cards()
		for (const name of ['audio', 'artifact', 'delegate']) check(report.nativeCards[name] < report.nativeCards.available - 1, `Switching off must restore the native ${name} cap: ${JSON.stringify(report.nativeCards)}`)
		report.checks.push('the full-width switch restores native card widths live')
		await route('/settings?tab=plugins&plugin=hermes-wide-previews%3Asettings')
		await choose('Ledger')
		await page.reload()
		await ready()
		await layout.getByRole('radio', { name: 'Ledger', checked: true }).waitFor()
		check(await selected('Ledger') && !await expandSwitch.count() && !await timestamps.count(), 'Reload must preserve the ledger without tree options')
		await route('/ui-tweaks-example-batches')
		await page.getByText('Invented history for the batch tree check', { exact: false }).waitFor()
		await openWork()
		const ledgers = page.locator('.hl-ledger')
		await ledgers.nth(1).waitFor()
		const counts = await ledgers.evaluateAll(all => all.map(node => Array.from(node.querySelectorAll('[data-hl-tool]'), button => Number(button.textContent)).reduce((a, b) => a + b, 0)))
		check(counts.join() === '5,2', `A thought, not a model-step boundary, must split the ledger: ${counts}`)
		// The redesign keeps this transcript mounted but inert under Settings. No reload or session change should be needed to apply either layout.
		const keptRow = await page.locator('[data-tool-row]').first().elementHandle()
		for (const name of ['Tree', 'Ledger']) {
			await route('/settings?tab=plugins&plugin=hermes-wide-previews%3Asettings')
			await choose(name)
			await route('/ui-tweaks-example-batches')
			if (name === 'Tree') {
				const head = page.locator('[data-hermes-tree-head] button').first()
				await head.click()
				await head.click()
			} else {
				await ledgers.nth(1).waitFor()
				await ledgers.first().locator('[data-hl-tool]').first().click()
				await ledgers.first().locator('.hl-toggle').first().waitFor()
			}
			check(await keptRow.evaluate(row => row.isConnected || document.documentElement.dataset.shell !== 'portal'), 'The original chat must survive the route cover')
		}
		await keptRow.dispose()
		report.checks.push('same-chat Ledger → Tree → Ledger through Settings keeps both layouts interactive')
		await route('/ui-tweaks-example-ledger')
		await page.getByText('Invented ledger data.', { exact: false }).waitFor()
		await openWork()
		const tool = name => page.locator(`[data-hl-tool="${name}"]`)
		const files = page.locator('[data-hl-file]')
		await files.nth(1).waitFor()
		check((await files.allTextContents()).join() === 'source.ts×2+3−3,test/source.ts+1−0,ignored.ts!1', 'A rejected edit names its target without line counts')
		check(await files.evaluateAll(buttons => buttons.every(button => Array.from(button.children).slice(1).every(el => el.getBoundingClientRect().left - el.previousElementSibling.getBoundingClientRect().right === 4))), 'Separate file names, edit counts and line totals by 4 px')
		check(!await tool('patch').count() && await page.locator('[data-hl-tool]').count() === 5, 'File changes must not also appear as a patch counter')
		check(await page.locator('[data-hl-tool]').evaluateAll(buttons => buttons.every(b => b.querySelector('svg path') && /^\d+$/.test(b.textContent) && b.title && b.closest('button').hasAttribute('aria-label'))), 'Every tool keeps an accessible name but displays only a glyph and a number')
		check((await ledgers.boundingBox()).height <= 20, 'The closed ledger should be one compact line')
		const row = page.locator('.hl-toggle').first()
		const strip = page.locator('.hl-strip button')
		const output = page.locator('.hl-output')
		await page.locator('[data-hl-file="ignored.ts"]').click()
		await strip.click()
		check((await output.innerText()).includes('Invented rejected edit'), 'A failed patch stays inspectable under its file')
		await tool('terminal').click()
		await page.locator('.hl-preview[data-overflow]').waitFor()
		check(await page.locator('.hl-line .hl-plus').textContent() === '0' && await page.locator('.hl-line .hl-minus').textContent() === '7', 'Exit codes belong before each command')
		await row.click()
		await page.locator('.hl-preview .aui-shiki span[style]').first().waitFor()
		check((await ledgers.innerText()).split('ledger command').length === 2 && await output.textContent() === 'Invented console output', 'Reflow the command once above its output')
		const mark = page.locator('[data-hl-family=hindsight] .hl-logo')
		check(await mark.evaluate(el => {
			const style = getComputedStyle(el)
			return style.maskImage !== 'none' && style.backgroundColor === style.color && el.clientWidth > el.clientHeight
		}), 'The Hindsight eye must use the row color and keep its wide aspect ratio')
		await mark.click()
		await page.locator('[data-hl-open-family=hindsight]').waitFor()
		check((await page.locator('.hl-operation').allTextContents()).join() === 'Reflect,Reflect', 'The logo opens the whole service with one icon and label per call')
		await row.click()
		await output.locator('strong, [data-streamdown=strong]').waitFor()
		check(await output.locator('strong, [data-streamdown=strong]').textContent() === 'First answer', 'Use native Markdown for Hindsight')
		await page.locator('.hl-toggle').nth(1).click()
		await output.locator('em').waitFor()
		check(await output.locator('em').textContent() === 'Second answer', 'Switch to the other call on the same tool')
		await tool('process_manage').click()
		await page.locator('[data-hl-operation=process_manage] .hl-toggle').click()
		check((await output.innerText()).includes('Invented process output'), 'Process output must be accessible')
		await tool('skill_view').click()
		await strip.click()
		await output.locator('.aui-shiki span[style]').first().waitFor()
		check(await output.locator('strong, [data-streamdown=strong]').textContent() === 'Example only', 'Render skill front matter as YAML and the body as Markdown')
		await tool('execute_code').click()
		await page.locator('[data-hl-tool=execute_code][aria-expanded=true]').waitFor()
		await strip.click()
		check(await output.textContent() === '42', 'Show the code result inline')
		await files.first().click()
		await strip.nth(1).waitFor()
		check((await strip.allTextContents()).join() === '1+2−1,2+1−2', 'Show one horizontal item per edit')
		await strip.first().click()
		await output.locator('.aui-shiki span[style]').first().waitFor()
		await strip.nth(1).click()
		await output.getByText('const sum = 5', { exact: false }).first().waitFor()
		check(!(await output.innerText()).includes('assert(sum'), 'Inspecting one path must not include the other file in its patch')
		await page.getByTitle('Raw input and output', { exact: true }).click()
		check((await page.locator('.hl-body').textContent()).includes('files_modified'), 'Preserve raw tool data')
		await page.getByTitle('Show original Desktop rows', { exact: true }).click()
		await page.locator('[data-tool-row]').first().waitFor()
		await page.getByText('Back to activity ledger', { exact: true }).click()
		await files.first().waitFor()
		report.checks.push('compact ledger, cross-step counts, cumulative multi-file edits, exit codes, inline tool results, native Markdown and Shiki, raw and original views')
		await route('/ui-tweaks-example-requests')
		await page.getByText('Invented requests data.', { exact: false }).waitFor()
		await openWork()
		const requestBody = page.locator('.hl-body')
		const openRequest = async name => {
			await tool(name).click()
			await page.locator(`[data-hl-operation="${name}"] .hl-toggle`).first().click()
			await output.waitFor()
		}
		await openRequest('memory')
		check(await requestBody.locator('.hl-minus').innerText() === '-Display distances in miles.' && await requestBody.locator('.hl-plus').innerText() === '+Display distances in kilometres.', 'Use the full recorded memory change')
		await openRequest('skill_manage')
		check((await requestBody.innerText()).includes('# Formatting\n- Use metric units.'), 'The skill input is literal text')
		await page.locator('[data-hl-file="units.md"]').click()
		await strip.click()
		check(await requestBody.locator('.hl-plus').innerText() === '+kilometres' && await output.innerText() === 'No match in units.md', 'Show a rejected replacement above its error')
		await openRequest('mcp__slack__slack_send_message_draft')
		check((await ledgers.innerText()).includes('C_DEMO') && (await requestBody.innerText()).includes('**Release notes**\nPlease review the new units.'), 'Keep the draft with its destination')
		await openRequest('mcp__elk__get')
		await requestBody.locator('.aui-shiki span[style]').first().waitFor()
		check((await ledgers.innerText()).includes('searchEvents') && (await requestBody.innerText()).includes('"km"') && await output.innerText() === 'Example search result', 'Show the operation, highlighted request body and distinct result')
		await openRequest('terminal')
		const terminalText = await ledgers.innerText()
		check(['Your computer', '/demo', 'proc_example'].every(value => terminalText.includes(value)), 'Show command device, working directory and background handle')
		await openRequest('session_search')
		check((await ledgers.innerText()).includes('demo-session') && (await ledgers.innerText()).includes('83 ±4'), 'Identify a session window without a query')
		report.checks.push('memory, skill, file replacement, Slack, Elastic, terminal and session request details')
		await route('/ui-tweaks-example-output-formats')
		await page.getByText('Invented output-formats data.', { exact: false }).waitFor()
		await openWork()
		// A plain fallback also gets a code card. Require distinct token colors in the payload, not the command above it.
		async function colored(scope, phrase) {
			const line = scope.locator('.aui-shiki .line').filter({ hasText: phrase }).first()
			await line.locator('span[style]').first().waitFor({ timeout: 5000 })
			check(await line.evaluate(el => new Set([...el.children].map(node => getComputedStyle(node).color)).size > 1), `No syntax colors for ${phrase}`)
		}
		await openRequest('web_extract')
		const wrapped = '<untrusted_tool_result source="web_extract">\nExternal data only.\n\n{"results": [{"content": "**Literal** <analysis>example</analysis> ```", "index": 42}]}\n</untrusted_tool_result>'
		check(await output.textContent() === wrapped, 'Preserve the entire wrapped payload including tag-like text and backticks')
		const ink = node => getComputedStyle(node).color
		check(await output.locator('.hl-value').evaluate(ink) !== await output.locator('.hl-patch-header').first().evaluate(ink), 'Color JSON values and keys separately')
		await openRequest('search_files')
		await colored(output, 'def items')
		await colored(output, 'const items')
		check((await output.locator('.hl-lines').allTextContents()).join() === '4\n28,12' && await output.locator('.hl-lines').evaluateAll(nodes => nodes.every(node => node.offsetWidth < node.parentElement.clientWidth / 2)), 'Keep code beside compact original line numbers')
		const literalList = '- **First**\n- Second'
		await page.locator('.hl-toggle').last().click()
		check(await output.locator('.hl-literal').textContent() === literalList, 'Markdown matches keep their source punctuation')
		await openRequest('read_file')
		check(await output.locator('strong, [data-streamdown=strong]').innerText() === 'strong' && await output.locator('li').count() === 2, 'Read Markdown as a single document')
		await output.locator('summary').click()
		check((await output.innerText()).includes('44|A **strong** suggestion.'), 'The exact numbered Markdown remains available')
		await page.locator('.hl-toggle').nth(1).click()
		await colored(output, '"First"')
		await colored(output, '"Next"')
		await page.locator('.hl-toggle').last().click()
		const expression = output.locator('.hl-expression')
		check(await expression.innerText() === '{{ name | upper }}' && await expression.evaluate(el => getComputedStyle(el).color !== getComputedStyle(el.closest('pre').querySelector('.hl-patch-header')).color), 'Distinguish template values from control blocks')
		await tool('skill_view').click()
		await strip.first().click()
		check(await output.locator('strong, [data-streamdown=strong]').innerText() === 'Archived instructions' && (await output.innerText()).includes('Archived'), 'Archive previews render as Markdown and disclose that they are incomplete')
		await strip.last().click()
		await colored(output, 'const items')
		check((await output.innerText()).includes('**literal**'), 'Do not interpret script comments as Markdown')
		for (const name of ['terminal', 'execute_code']) {
			await tool(name).click()
			await (name === 'terminal' ? row : strip).click()
			const removed = output.locator('.hl-minus').filter({ hasText: /-    x = 1/ })
			const added = output.locator('.hl-plus').filter({ hasText: /\+    x = 2/ })
			check(await removed.evaluate(ink) !== await added.evaluate(ink), `Color ${name} removals and additions differently`)
		}
		await openRequest('process_manage')
		await colored(output, '"items"')
		await route('/ui-tweaks-example-markdown-source')
		await page.getByText('Invented markdown-source data.', { exact: false }).waitFor()
		await openWork()
		await page.locator('[data-hl-file="notes.md"]').click()
		await strip.first().click()
		check(await requestBody.locator('.hl-literal').textContent() === literalList, 'Do not interpret submitted bullets or emphasis as prose')
		check(await requestBody.locator('.hl-literal span').first().evaluate(ink) !== await requestBody.locator('.hl-literal').evaluate(ink), 'Color source markers')
		check((await output.innerText()).includes('Example write rejected'), 'Keep the error below rejected Markdown source')
		await strip.nth(1).click()
		await output.getByText('First', { exact: false }).first().waitFor({ timeout: 5000 })
		await requestBody.locator('summary').click()
		check(await requestBody.locator('details .hl-literal').textContent() === literalList, 'Preserve Markdown source alongside the confirmed diff')
		report.checks.push('wrapped JSON, search paths and lines, Markdown reads and writes, JSON Lines, Jinja, archived skills, supporting scripts, terminal and execution diffs, process JSON')
		await route('/ui-tweaks-example-failures')
		await page.getByText('Invented failures data.', { exact: false }).waitFor()
		await openWork()
		await tool('hindsight_recall').waitFor()
		check(!await page.locator('.hl-panel').count() && (await ledgers.boundingBox()).height <= 20, 'Failures must fit on the collapsed Ledger line')
		check((await ledgers.locator('[data-hl-tool]').allTextContents()).join() === '3!1,2!1,1', 'Show failed attempts on the right actions, not nonzero exits or successful retries')
		await tool('hindsight_recall').locator('.hl-failed').click()
		await page.locator('.hl-ordinal').nth(2).waitFor()
		check((await page.locator('.hl-ordinal').allTextContents()).join() === '#4,#5,#6', 'The failure label still opens every action in the service')
		const failedRows = page.locator('.hl-line:has(.hl-failed) .hl-ordinal')
		check((await failedRows.allTextContents()).join() === '#4' && !await output.count(), 'Only the failed service action is marked before opening any output')
		await tool('terminal').click()
		await page.locator('[data-hl-operation=terminal]').last().waitFor()
		check((await failedRows.allTextContents()).join() === '#2', 'Mark the timed-out command, not the nonzero exit or successful retry')
		report.checks.push('collapsed failure counts and markers on individual calls in unfiltered groups')
		await route('/ui-tweaks-example-card-outcomes')
		await tool('cronjob_manage').waitFor()
		check(await tool('cronjob_manage').textContent() === '1', 'A schedule left out by the user is not a failed save')
		const app = tool('connectors__notion__UPDATE_PAGE')
		check((await app.innerText()).includes('Outcome unknown') && !await app.locator('.hl-failed').count(), 'Keep the app warning visible without claiming failure')
		await app.click()
		await page.locator('.hl-line').filter({ hasText: 'Outcome unknown' }).locator('.hl-toggle').click()
		await page.locator('.hl-details').getByText(/Check before trying again/).waitFor()
		report.checks.push('Ledger distinguishes an unanswered app action from failure and a declined schedule')
		let reads = 0
		const countRead = request => { if (/\/ui-tweaks-example-full-output\/messages\/\d+$/.test(new URL(request.url()).pathname)) reads++ }
		page.on('request', countRead)
		await route('/ui-tweaks-example-full-output')
		await page.getByText('Invented skill history.', { exact: false }).waitFor()
		await openWork()
		await tool('skill_view').click()
		await strip.waitFor()
		check(reads === 0, 'Selecting a tool must not download its results')
		await strip.click()
		const end = output.getByText('End of invented skill.', { exact: true })
		await end.waitFor({ timeout: 10000 })
		check(await page.locator('.hl-body').evaluate(el => el.scrollHeight > el.clientHeight), 'Full skill must scroll within the Ledger')
		await page.getByTitle('Raw input and output').click()
		check(JSON.parse(await page.locator('.hl-body').textContent()).result.content.endsWith('End of invented skill.'), 'Raw must contain the same complete skill')
		await strip.click()
		await page.locator('.hl-body').waitFor({ state: 'detached' })
		await strip.click()
		await end.waitFor()
		page.off('request', countRead)
		check(reads === 1 && !await page.locator('[data-tool-row][data-tool-open]').count(), `Expected one native read and no native disclosure, got ${reads} reads`)
		report.checks.push('a saved skill loads in full on first expansion only, scrolls and retains its full raw data')
		await route('/ui-tweaks-example-patch-retry')
		await page.getByText('Invented patch retry.', { exact: false }).waitFor()
		await openWork()
		const lock = page.locator('[data-hl-file$="/package-lock.json"]')
		await lock.waitFor()
		check((await files.allTextContents()).sort().join() === 'package-lock.json!1+2−2,package.json+1−1,plugin.js+1−1' && !await page.locator('[data-hl-attempt]').count(), 'Only the failing file should own the rejected batch')
		await lock.click()
		await strip.nth(1).waitFor()
		check((await strip.allTextContents()).join() === '1!,2+2−2', 'Keep the failure before the successful retry')
		await strip.first().click()
		await output.getByText('Found 2 matches', { exact: false }).waitFor()
		report.patchColors = await page.locator('.hl-body').evaluate(body => {
			const color = selector => getComputedStyle(document.querySelector(selector)).color
			const lines = [...body.querySelectorAll('pre span')]
			const colors = prefix => lines.filter(line => line.textContent.startsWith(prefix)).map(line => getComputedStyle(line).color)
			// Compare rendered channels, not CSS strings: the theme and mixed counters use different color spaces.
			const ctx = document.createElement('canvas').getContext('2d')
			const greenMinusRed = value => {
				ctx.clearRect(0, 0, 1, 1)
				ctx.fillStyle = value
				ctx.fillRect(0, 0, 1, 1)
				const [r, g] = ctx.getImageData(0, 0, 1, 1).data
				return g - r
			}
			const additions = colors('+'), removals = colors('-')
			const plus = greenMinusRed(color('.hl-files .hl-plus')), minus = greenMinusRed(color('.hl-files .hl-minus'))
			const softer = plus > 0 && minus < 0 && additions.every(c => greenMinusRed(c) > plus) && removals.every(c => greenMinusRed(c) < minus)
			return { headers: colors('*** Update File:'), additions, removals, softer, plain: color('.hl-body pre') }
		})
		const { headers, additions, removals, softer, plain } = report.patchColors
		check(additions.length === 4 && removals.length === 4 && softer, 'Green and red line counts should be less saturated than the corresponding patch lines')
		check(headers.length === 3 && headers.every(c => ![...additions, ...removals, plain].includes(c)), 'Patch file headers have a distinct color')
		await strip.nth(1).click()
		await output.locator('.aui-shiki span[style]').first().waitFor()
		check(!(await output.innerText()).includes('plugin.js'), 'The confirmed retry still shows just the selected diff')
		report.checks.push('multi-file validation failure, colored patch input, successful retry')
		await route('/ui-tweaks-example-vision-crop')
		await page.getByText('Invented vision data.', { exact: false }).waitFor()
		await openWork()
		await tool('vision_analyze').click()
		await row.click()
		const image = output.locator('img')
		await image.waitFor({ timeout: 5000 })
		const imageSize = () => image.evaluate(async img => {
			await img.decode()
			const body = img.closest('.hl-body')
			return { width: img.offsetWidth, height: img.offsetHeight, body: body.offsetHeight }
		})
		const first = await imageSize()
		check(first.width === 80 && first.height === 48, 'Show the small gateway image at its natural size')
		await row.click()
		await image.waitFor({ state: 'detached' })
		await row.click()
		const reopened = await imageSize()
		check(first.body === reopened.body && first.width === reopened.width && first.height === reopened.height, `Ledger must fit the image on first open: ${JSON.stringify({ first, reopened })}`)
		check((await output.innerText()).trim() === 'Note: Crop offset (10, 20).', 'Keep the crop note without the placeholder or repeated question')
		// The native download button overlaps the center of this small test image.
		await image.click({ position: { x: 10, y: 15 } })
		await page.getByRole('dialog').locator('img').first().waitFor()
		await page.keyboard.press('Escape')
		await page.getByTitle('Raw input and output', { exact: true }).click()
		check((await page.locator('.hl-body').innerText()).includes('[screenshot]'), 'Keep the original vision receipt in raw mode')
		report.checks.push('Ledger vision preview, native image zoom and raw receipt')
		check(errors.length === 0, `Uncaught renderer errors: ${errors.join('; ')}`)
		report.checks.push('no uncaught renderer errors')
		return report
	} finally {
		await route('/settings?tab=plugins&plugin=hermes-wide-previews%3Asettings')
		await page.getByRole('switch', { name: 'Status stack: fold by default', exact: true }).waitFor()
		await page.evaluate(saved => {
			for (const [key, value] of Object.entries(saved)) {
				if (value === null) localStorage.removeItem(key)
				else localStorage.setItem(key, value)
			}
		}, saved)
		await page.setViewportSize({ width: 1440, height: 900 })
		await page.reload()
	}
}

const script = fileURLToPath(new URL('./webapp.sh', import.meta.url))
try {
	const output = execFileSync('sh', [script, 'drive', `return await (${smoke.toString()})(page, context, shot)`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 150000 })
	process.stdout.write(output)
} catch (error) {
	process.stderr.write(error.stderr?.toString() || error.message)
	process.exitCode = 1
}
