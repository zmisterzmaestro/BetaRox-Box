# BetaRox wishlist

This is a living list of optional improvements, not a release checklist or commitment to implement them. BetaRox is intended to remain usable and maintainable while these ideas are deferred. Track confirmed defects and required maintenance separately. Select individual items for narrowly scoped, tested changes against current main.

## User Manual and Guide

- **Source-grounded workflow audit.** Inventory actual editor commands, event handlers, selection logic, clipboard behavior, shortcuts, contextual controls, layout differences and useful musical workflows. Verify behavior against current source and browser tests rather than inherited documentation alone.
- **Rectangular arrangement selection and clipboard.** First acceptance case: the maintainer reports that users can select multiple rows/channels and columns/measures, copy and paste them, but the Guide failed to explain this. Verify exact gestures, paste semantics, restrictions and platform differences. Document how to duplicate a section or repeat a multichannel arrangement. Test equivalent natural-language questions.
- **Shared authoritative reference.** Make the manual and AI Guide draw from the same source-verified knowledge where practical. Audit retrieval and prompt assembly as well as content; test that relevant passages actually reach the Guide. Keep references synchronized with interface changes.

## Arrangement and musical intelligence

- **Playback loop boundaries.** [SoundLabs #17](https://github.com/zmisterzmaestro/betasoundlabs/pull/17): review whether generated playback stops at the last populated measure while preserving editable song length; empty arrangements should retain a one-measure loop. Compare current native and legacy paths before porting anything. See PR closeout note.
- **Drum presets and assistant guidance.** [SoundLabs #23](https://github.com/zmisterzmaestro/betasoundlabs/pull/23): review student-accessible guidance, verified shortcuts, actual standard drumset defaults, alias normalization and catalog-backed percussion selection. Check current adapters and guidance first; test only missing behavior. See PR closeout note.

## Spectral Lab and instrument capabilities

- **Extensible capability model.** Preserve [Editor #28](https://github.com/zmisterzmaestro/BetaRox-Box/pull/28) as a design proposal, not an approved implementation.
- **Optional capability serialization.** Preserve [Editor #29](https://github.com/zmisterzmaestro/BetaRox-Box/pull/29) as experimental work. Revisit compatibility, compact links, history, import limits and playback implications before adoption.

## Scope boundary

Mandatory verified-session enforcement is intentionally deferred. Staged Turnstile infrastructure is not equivalent to active enforcement; live verification and a separate release are required before enabling it. Security verification and production stability belong to maintenance, not this optional wishlist.

When an item is selected, inspect current source, define acceptance criteria, make a small change, test, merge and verify deployment as appropriate. Remove or annotate completed or superseded items.
