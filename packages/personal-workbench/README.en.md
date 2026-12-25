# @khorsheed/dsh-personal-workbench

English | [中文](README.md)

Use Personal Workbench to return to your textbook, game, manuscript, video or code.

When you study several subjects, the book title may be easier to remember than the conversation. Search by project or book and choose **Resume quiz**. The Library panel fills the workspace. Choose **Ask assistant** to discuss the book or **Project chat** to switch to the coach.

<img src="https://raw.githubusercontent.com/Khorsheed/dsh-basic/main/docs/screenshots/personal-workbench.png" width="640" alt="Two physics projects in Personal Workbench, one with an unfinished quiz">

## What you can do

- **Talk to Personal Agent.** Choose **Open chat** to start a dedicated conversation or continue it on the same host. Choose **Full chat** to open it in Web chat.
- **Ask directly.** While writing, try “Give me exercises from chapter two of my linear algebra textbook.” The assistant can find projects across modes, check chapter headings and ask which book you mean.
- **Recall a discussion.** Try “What did we decide about the ending last time?” The assistant can search titles and messages in other unarchived main conversations across this host’s workspaces. Relevant excerpts enter the current conversation and go to the model. Lookups do not create conversations or delegate work.
- **Request work in conversation.** Try “Make me a quiz for the vector bridge station in linear algebra.” The assistant can check a station or lesson and ask the project coach to save a paper. For first contact, check the task and conversation above the input and choose **Allow contact** or **Decline**. After ten minutes without an answer, ask again. Once allowed, this room can contact the same conversation again without prompting. If the book has no coach, a new chat can be created. Both agents may use model quota.
- **Open the result.** Choose **Open** in the assistant or **Show result** in Tasks. A returned quiz, chapter, game preview or video opens in its project. At phone width choose **Ask assistant** to resume the same chat.
- **Ask about a project.** Choose **Ask assistant** to add a removable reference with the mode, project and resource name. The reference can include a station or paper. The assistant looks up headings when needed. **Open chat** uses the originating chat’s project, last project or selected mode shown above the list. Review the reference before sending. The reference itself omits answers, notes and chat history.
- **Delegate to a project.** Select the linked chat and choose **Ask assistant → Delegate**. Check the recipient, enter the task and confirm. The assistant forwards the task as written, without other messages. The first request may require approval in chat.
- **Start a separate task.** In **Tasks**, select an installed mode and choose **New task**. Once you confirm, the assistant can create a conversation in that mode without linking the original project.
- **Read the reply.** Expand a task to see its status, reply and execution chat. Check Room for the delivery record after sending to the assistant. Both chats may use model quota.
- **Open a project conversation.** **Project chat** takes you to the coach or project agent. **Back to chat** returns to the current Web conversation.
- **Pick up where you left off.** Use the shortcut at the top to resume the last project you opened from the desk.
- **Continue writing.** Find the canvas by title and resume the previous view or open the chapters and story settings.
- **Continue editing.** Open the video transcript and preview, sources or export view. Opening the view never starts an export.
- **Develop and evaluate.** Choose a workspace to browse changes, commits and files. Open the evaluation lab directly.
- **Review assets.** Open the overview or records. Balances and transactions stay off the desk.
- **Collaborate.** In **Rooms**, search by chat title and page through teams and tasks. **Connected devices** opens the connection manager.
- **Resume game development.** See live and candidate versions separately. Return to Design, Elements or Versions, or enter Play.
- **Choose a linked conversation.** If several conversations share a project, select one and open it. The picker remembers your choice.
- **Resume a quiz.** Open a quiz once in this browser to get a shortcut back to the same paper. Library keeps the text and ink drafts.
- **Back to desk.** Return to the previous list from the project header. Rooms and connected devices sit above the mode filters.

<img src="https://raw.githubusercontent.com/Khorsheed/dsh-basic/main/docs/screenshots/personal-workbench-phone.png" width="320" alt="Search and projects in one column at phone width">

## Install

This version is unreleased. Once published, enter `@khorsheed/dsh-personal-workbench` in Plugins → Add plugin and install it.

Install the modes you need. Each participating plugin lists its projects. Open Personal Workbench from the desktop sidebar or the top of the conversation list in a compatible Mobile version.

## Known limits

- Previously pinned chats remain in the chat list. Archiving your personal chat starts a new one next time. If several personal chats contain messages, archive the extras before opening the assistant.
- The desk reuses linked conversations. When a card has no available conversation, the first open creates and links one in the background. Browsing and opening projects send no model messages.
- Play restarts on re-entry and a candidate needs an explicit selection.
- Linked textbooks are available in other browsers and devices. Unsubmitted drafts and quiz shortcuts stay in the original browser.
- Refresh the project list to choose again after a binding or quiz changes.

## Compatibility

Requires DSH 0.3.0-rc.2 or later; verified on 0.3.0-rc.5. Project entries require a compatible provider. Assignments require Room and session references. Conversation discovery requires the session controller and workspace registry. Message search requires host history search.

## For developers

[Register a community mode](../../scripts/workbench-m0/README.md#community-modes) · [Client entry](src/client/index.ts) · [Isolated trial and acceptance](../../scripts/workbench-m0/README.md)
