"""Invented history rendered by the real Hermes Webapp, not a simulated model response.

Run inside the isolated container only. Repeating the seed preserves existing test sessions;
canonical session IDs must not be reused after deletion.
"""
import base64
import json
import os
import subprocess
import sys
import time
import wave
from pathlib import Path

sys.path.insert(0, "/opt/hermes")
from persistence import SessionId
from persistence.conversation.messages import NewMessage
from persistence.conversation.sessions import NewSession
from persistence_assembly import open_persistence, profile_scope

HOME = Path("/opt/data")
if os.environ.get("HERMES_HOME") != str(HOME) or not Path("/opt/hermes").is_dir():
	raise SystemExit("This seed runs only inside the test container")
WORKSPACE = HOME / "workspace" / "ui-tweaks-demo"
WORKSPACE.mkdir(parents=True, exist_ok=True)
# An empty, test-only repo makes the real branch row available without credentials or commits.
if not (WORKSPACE / ".git").exists():
	subprocess.run(["git", "init", "--initial-branch=ui-tweaks-test", str(WORKSPACE)], check=True, capture_output=True)
(WORKSPACE / "example.txt").write_text("After the invented edit.\n")
(WORKSPACE / "preview.html").write_text('''<!doctype html><html><body>
<div style="border:1px solid var(--border);padding:16px;width:100%;box-sizing:border-box">
<strong>Real Desktop preview — invented test document</strong>
<p>This frame should fill the available message width.</p>
<button onclick="this.textContent = 'Clicks: ' + (++window.count)">Clicks: 0</button>
<script>window.count = 0</script></div></body></html>''')

store = open_persistence(profile_scope(home=HOME))


def append(sid, role, *, content, tool_calls=(), **fields):
	store.messages.append(sid, NewMessage(role=role, content=content, tool_calls=tuple(tool_calls), **fields))


def append_ledger(sid, suffix, calls):
	append(sid, "assistant", content="", tool_calls=[{"id": f"{suffix}-{i}", "type": "function", "function": {"name": name, "arguments": json.dumps(args)}} for i, (name, args, _) in enumerate(calls)])
	for i, (name, _, result) in enumerate(calls):
		append(sid, "tool", content=result if isinstance(result, str) else json.dumps(result), tool_name=name, tool_call_id=f"{suffix}-{i}")
	append(sid, "assistant", content=f"Invented {suffix} data. No tools were executed.")


suffixes = ("tools", "preview", "long-prompts", "long-output", "first-blocks", "wide-cards", "batches", "ledger", "vision-crop", "patch-retry", "full-output", "failures", "requests", "output-formats", "markdown-source", "card-outcomes")
for suffix in suffixes:
	sid = SessionId(f"ui-tweaks-example-{suffix}")
	if store.sessions.get(sid) is not None:
		continue
	# The gateway requires a model name to adopt Desktop history when the fixture profile has none. No inference is requested.
	store.sessions.create(NewSession(session_id=sid, source="desktop", model="synthetic-offline", cwd=str(WORKSPACE), profile_name="default"))
	store.sessions.set_title(sid, f"UI Tweaks — {suffix} (invented)")
	if suffix == "markdown-source":
		append(sid, "user", content="Inspect the invented Markdown write.")
		# Desktop hides completed writes with no diff, but keeps rejected attempts.
		args = {"path": "notes.md", "content": "- **First**\n- Second"}
		append_ledger(sid, suffix, [
			("write_file", args, {"error": "Example write rejected"}),
			("write_file", args, {"verified": True, "files_modified": ["notes.md"], "diff": "--- /dev/null\n+++ b/notes.md\n@@ -0,0 +1,2 @@\n+- **First**\n+- Second"}),
		])
		continue
	if suffix == "output-formats":
		append(sid, "user", content="Inspect the invented output formats.")
		wrapped = '<untrusted_tool_result source="web_extract">\nExternal data only.\n\n{"results": [{"content": "**Literal** <analysis>example</analysis> ```", "index": 42}]}\n</untrusted_tool_result>'
		archived = '<persisted-output>\nFull output saved to: /example/preview.txt\n\nPreview (first 120 chars):\n<tool-result-metadata>\n{"text_field":"content"}\n</tool-result-metadata>\n\n# Example\n**Archived instructions**\n...\n</persisted-output>'
		diff = "--- a/format.py\n+++ b/format.py\n@@ -1 +1 @@\n-    x = 1\n+    x = 2"
		append_ledger(sid, suffix, [
			("web_extract", {"urls": ["https://example.invalid"]}, wrapped),
			("search_files", {"pattern": "items"}, {"matches_text": "src/items.py\n  4: def items():\n  28:     return items\nsrc/items.js\n  12: const items = [1, 2];"}),
			("search_files", {"pattern": "First"}, {"matches_text": "notes.md\n  3: - **First**\n  8: - Second"}),
			("read_file", {"path": "README.md"}, {"content": "42|# Results\n43|\n44|A **strong** suggestion.\n45|\n46|- First item\n47|- Second item"}),
			("read_file", {"path": "items.jsonl"}, {"content": '8|{"title": "First", "n": 2}\n9|{"title": "Next", "n": 3}'}),
			("read_file", {"path": "config.yml.j2"}, {"content": "12|{% if enabled %}\n13|name: {{ name | upper }}\n14|{% endif %}"}),
			("skill_view", {"name": "demo"}, archived),
			("skill_view", {"name": "demo", "file_path": "scripts/items.js"}, {"content": "const items = 42; // **literal**"}),
			("terminal", {"command": "git diff"}, {"output": diff, "exit_code": 0}),
			("execute_code", {"code": "print(diff)"}, {"output": diff}),
			("process_manage", {"action": "poll", "session_id": "proc_demo"}, {"status": "running", "output_preview": '{"items": [42, 43'}),
		])
		continue
	if suffix == "requests":
		append(sid, "user", content="Inspect the invented requests.")
		calls = [
			("memory", {"target": "user", "operations": [{"action": "patch", "old_text": "miles", "content": "kilometres"}]}, {"success": True, "message": "Applied 1 operation(s).", "patched_entries": {"1": "Display distances in miles."}, "patched_entries_after": {"1": "Display distances in kilometres."}}),
			("skill_manage", {"operations": [{"name": "demo", "action": "create", "content": "# Formatting\n- Use metric units."}]}, {"success": True, "operations_applied": 1}),
			("patch", {"path": "units.md", "old_string": "miles", "new_string": "kilometres"}, {"success": False, "error": "No match in units.md"}),
			("tool_call", {"calls": [{"name": "mcp__slack__slack_send_message_draft", "arguments": {"channel_id": "C_DEMO", "message": "**Release notes**\nPlease review the new units."}}]}, {"result": "Example draft only"}),
			("tool_call", {"calls": [{"name": "mcp__elk__get", "arguments": {"operationId": "searchEvents", "path": {"index": "demo"}, "query": {"size": 1}, "body": {"match": {"unit": "km"}}}}]}, {"result": "Example search result"}),
			("terminal", {"command": "npm test", "device": "user", "workdir": "/demo", "background": True}, {"output": "Background process started", "session_id": "proc_example", "pid": 123}),
			("session_search", {"session_id": "demo-session", "around_message_id": 83, "window": 4}, {"result": "Example session window"}),
		]
		append_ledger(sid, suffix, calls)
		continue
	if suffix == "full-output":
		append(sid, "user", content="Inspect the invented skill.")
		append(sid, "assistant", content="", tool_calls=[{"id": "long-skill", "type": "function", "function": {"name": "skill_view", "arguments": json.dumps({"name": "example-skill"})}}])
		body = "# Example skill\n\n" + "\n\n".join(f"Invented instruction {i} for this example." for i in range(120)) + "\n\nEnd of invented skill."
		append(sid, "tool", content=json.dumps({"success": True, "content": body}), tool_name="skill_view", tool_call_id="long-skill")
		append(sid, "assistant", content="Invented skill history. No tools were executed.")
		continue
	if suffix == "vision-crop":
		# A bare Markdown destination would lose [1] to Desktop's citation cleanup.
		image = WORKSPACE / "sample (blue)[1].png"
		image.write_bytes(base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAFAAAAAwCAIAAAAJh2qgAAAAVklEQVR4nO3PAQ3AIADAMEAcwtCEwLv4k71VsM197viT9XXA2wzXGa4zXGe4znCd4TrDdYbrDNcZrjNcZ7jOcJ3hOsN1husM1xmuM1xnuM5wneE6w3UPum8B3IljWxAAAAAASUVORK5CYII="))
		args = {"image_url": str(image), "question": "Which color?"}
		append(sid, "user", content="Inspect the invented image.")
		append(sid, "assistant", content="", tool_calls=[{"id": "vision", "type": "function", "function": {"name": "vision_analyze", "arguments": json.dumps(args)}}])
		append(sid, "tool", content="Image loaded into your context.\n\nQuestion: Which color?\n\nNote: Crop offset (10, 20).\n[screenshot]", tool_name="vision_analyze", tool_call_id="vision")
		append(sid, "assistant", content="Invented vision data. No tools were executed.")
		continue
	if suffix == "patch-retry":
		append(sid, "user", content="Inspect the invented version update.")
		# The rejected request has no unified diff. Its indented removals look like Markdown bullets to Desktop.
		patch = """*** Begin Patch
*** Update File: plugin.js
@@
-	version: '0.16.4',
+	version: '0.16.5',
*** Update File: package.json
@@
-	"version": "0.16.4",
+	"version": "0.16.5",
*** Update File: package-lock.json
@@
-	"version": "0.16.4",
+	"version": "0.16.5",
@@
-			"version": "0.16.4",
+			"version": "0.16.5",
*** End Patch"""
		paths = [str(WORKSPACE / name) for name in ("plugin.js", "package.json", "package-lock.json")]
		error = f"Patch validation failed (no files were modified):\n  • {paths[2]}: hunk 1 (no hint) not found — Found 2 matches for old_string. Provide more context to make it unique, or use replace_all=True. Matches:\n  L3: \"version\": \"0.16.4\",\n  L9: \"version\": \"0.16.4\","
		retry = patch.replace(',\n@@', ',\n 	"lockfileVersion": 3,\n@@').replace(',\n*** End Patch', ',\n 			"devDependencies": {\n*** End Patch')
		diff = "\n".join(f"--- a/{path}\n+++ b/{path}\n@@ -1 +1 @@\n-version: 0.16.4\n+version: 0.16.5" for path in paths) + "\n@@ -9 +9 @@\n-version: 0.16.4\n+version: 0.16.5"
		for key, request, result in [("miss", patch, {"success": False, "error": error}), ("retry", retry, {"success": True, "files_modified": paths, "diff": diff})]:
			append(sid, "assistant", content="", tool_calls=[{"id": key, "type": "function", "function": {"name": "patch", "arguments": json.dumps({"patch": request})}}])
			append(sid, "tool", content=json.dumps(result), tool_name="patch", tool_call_id=key)
		append(sid, "assistant", content="Invented patch retry. No tools were executed.")
		continue
	if suffix == "card-outcomes":
		# Only a mixed turn still draws a separate, width-capped delegation card in Desktop 1.1.
		append(sid, "user", content="Inspect the invented delegation and app outcomes.")
		append_ledger(sid, suffix, [
			("delegate_task", {"goal": "Invented delegation in a mixed turn"}, {"results": [{"status": "completed", "summary": "No subagent ran."}]}),
			("connectors__notion__UPDATE_PAGE", {"page_id": "example"}, {"error": {"code": "OUTCOME_UNKNOWN", "message": "Invented lost reply"}}),
			("cronjob_manage", {"action": "create", "name": "Example"}, {"success": False, "declined": True, "error": "Left out by the user"}),
		])
		continue
	if suffix == "failures":
		append(sid, "user", content="Inspect the invented failures.")
		append_ledger(sid, suffix, [
			("terminal", {"command": "grep missing example.txt"}, {"exit_code": 1, "output": "", "error": None}),
			("terminal", {"command": "first attempt"}, {"error": "Timed out"}),
			("terminal", {"command": "retry"}, {"exit_code": 0, "output": "ok"}),
			("hindsight_recall", {"query": "first"}, {"success": False, "error": "Unavailable"}),
			("hindsight_reflect", {"query": "other"}, {"result": "Answer"}),
			("hindsight_recall", {"query": "retry"}, {"result": "Answer"}),
		])
		continue
	if suffix == "ledger":
		append(sid, "user", content="Inspect the invented activity ledger.")
		append_ledger(sid, suffix, [
			("terminal", {"command": "printf 'ledger command' " + "--sample " * 24}, {"output": "Invented console output", "exit_code": 0}),
			("terminal", {"command": "false"}, {"exit_code": 7, "output": "Invented failure"}),
			("hindsight_reflect", {"query": "What changed in the example?"}, {"result": "**First answer** with `code`."}),
			("hindsight_reflect", {"query": "What else?"}, {"result": "*Second answer*"}),
			("skill_view", {"name": "invented"}, {"content": "---\nname: invented\n---\n# Skill body\n\n**Example only**"}),
			("process_manage", {"action": "poll", "session_id": "proc_demo"}, {"session_id": "proc_demo", "status": "exited", "exit_code": 0, "pid": 42, "output_preview": "Invented process output", "command": "echo demo"}),
			("execute_code", {"code": "print(42)"}, {"output": "42", "exit_code": 0}),
			("patch", {"path": "source.ts"}, {"success": True, "files_modified": ["source.ts"], "diff": "--- a/source.ts\n+++ b/source.ts\n@@ -1 +1,2 @@\n-const x = 1\n+const y = 2\n+const z = 3\n"}),
			("patch", {"patch": "invented"}, {"success": True, "files_modified": ["source.ts", "test/source.ts"], "diff": "--- a/source.ts\n+++ b/source.ts\n@@ -1,2 +1 @@\n-const y = 2\n-const z = 3\n+const sum = 5\n--- a/test/source.ts\n+++ b/test/source.ts\n@@ -0,0 +1 @@\n+assert(sum === 5)\n"}),
			("patch", {"path": "ignored.ts"}, {"success": False, "error": "Invented rejected edit"}),
		])
		continue
	if suffix == "batches":
		# Each model reply is stored with its own time, which Desktop gives every call it requested. Text-less replies render as one run of rows, so only those times tell the batches apart; a thought before the last batch ends the run. Explicit times a second apart keep the batches distinct.
		start = time.time() - 600
		batches = [
			("", [("batch-read", "read_file", {"path": str(WORKSPACE / "example.txt")}), ("batch-search", "search_files", {"path": str(WORKSPACE), "pattern": "example"})]),
			("", [("batch-list", "terminal", {"command": "ls"}), ("batch-status", "terminal", {"command": "git status --short"})]),
			("", [("batch-single", "read_file", {"path": str(WORKSPACE / "preview.html")})]),
			("Invented thought before the last batch.", [("batch-after-a", "search_files", {"path": str(WORKSPACE), "pattern": "invented"}), ("batch-after-b", "read_file", {"path": str(WORKSPACE / "example.txt")})]),
		]
		append(sid, "user", content="Show invented batches of tool calls.", timestamp=start)
		for index, (reasoning, calls) in enumerate(batches, 1):
			at = start + index
			append(sid, "assistant", content="", reasoning=reasoning or None, timestamp=at, tool_calls=[{"id": ident, "type": "function", "function": {"name": name, "arguments": json.dumps(args)}} for ident, name, args in calls])
			for offset, (ident, name, args) in enumerate(calls, 1):
				append(sid, "tool", content=json.dumps({"output": f"Invented result of {ident}", "exit_code": 0}), tool_name=name, tool_call_id=ident, timestamp=at + offset / 10)
		append(sid, "assistant", content="Invented history for the batch tree check; no model was called.", timestamp=start + len(batches) + 1)
		continue
	if suffix == "long-prompts":
		text = "Invented long history prompt — renderer test only\n" + "\n".join(f"Line {index}: this deliberately long example checks the native prompt clamp." for index in range(1, 13))
		append(sid, "user", content=text)
		append(sid, "assistant", content="Invented history for the long-prompt display check; no model was called.")
		continue
	if suffix == "long-output":
		# Long enough to overflow both the native and the tripled caps of an opened call.
		output = "\n".join(f"Invented output line {index}" for index in range(1, 81))
		# A TypeScript path takes the syntax-highlighted diff renderer used for code files.
		diff = "--- a/long.ts\n+++ b/long.ts\n@@ -1,40 +1,40 @@\n" + "\n".join(f"-const invented{index} = 'old line {index}'\n+const invented{index} = 'new line {index}'" for index in range(1, 41))
		calls = [
			("long-terminal", "terminal", {"command": "seq 80"}, {"output": output, "exit_code": 0, "error": None}),
			("long-patch", "patch", {"mode": "replace", "path": str(WORKSPACE / "long.ts"), "old_string": "old", "new_string": "new"}, {"success": True, "path": str(WORKSPACE / "long.ts"), "diff": diff}),
		]
		append(sid, "user", content="Show long invented tool output.")
		append(sid, "assistant", content="", tool_calls=[{"id": ident, "type": "function", "function": {"name": name, "arguments": json.dumps(args)}} for ident, name, args, result in calls])
		for ident, name, args, result in calls:
			append(sid, "tool", content=json.dumps(result), tool_name=name, tool_call_id=ident)
		append(sid, "assistant", content="Invented history for the tool detail height check; no command ran.")
		continue
	if suffix == "first-blocks":
		# Blocks that open a text block sit beside its floated timestamp; each must still span the message width.
		long = "Invented wide line that runs past the reading column to check the block width. " * 3
		append(sid, "user", content="Show invented blocks that open a text block.")
		append(sid, "assistant", content=f"```text\nHello,\n\n{long}\n```\n\nInvented text after the code block.")
		append(sid, "user", content="Now a table first.")
		append(sid, "assistant", content="| Invented column | Another invented column |\n| --- | --- |\n| A | B |\n\nInvented text after the table.")
		append(sid, "user", content="Now a quote first.")
		append(sid, "assistant", content=f"> {long}\n\nInvented text after the quote.")
		append(sid, "user", content="Now a preview first.")
		append(sid, "assistant", content=f'::preview{{file="{WORKSPACE}/preview.html"}}\n\nInvented text after the preview.')
		append(sid, "user", content="Now display math first.")
		append(sid, "assistant", content="$$\n\\sum_{n=1}^{100} n = 5050\n$$\n\nInvented text after the math.")
		continue
	if suffix == "wide-cards":
		# Capped native cards: a one-second silent clip for the audio player, a full HTML document that becomes an artifact card, and a settled delegation.
		with wave.open(str(WORKSPACE / "invented-clip.wav"), "wb") as clip:
			clip.setnchannels(1)
			clip.setsampwidth(2)
			clip.setframerate(8000)
			clip.writeframes(b"\0\0" * 8000)
		page = "<!doctype html>\n<html><head><title>Invented artifact with a deliberately long title that a narrow card cuts</title></head>\n<body><h1>Invented artifact</h1><p>Seeded test document for the artifact card width check; not a live model turn.</p></body></html>"
		goal = "Invented subagent goal long enough that a three-quarter-width card cuts it before the end of the line, renderer test only"
		append(sid, "user", content="Show invented capped cards.")
		append(sid, "assistant", content=f"Invented audio clip:\n\nMEDIA:{WORKSPACE}/invented-clip.wav\n\n```html\n{page}\n```")
		append(sid, "assistant", content="", tool_calls=[{"id": "delegate-demo", "type": "function", "function": {"name": "delegate_task", "arguments": json.dumps({"goal": goal})}}])
		append(sid, "tool", content=json.dumps({"results": [{"status": "completed", "summary": "Invented summary, no subagent ran.", "duration_seconds": 3}]}), tool_name="delegate_task", tool_call_id="delegate-demo")
		append(sid, "assistant", content="Invented history for the card width check; no model was called.")
		continue
	if suffix == "preview":
		append(sid, "user", content="Show the invented interactive preview.")
		append(sid, "assistant", content=f'This is a seeded test document, not a live model turn.\n\n::preview{{file="{WORKSPACE}/preview.html"}}')
		continue
	append(sid, "user", content="Show a tool group and an editable diff using invented data.")
	calls = [
		("read-demo", "read_file", {"path": str(WORKSPACE / "example.txt")}, {"content": "Before the invented edit.\n", "total_lines": 1}),
		("search-demo", "search_files", {"path": str(WORKSPACE), "pattern": "example"}, {"matches": ["example.txt"], "total_count": 1}),
		("edit-demo", "patch", {"mode": "replace", "path": str(WORKSPACE / "example.txt"), "old_string": "Before", "new_string": "After"}, {"success": True, "path": str(WORKSPACE / "example.txt"), "diff": "--- a/example.txt\n+++ b/example.txt\n@@ -1 +1 @@\n-Before the invented edit.\n+After the invented edit."}),
	]
	append(sid, "assistant", content="", tool_calls=[{"id": ident, "type": "function", "function": {"name": name, "arguments": json.dumps(args)}} for ident, name, args, result in calls])
	for ident, name, args, result in calls:
		append(sid, "tool", content=json.dumps(result), tool_name=name, tool_call_id=ident)
	append(sid, "assistant", content="Invented history for testing only. Expand this group and reopen the example.txt diff using the native controls.")
store.close()
print(json.dumps({"sessions": [f"ui-tweaks-example-{suffix}" for suffix in suffixes], "workspace": str(WORKSPACE), "invented": True}))
