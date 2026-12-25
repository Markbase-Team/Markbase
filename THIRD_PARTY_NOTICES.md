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

## CommonMark and GitHub Flavored Markdown specs — CC BY-SA 4.0

`packages/shared/test/docs/fixtures/commonmark-0.31.2.json` holds the examples of
the [CommonMark spec](https://spec.commonmark.org/0.31.2/) by John MacFarlane, and
`gfm-0.29-extensions.json` those of the extensions in the
[GitHub Flavored Markdown spec](https://github.github.com/gfm/). Both specs are
under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Changed:
only each example's markdown, HTML, number and section are kept, as JSON, with the
specs' `→` written as a tab. They are test data and ship in no build.
