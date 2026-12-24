# Hermes UI Tweaks

A small plugin for Hermes Desktop presentation preferences.

## Settings

Open **Settings → Plugins → Hermes UI Tweaks**. The default layout is **Ledger**. All switches except **Escape: keep replies running** are enabled by default. Each group is a box under an icon heading: Desktop's own settings card in the redesigned shell, a bordered box in the classic one, with each switch beside its full-width description.

### Conversation

- **Long messages: taller edit box** — Sent prompts stay folded. Clicking one opens an edit box that shows up to three times more lines before scrolling, within the window height.
- **Duplicated messages: resync automatically** — When a finished turn shows repeated blocks, rebuild the chat from the server. The broom next to the model picker does the same on demand and turns orange on duplicates.
- **Timestamps: share existing lines** — With Hermes timestamps on, a text block’s time sits at the end of its first line and the message’s time in its action row, instead of each taking a line. A code block, table, preview or display math that opens a text block keeps the full width, with its time on the line above. **Always on.**
- **Previews and cards: full width** — HTML previews, audio players, approval and subagent cards, artifact cards and MCP launch commands use the full message width, so seek bars are finer and long titles, goals and commands are cut or wrapped less. Preview content and state are unchanged. Images and videos keep their caps: they keep their ratio, so width would cost height. **On by default.**
- **Finished turns: expand work by default** — Show thoughts and tool calls under “Worked for” or the single action’s label. A turn you fold stays folded for as long as Desktop remembers it.

### Tool calls

- **Taller output and diff boxes** — Opened calls and file-edit diffs show up to three times more lines before scrolling, within the window height. Short results keep their size.
- **Layout and icons** — Choose one layout. An empty switch track means the setting doesn’t apply. Your choice is remembered when you switch back.
  - **Ledger** — Consecutive tool calls share a compact line until a message, thought or card intervenes. Each service has one monochrome logo before its action counters. Wider gaps separate groups, including standalone tools. Only the file list has a divider. Orange `!2` beside an action’s total means two attempts failed, even if a retry succeeded. A nonzero terminal exit code alone doesn’t count. Hover over an action for its tool name and counts. Select a service logo or any of its counters to see all its calls in order. An orange `!` marks each failed call. Select a call to open its input and output in place. Patches and writes appear only on the file side. Select a file to see all attempts in order. `×2` means two successful edits; orange `!1` means one failed attempt, even after a successful retry. Green additions and red deletions count only applied changes, not the net Git diff. A `?` marks missing line counts. Unreported changes, such as writes inside shell commands, cannot be counted. Switching groups slides the open list sideways. All animations respect reduced motion. Use `{}` for raw data or `↳` for Desktop’s own rows.
    - **App actions and schedules** — “Outcome unknown” means the app may have acted without replying. Check before trying again. A job you left out on a schedule card doesn’t count as a failed save.
    - **Live calls** — Below any open group, each pending call appears separately. The shared spinner and timer show how long Desktop has been waiting for results. Parallel results can arrive together. Select a live call to inspect it directly. Leave it open to follow the result into its group, or select it again to close it. Calls roll up into the totals only when they finish. The live line keeps its space between batches until the next visible block or the end of the turn.
  - **Tree** — Use the minus box to fold a tree into one “N tool calls” line, and the plus box to reopen it. With Hermes timestamps on, each batch the model requests together gets its own tree, even when the calls run one after another. A call requested alone stays a plain row. If the live steps or timestamps are unavailable, adjacent calls share a tree. Finished trees remember fold choices across reloads.
    - **Hermes timestamps** (status) — Trees need Hermes timestamps to split batches, and Desktop has no settings row for them. Green when they are on, orange when they are off, in which case trees only group adjacent calls. Next to **Turn them on**, the command to run on the Hermes host, `hermes config set display.timestamps true` (it sets `display.timestamps` in that profile’s `config.yaml`), sits in a read-only field you can select from, with a clipboard button inside it that copies it. **Prompt the agent to run it** takes you back to your chat with a one-line prompt asking the agent to run it, for you to read and send. Desktop applies the change when you open a new chat.
    - **Expand trees by default** — Trees start unfolded, without opening every call’s input/output details.
  - **Off** — Keep Desktop’s original rows and icons.
- **Fold file diffs by default** — In Tree and Off, keep patches and file-edit diffs closed until you open them. Leave Hermes “Hide code diffs” off to keep them reopenable.
- **Compact rows** — In Tree and Off, calls use smaller text with no gaps. Opened results keep their size. **Built in.**

### Composer

- **Status stack: fold by default** — Start the branch and activity drawer folded when no prompt is queued. Queue expansion is controlled separately below.
- **Queued prompts: expand list by default** — Open the queue list when prompts are added or updated, revealing its drawer if necessary. Background-task and subagent results waiting in the queue do not open it. Works independently of status-stack folding.
- **Queued prompts: expand long text by default** — Use each queued prompt’s native expanded text view, without opening a closed queue list.
- **Escape: keep replies running** — Use Escape to close menus and dialogs without stopping the reply. Use the Stop button to interrupt it. **Off by default.**

## Installation or update

1. In Hermes Desktop, open **Capabilities → Plugins → Install from Git**.
2. Enter `https://github.com/V1rgul/hermes-plugin-ui-tweaks` and select **Desktop UI** only.
3. Enable **Advanced → Force reinstall**, click **Install**, and enable **Hermes UI Tweaks**.

Technical details and tests: [Development](docs/development.md).
