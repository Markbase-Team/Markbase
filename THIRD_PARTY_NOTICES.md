# Third-party notices

Markbase is [Apache-2.0](./LICENSE). It includes third-party code under other
permissive licences, listed here. Adding vendored or adapted code means adding
it here too — see [CONTRIBUTING.md](./CONTRIBUTING.md).

This file covers code **in this repository**. It is not the dependency tree;
for that, `npm ls` and each package's own licence.

## Claudian — MIT

`packages/platform/agent` adapts portions of
[Claudian](https://github.com/YishenTu/claudian): the Claude message-transform
pipeline, the shared chunk model, and related helpers, with the coupling to the
Obsidian host removed.

Full attribution and the MIT licence text:
[`packages/platform/agent/NOTICE.md`](./packages/platform/agent/NOTICE.md).

## assistant-ui — MIT

`packages/features/docs/src/ui/agent-chat-thread.tsx` adapts the shadcn thread of
[assistant-ui](https://github.com/assistant-ui/assistant-ui): its layout of
messages, steps and message box, in Markbase's colours. The library itself is a
dependency.

> MIT License
>
> Copyright (c) 2026 AgentbaseAI Inc.
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

## DOCX Editor and PPTX Editor — Apache-2.0

Word documents and decks open in the free packages of
[DOCX Editor](https://www.docx-editor.dev) and PPTX Editor by EigenPal. They are
dependencies, and their builds come with fonts under licences of their own (the
SIL Open Font License, Apache-2.0, the GUST Font License and others). All those
texts are in [`apps/web/public/licenses/editors.txt`](./apps/web/public/licenses/editors.txt),
which the website serves and the Mac app carries. `node scripts/editor-licenses.mjs`
writes it again after an upgrade. Their paid packages (`@docx-editor.dev/pro`)
are not used, and must not be added without a licence.

## CommonMark and GitHub Flavored Markdown specs — CC BY-SA 4.0

`packages/shared/test/docs/fixtures/commonmark-0.31.2.json` holds the examples of
the [CommonMark spec](https://spec.commonmark.org/0.31.2/) by John MacFarlane, and
`gfm-0.29-extensions.json` those of the extensions in the
[GitHub Flavored Markdown spec](https://github.github.com/gfm/). Both specs are
under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Changed:
only each example's markdown, HTML, number and section are kept, as JSON, with the
specs' `→` written as a tab. They are test data and ship in no build.
