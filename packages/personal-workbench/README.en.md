# @khorsheed/dsh-personal-workbench

English | [中文](README.md)

Switch between textbooks and games in Personal Workbench to resume a quiz or try a build.

When you study several subjects, the book title may be easier to remember than the conversation. Search by project or book and choose **Resume quiz**. The original conversation and Library panel reopen together.

<img src="https://raw.githubusercontent.com/Khorsheed/dsh-basic/main/docs/screenshots/personal-workbench.png" width="640" alt="Two physics projects in Personal Workbench, one with an unfinished quiz">

## What you can do

- **Talk to Personal Agent.** Choose **Open chat** to start a dedicated conversation or continue it on the same host. Choose **Full chat** to open it in Web chat.
- **Ask about a project.** Choose **Ask assistant** to add a removable reference with the mode, project and resource name. A book can include up to 20 chapter headings. **Open chat** uses the last project or selected mode shown above the list. Review the reference before sending. Answers, notes and chat histories stay private.
- **Delegate to a project.** Select the linked chat and choose **Ask assistant → Delegate**. Check the recipient, enter the task and confirm. The assistant forwards the task as written, without other messages. The first request may require approval in chat.
- **Start a separate task.** In **Tasks**, select an installed mode and choose **New task**. Once you confirm, the assistant can create a conversation in that mode without linking the original project.
- **Read the reply.** Expand a task to see its status, reply and execution chat. Check Room for the delivery record after sending to the assistant. Both chats may use model quota.
- **Open a project conversation.** **Project chat** takes you to the coach or project agent. **Back to chat** returns to the current Web conversation.
- **Pick up where you left off.** Use the shortcut at the top to resume the last project you opened from the desk.
- **Switch modes.** Filter by All, Learning or Game dev and search by project or textbook title.
- **Resume game development.** See live and candidate versions separately. Return to Design, Elements or Versions, or enter Play.
- **Choose a linked conversation.** If several conversations share a project, select one and open it. The picker remembers your choice.
- **Resume a quiz.** Open a quiz once in this browser to get a shortcut back to the same paper. Library keeps the text and ink drafts.
- **Focus on your work.** On wide screens choose **Focus** to open the panel fullscreen. **Auto** follows the existing layout.

<img src="https://raw.githubusercontent.com/Khorsheed/dsh-basic/main/docs/screenshots/personal-workbench-phone.png" width="320" alt="Search and projects in one column at phone width">

## Install

This version is unreleased. Once published, enter `@khorsheed/dsh-personal-workbench` in Plugins → Add plugin and install it.

With a compatible Library or Game, link a project in the corresponding mode. Open Personal Workbench from the desktop sidebar or the top of the conversation list in a compatible Mobile version.

## Known limits

- Previously pinned chats remain in the chat list. Archiving your personal chat starts a new one next time. If several personal chats contain messages, archive the extras before opening the assistant.
- Only linked projects are listed. Choose other games in the original panel. Play restarts on re-entry and a candidate needs an explicit selection.
- Linked textbooks are available in other browsers and devices. Unsubmitted drafts and quiz shortcuts stay in the original browser.
- Refresh the project list to choose again after a binding or quiz changes.

## Compatibility

Requires DSH 0.3.0-rc.2, verified on that version. Project entries require a compatible provider. Assignments require Room and session references.

## For developers

[Client entry](src/client/index.ts) · [Isolated trial and acceptance](../../scripts/workbench-m0/README.md)
