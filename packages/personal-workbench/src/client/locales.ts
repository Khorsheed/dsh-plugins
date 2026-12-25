export const NS = 'personalWorkbench'
export const zh = {
  findResult: '查看成果', openResult: '打开',
  returnDesk: '返回桌面', tools: '协作与设备', firstOpen: '首次打开将关联后台会话，不会发送消息', rooms: '协作间', team: '团队', devices: '协作设备',
  prev: '上一页', next: '下一页', noRooms: '这页对话中没有协作间', pageHint: '按对话名称搜索，每页检查以下范围的对话',
  chooseMode: '选择执行模式', newTask: '新建任务', separate: '将在宿主新建独立会话，不绑定已有项目',
  assign: '交办', heading: '[交办]', sendTask: '确认交办', target: '执行会话', cancel: '取消', tasks: '任务',
  taskHint: '写下要交办的任务…', privacy: '个人助理将原文转交任务，可能消耗两边的模型额度。首次联系可能还需允许。',
  accepted: '已提交给个人助理，派发结果请看对话。', invalid: '项目关联已变化或暂不可用，请重新打开项目。', unknown: '提交状态不明，请查看对话后再决定是否重试。',
  noTasks: '还没有跨会话任务。', refreshTasks: '刷新任务', taskError: '暂时无法读取任务。', goTask: '查看执行对话',
  queued: '排队中', running: '执行中', asking: '需要回复', replied: '已回复', taskFailed: '执行失败',
  talk: '和我聊聊', agentHint: '一段持续的个人对话，切换项目时也能接着聊。', projectChat: '项目对话',
  fullChat: '完整对话', closeChat: '收起个人助理', ask: '问助理', quote: '重新引用', removeQuote: '移除引用',
  agentError: '暂时无法打开个人助理，请收起后重试。', multiple: '有多个个人助理会话，请在聊天列表中归档多余的会话。',
  projectLabel: '工作台', draftError: '未添加引用，请检查项目或先移除草稿中的旧引用。',
  resume: '继续上次的工作', desk: '个人桌面',
  all: '全部', modes: '工作台类型', discussion: '关联对话',
  title: '个人工作台', back: '回到对话', refresh: '刷新项目',
  empty: '还没有可继续的项目', hint: '在对应模式的对话中绑定项目，再回来刷新。',
  failed: '暂时无法读取项目', unavailable: '这个位置已不可用，请刷新项目后重试。', retry: '重试',
  loading: '正在读取项目…', opening: '正在打开…', search: '搜索项目', noMatch: '没有找到匹配的项目',
  noProvider: '安装支持工作台的插件后，就可以在这里继续项目。',
}
export const en: Record<keyof typeof zh, string> = {
  findResult: 'Show result', openResult: 'Open',
  returnDesk: 'Back to desk', tools: 'Collaboration and devices', firstOpen: 'Opening creates a background chat without sending a message', rooms: 'Rooms', team: 'Team', devices: 'Connected devices',
  prev: 'Previous', next: 'Next', noRooms: 'No rooms on this page', pageHint: 'Search by chat title. Checking conversations',
  chooseMode: 'Choose a mode', newTask: 'New task', separate: 'Start a separate host session with no project binding',
  assign: 'Delegate', heading: '[Delegate]', sendTask: 'Confirm task', target: 'Target chat', cancel: 'Cancel', tasks: 'Tasks',
  taskHint: 'What should the agent do?', privacy: 'Your assistant forwards this task verbatim. Both chats can use model quota. First contact may require approval.',
  accepted: 'Submitted to your assistant. Check the chat for delivery.', invalid: 'Project link changed or unavailable. Reopen the project.', unknown: 'Submission uncertain. Check the chat before retrying.',
  noTasks: 'No cross-session tasks yet.', refreshTasks: 'Refresh tasks', taskError: 'Could not load tasks.', goTask: 'Open execution chat',
  queued: 'Queued', running: 'Running', asking: 'Needs a reply', replied: 'Replied', taskFailed: 'Failed',
  talk: 'Open chat', agentHint: 'One ongoing personal conversation across projects.', projectChat: 'Project chat',
  fullChat: 'Full chat', closeChat: 'Close personal assistant', ask: 'Ask assistant', quote: 'Add reference again', removeQuote: 'Remove reference',
  agentError: 'Could not open Personal Agent. Close it and try again.', multiple: 'Multiple personal chats found. Archive the extras in the chat list.',
  projectLabel: 'Workbench', draftError: 'Check the project or remove the old draft reference before retrying.',
  resume: 'Pick up where you left off', desk: 'Personal desk',
  all: 'All', modes: 'Workbenches', discussion: 'Linked conversation',
  title: 'Personal Workbench', back: 'Back to chat', refresh: 'Refresh projects',
  empty: 'No linked projects yet', hint: 'Link a project in its conversation, then refresh this page.',
  failed: 'Could not load projects', unavailable: 'This destination is unavailable. Refresh your projects and try again.', retry: 'Retry',
  loading: 'Loading projects…', opening: 'Opening…', search: 'Find a project', noMatch: 'No matching projects',
  noProvider: 'Install a plugin that contributes projects to your workbench.',
}
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    personalWorkbench: keyof typeof zh
  }
}
