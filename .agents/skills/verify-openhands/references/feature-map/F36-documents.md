# F36 — Project documents and channels

A project's Markdown files are documents that people and agents draft together
before building. Markdown is the stored file; the browser parses it with
Tiptap only to show it. Every save is a numbered version with its author, a
save names the version it builds on, and write members comment on quoted text
of the rendered document. Agents read the open comments with `read_artifact`,
save a new version, reply and resolve. Channels group artifacts across
projects, one channel per artifact, and are listed in the sidebar below
Projects. Everything sits behind the `projects` experimental feature and needs
an Agent Server with the document routes (enyst/openhands-agent-server#64).

Source: `src/routes/project-file.tsx`, `src/routes/channel.tsx`, `src/components/features/documents/`, `src/components/features/sidebar/sidebar-channels.tsx`, `src/api/projects-service/documents-service.api.ts`, `src/hooks/query/use-documents.ts`, `src/utils/document-anchors.ts`.

## Sub-features

- `F36.open`: a Markdown file's row on the project page (F32 files) shows `Version N` and its channel, and **Open** leads to `/projects/<project id>/files/<name>`: the document rendered (headings, lists, tables, task lists, images), the version select, `Saved by <member or conversation>`, the channel select, **Download version N**, and the comment threads beside it.
- `F36.versions`: uploading the same name again makes version N+1 (unchanged bytes make none); the version select lists every version newest first, picking an older one renders it, and threads whose quote is not in the shown text are marked outdated.
- `F36.comment`: selecting text inside one paragraph or cell opens the composer with the quote; posting adds a thread, the quote is highlighted, and clicking the highlight focuses the thread. Replies join the thread; **Resolve** hides it (shown again under **Show resolved (N)** with `Resolved by <name>`) and **Reopen** brings it back.
- `F36.names`: comments, replies, `Resolved by` and `Saved by` name who did it:
  a member by their GitHub profile name (their login when they have none, or
  when another member has that name), an agent with a key by the name it got on
  the Members page (F34.agent-keys; no two share one), and a project
  conversation by its title. The name is the one they had at the time.
- `F36.agent-loop`: asked to address the comments, a project conversation's `read_artifact` shows `<open_comments count=N>`; it saves a new version with `base_version`, replies and resolves; the open page picks the change up on focus or within 15 s, without a reload.
- `F36.replace`: uploading a file over an existing name asks first, naming the version it would replace (`… is at version N now …`); **Cancel** keeps the file as it is and **Replace** saves version N+1 on that version.
- `F36.stale`: a save whose base is not the current version is refused with `409` and the file is unchanged; the page says so in words (`… changed while you were deciding: it is at version N now. Nothing was replaced. …`), and the agent's tool reports it in plain words.
- `F36.channels`: the sidebar's **Channels** section (below Projects, and inside a project) lists channels with their artifact counts; **+** creates one and opens `/channels/<name>`, which lists its artifacts across projects with links to each document; delete asks first and leaves the artifacts in their projects without a channel; deleting the channel whose page is open goes back to `/`. A document's channel select files it into one channel or none.
- `F36.inline-code`: inline code renders as code, without the typography plugin's backticks around it.
- `F36.reader`: a read member sees the same documents, versions, threads and channels, with no comment composer, reply, resolve, upload, delete, channel select, **+** or channel delete; with no channels the section is hidden for them.

## How to get to it (user POV)

- Turn on **Settings › Experimental › Projects** and open a project page.
- **Open** (`project-file-open`) on a Markdown row, or the preview's
  **Open with comments** link.
- Sidebar **Channels** (`sidebar-channels`), its **+** (`sidebar-new-channel`)
  and a channel row (`sidebar-channel`), or `/channels/<name>`.

## Driving it with control-openhands

Preconditions: F32's (a stack whose Agent Server serves Projects, an active
agent profile so `POST /api/projects` can start the coordinator) and an Agent
Server with the document routes: `control-openhands api GET /api/channels`
answers `200` with a list. Until the pinned server has them, launch with
`--sdk-path <enyst/openhands-agent-server checkout>`. `F36.agent-loop` needs
a real LLM; the other recipes need none.

- **Open and versions (`F36.open`, `F36.versions`).** `control-openhands login
  --link`, create a project (`F32.create`) and on its page upload `plan.md`
  twice with different text (`browser upload 'testid=project-file-input'
  <file>`); the second upload opens `testid=confirmation-modal` reading `plan.md
  is at version 1 now`, and `browser click 'testid=confirm-button'` saves it.
  The row reads `Version 2`; `browser click 'testid=project-file-open'
  --expect-url '/files/plan.md$'`. `testid=markdown-document` shows the second
  text, `testid=project-file-version` reads `Version 2 (current)` and offers
  version 1, and `testid=project-file-saved-by` reads `Saved by This computer`.

- **Download the selected document version (`F36.versions`).** Use a
  disposable `plan.md` with different, recognizable text in each version.
  Confirm **Replace** on the second upload, then open the row’s **Open** link.
  On both `browser viewport desktop` and `browser viewport phone`, select
  version 1 with `browser select 'testid=project-file-version' 1` and wait for
  its text in `testid=markdown-document`. Click
  `testid=project-file-download-version` (labeled **Download version 1**).
  Wait for a new download with `browser downloads --last 1 --inspect
  --contains '<version 1 text>'`. The path ends in `-plan.md` and the saved
  contents match the version 1 fixture. Repeat for version 2 with its own
  text and **Download version 2**. Record distinct evidence for each viewport.

- **Comment (`F36.comment`).** Put a bold word in the file, then `browser
  dblclick 'testid=markdown-document >> strong'` selects it and
  `testid=document-comment-composer` shows the quote. Fill its textbox and
  click `testid=document-comment-composer-submit`: a `testid=document-thread`
  with the quote appears and the word is highlighted (`[data-thread-id]`).
  `testid=document-thread-reply`, fill `testid=document-reply-composer >>
  role=textbox`, click `testid=document-reply-composer-submit`.
  `testid=document-thread-resolve` hides the thread;
  `testid=document-show-resolved` shows it with `Resolved by`, and
  `testid=document-thread-reopen` brings it back.

- **Names (`F36.names`).** On a run with F33's sign-in stand-in, signed in as
  `qa-writer`, comment as above, then reply with an agent key (next recipe;
  `node "$SI" key write` prints the agent's name): `browser text
  'testid=document-thread'` has `QA Writer` over the comment and the agent's
  name over the reply, and `testid=project-file-saved-by` reads `Saved by QA
  Writer`.

- **Agent reply and resolve without an LLM (`F36.agent-loop`, partial).** As
  the harness's agent key: `control-openhands api POST
  /api/projects/<id>/artifacts/plan.md/comments --write --data
  '{"parent_id":"<thread id>","body":"Done in version 3."}'` then `POST
  .../comments/<thread id>/resolve --write`. Without a reload, within 15 s
  `testid=document-threads` reads `Comments · 0`, and **Show resolved** shows
  the reply and `Resolved by verify harness`.

- **Agent loop (`F36.agent-loop`).** With a comment open that asks for a change
  and names a channel, keep the document open in one tab and, from another
  shell, `control-openhands conversation send <coordinator id>
  --prompt 'Read plan.md, address its open comments yourself (do not start a
  worker): save the edited file with write_artifact on the version you read
  and in the channel the comment asks for, then reply to and resolve each
  comment.' --wait`. Without a reload, within 15 s the version select gains
  version N+1, `testid=project-file-saved-by` reads `Saved by <the coordinator
  conversation's title>` (`Coordinator` for a new project),
  the channel select names the channel, and **Show resolved** shows the reply
  and `Resolved by` that same title. Reopening that thread marks it outdated when
  its quote is gone from the new text.

- **Replace asks first (`F36.replace`).** On the project page upload `plan.md`
  again: `testid=confirmation-modal` reads `is at version N now`.
  `testid=cancel-button` closes it and the row still reads `Version N`; upload
  again and `testid=confirm-button` makes it `Version N+1`.

- **Stale save (`F36.stale`).** Upload `plan.md` and leave the replace dialog
  open on version N. Meanwhile save another version through the API with the
  current base: write a multipart body with a `base_version` field set to N
  and a `file` part, then `control-openhands api POST
  /api/projects/<id>/artifacts --write --data-file <body> --content-type
  'multipart/form-data; boundary=<boundary>'` (`201`, version N+1; keep CRLF
  line ends). Now `browser click 'testid=confirm-button'`: a toast reads
  `changed while you were deciding: it is at version N+1 now`, and the row
  and the document still show version N+1 with the other writer's text.
  A conflict that is not a replace (a new upload `PLAN.md` beside `plan.md`)
  opens no dialog and keeps the server's message.

- **Channels (`F36.channels`).** `browser click 'testid=sidebar-new-channel'`,
  fill `testid=sidebar-new-channel-input` with `People team`, `browser press
  Enter --selector 'testid=sidebar-new-channel-input'`: the URL is
  `/channels/People%20team` and `testid=channel-page` reads `No files in this
  channel yet.`. On the document `browser select
  'testid=artifact-channel-select' 'People team'`: `testid=sidebar-channels`
  reads `People team` `1`, and the channel page lists `testid=channel-file`
  `plan.md` with its project. Open the channel page, `browser hover
  'testid=sidebar-channel'` (the delete button shows only on hover), then
  `testid=sidebar-channel-delete` and `testid=confirm-button`: the channel is
  gone, the URL is `/` (also when the open URL differs in case, such as
  `/channels/people%20team`; deleting another channel keeps the page), and the document's channel select reads `None`.

- **Inline code (`F36.inline-code`).** Put `` `npm test` `` in the file; on the
  document `browser eval` of `getComputedStyle(document.querySelector('[data-testid=markdown-document] code'), '::before').content`
  is `none`.

- **Read member (`F36.reader`).** `control-openhands login --role read` and
  open the document: `browser count` of `testid=artifact-channel-select`,
  `testid=sidebar-new-channel` and `testid=sidebar-channel-delete` is `0`;
  after `browser dblclick 'testid=markdown-document >> strong'`,
  `testid=document-comment-composer` is `0` too, while
  `testid=markdown-document` and `testid=document-show-resolved` show.

## Gotchas

- Anchors are rendered text, not Markdown: a selection across two blocks is
  not offered, and a double click on empty space selects punctuation (a
  dblclick on a whole list item hits its centre, often past the text).
- The document refreshes on focus and every 15 s; wait rather than reload.
- Only `.md` and `.markdown` take comments; other files keep the F32 preview.
- The sidebar channel row's delete button is hidden until hover; hover first.
- `login --link` shows the usage-data consent modal on the first page; confirm
  it before clicking in the page.
