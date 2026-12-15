# @khorsheed/dsh-personal-workbench

English | [中文](README.md)

Open a textbook from Personal Workbench and pick up an unfinished quiz.

When you study several subjects, the book title may be easier to remember than the conversation. Search by project or book and choose **Resume quiz**. The original conversation and Library panel reopen together.

<img src="https://raw.githubusercontent.com/Khorsheed/dsh-basic/main/docs/screenshots/personal-workbench.png" width="640" alt="Two physics projects in Personal Workbench, one with an unfinished quiz">

## What you can do

- **Find a textbook.** Search linked learning projects by project or book title.
- **Return to the conversation.** Choose **Open project** to continue with the same coach.
- **Resume a quiz.** Open a quiz once in this browser to get a shortcut back to the same paper. Library keeps the text and ink drafts.
- **Focus on your work.** On wide screens choose **Focus** to open the panel fullscreen. **Auto** follows the existing layout.
- **Go back to chat.** Use the top-right button to return without switching projects.

<img src="https://raw.githubusercontent.com/Khorsheed/dsh-basic/main/docs/screenshots/personal-workbench-phone.png" width="320" alt="Search and projects in one column at phone width">

## Install

This version is unreleased. Once published, enter `@khorsheed/dsh-personal-workbench` in Plugins → Add plugin and install it.

With a compatible Library, link a project or textbook in a learning conversation. Open Personal Workbench from the desktop sidebar or the top of the conversation list in a compatible Mobile version.

## Known limits

- This version supports learning. If you have no suitable conversation, open Library in learning mode and link a textbook first.
- Linked textbooks are available in other browsers and devices. Unsubmitted drafts and quiz shortcuts stay in the original browser.
- Refresh the project list to choose again after a binding or quiz changes.

## Compatibility

Requires DSH 0.3.0-rc.2, verified on that version. Project entries require a compatible provider.

## For developers

[Client entry](src/client/index.ts) · [Isolated trial and acceptance](../../scripts/workbench-m0/README.md)
