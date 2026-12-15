export const NS = 'personalWorkbench'
export const zh = {
  talk: '和我聊聊', agentHint: '一段持续的个人对话，切换项目时也能接着聊。', projectChat: '项目对话',
  fullChat: '完整对话', closeChat: '收起个人助理', ask: '问助理', quote: '引用到输入框', removeQuote: '移除引用',
  agentError: '暂时无法打开个人助理，请收起后重试。', multiple: '有多个个人助理会话，请在聊天列表中归档多余的会话。',
  projectLabel: '当前项目名称', draftError: '暂时无法引用，请稍后重试。',
  resume: '继续上次的工作', desk: '个人桌面',
  all: '全部', modes: '工作台类型', discussion: '关联对话',
  title: '个人工作台', back: '回到对话', refresh: '刷新项目', focus: '专注', dock: '自动', layout: '打开方式',
  empty: '还没有可继续的项目', hint: '在对应模式的对话中绑定项目，再回来刷新。',
  failed: '暂时无法读取项目', unavailable: '这个位置已不可用，请刷新项目后重试。', retry: '重试',
  loading: '正在读取项目…', opening: '正在打开…', search: '搜索项目', noMatch: '没有找到匹配的项目',
  noProvider: '安装支持工作台的插件后，就可以在这里继续项目。',
}
export const en: Record<keyof typeof zh, string> = {
  talk: 'Open chat', agentHint: 'One ongoing personal conversation across projects.', projectChat: 'Project chat',
  fullChat: 'Full chat', closeChat: 'Close personal assistant', ask: 'Ask assistant', quote: 'Add to draft', removeQuote: 'Remove reference',
  agentError: 'Could not open Personal Agent. Close it and try again.', multiple: 'Multiple personal chats found. Archive the extras in the chat list.',
  projectLabel: 'Current project name', draftError: 'Could not add the reference. Please try again.',
  resume: 'Pick up where you left off', desk: 'Personal desk',
  all: 'All', modes: 'Workbenches', discussion: 'Linked conversation',
  title: 'Personal Workbench', back: 'Back to chat', refresh: 'Refresh projects', focus: 'Focus', dock: 'Auto', layout: 'Open in',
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
