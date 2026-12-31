# Session memory

[Guide contents](../guide.md) · [한국어](memory.ko.md) · Design and decisions: [Session memory and context](../spec/session-memory.en.md)

Anthias keeps a short summary of the goal, key decisions, open issues and recent flow of a conversation and passes it to the next task. However long the conversation gets, the amount sent stays within [set limits](#automatic-context). To edit or clear it, press **⋯** in the message box and open **Task options → Edit session memory**. Memory from local and remote requests is kept apart, and text that looks like a credential is not saved.

## Automatic context

For each request, Anthias works out whether it follows on from the conversation and adjusts the context it sends to the AI. There is nothing to choose.

| Decision | When | Limit in chat and Discuss | Limit in development |
|---|---|---|---|
| Continued | The request has a word such as “that”, “previous”, “earlier” or “continue” (in Korean, ‘아까’, ‘그거’ or ‘이어서’), is a bare follow-up such as “what next”, or shares at least 60% of its topic words with what came before | 3,500 characters | 2,200 characters |
| Standard | Everything else, including the first request in a conversation and requests with fewer than two topic words | 2,200 characters | 1,400 characters |
| New topic | No such wording, and at most 10% of its topic words are shared | Goal and marker only | Goal and marker only |

Topic words are compared with the conversation goal, the last three turns and open issues. Korean words that differ only in the particle at the end count as the same word.

- **Continued** — On top of the last three turns, up to four related earlier turns are included instead of two.
- **New topic** — Only the one-line goal and a topic-change marker are sent. The progress summary, decisions, open issues, recent messages and this conversation's recent task summaries are left out. Project rules, shared project memory and repository information are still sent.
- **Returning to an old topic** — When the topic changes, the one you leave is kept as a short summary (the latest eight per conversation). If a later request shares topic words with those summaries, the closest match is sent along.
- **When the decision is wrong** — If the answer to a follow-up seems unaware of what came before, ask again with a word such as “previous” or “continue”. These words count as continuing even when you mean something else by them.
- **Existing session memory** — It is read as it is, without conversion. Topic summaries start to build up the first time the topic changes after the update.

Task details show the characters actually sent and the decision, such as **Context sent: 1,840 characters · Continued**. The count covers session memory and the recent messages sent with it, not your request, project rules or repository information. For a task that calls an AI several times, it is the largest amount sent in one call. Greetings are sent without context and show 0, and tasks from before the update show nothing. Remote devices see [only the number](remote.md#context-length-on-remote-devices).

## Using other chats

Chats of the same project refer to each other in brief. When you send a request, Anthias picks up to 3 related chats and gives the AI their titles, when they were last active, and a summary of their goals, decisions and latest requests. Together they take up to 1,500 characters, always within the limits in the table above. Whole answers are never sent.

- **Order** — Chats that share the most topic words with your request come first, then the most recent ones.
- **Which chats** — Other Anthias chats, and those of [the Claude Code and Codex chats you chose to show](projects.md) that are open as tabs in Orca. If Orca has no tabs of this project, chats that changed in the last 24 hours are used. Archived chats and chats closed in Orca are left out. The summary goes to the AI that does the work, so what you discussed in Claude Code can reach another AI such as Codex.
- **Turn it off** — Switch off **Settings → How AI works → Use other chats**. It is on at first, and only the computer that runs Anthias can change it.
- **Change it for one request** — Press **⋯** in the message box and set **Other chats** to **Off**, or to **Choose chats** and pick up to 3. This applies to starting a Talk too, and goes back to **Auto** once the message is sent. Chats you pick are used even while the setting is off.
- **See what was used** — Task details on this computer list the titles, such as **Other chats used · Login screen**.
- **When nothing is added** — Greetings and bare follow-ups such as “so what” get no other chats. On **Auto**, they can also be left out when the memory of the current chat almost fills the limit. If you need one, pick it yourself: the current chat's memory is then shortened to make room for up to half of the limit.
- **Remote requests** — Requests from remote devices other than an owner's refer only to chats built up from remote requests.
