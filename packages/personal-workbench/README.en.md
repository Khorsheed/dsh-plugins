# @khorsheed/dsh-personal-workbench

English | [中文](README.md)

Switch between textbooks and games in Personal Workbench to resume a quiz or try a build.

When you study several subjects, the book title may be easier to remember than the conversation. Search by project or book and choose **Resume quiz**. The original conversation and Library panel reopen together.

<img src="https://raw.githubusercontent.com/Khorsheed/dsh-basic/main/docs/screenshots/personal-workbench.png" width="640" alt="Two physics projects in Personal Workbench, one with an unfinished quiz">

## What you can do

- **Pin a main chat.** In Personal Workbench, choose an existing conversation and select **Pin**. Use **Open chat** to return to it from any project. You can change or unpin it at any time in this browser.
- **Switch between projects and chats.** **Project chat** opens the conversation linked to the card. **Back to chat** returns to the current conversation. Both keep your main chat pinned.
- **Pick up where you left off.** After opening a project from the desk, use the shortcut at the top to resume it. Switching views never creates a conversation or sends a message.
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

- Only linked projects are listed. Choose other games in the original panel. Play restarts on re-entry and a candidate needs an explicit selection.
- Linked textbooks are available in other browsers and devices. Unsubmitted drafts and quiz shortcuts stay in the original browser.
- Refresh the project list to choose again after a binding or quiz changes.

## Compatibility

Requires DSH 0.3.0-rc.2, verified on that version. Project entries require a compatible provider.

## For developers

[Client entry](src/client/index.ts) · [Isolated trial and acceptance](../../scripts/workbench-m0/README.md)
