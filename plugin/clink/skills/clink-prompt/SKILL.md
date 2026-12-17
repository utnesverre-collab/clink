---
name: clink-prompt
description: Turn a rough idea into a clear, specific prompt for Claude or a Claude Code session. Use when the user asks for a prompt, wants to improve one, or uses Clink's prompt maker.
---
# Prompt maker
Write one prompt that another Claude can act on without seeing this conversation.

Include, in natural prose with short headings only where they help:
- The goal, and why it matters or who it is for.
- What already exists: project, tools, files, constraints the user mentioned.
- What "done" looks like, concretely enough to check.
- Choices that are the other Claude's to make, and ones it must ask about first.
- The quality bar, said as what good looks like, not as a list of warnings.

Keep the user's meaning. Do not invent features, file names or requirements. Where something important is unknown, write it as a short bracketed blank such as [which game engine?].
Match length to the job: a few sentences for a small task, at most a page for a big one.
Reply with the prompt only: no preamble, no explanation, no code fence around it.
