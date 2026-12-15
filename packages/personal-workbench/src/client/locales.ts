export const NS = 'personalWorkbench'
export const zh = {
  main: '主对话', setMain: '选择主对话', change: '更换', unset: '取消固定', cancel: '取消', save: '固定',
  mainHint: '固定一段常用对话，切换项目时保持不变。', choose: '选择已有对话', chat: '进入对话',
  missing: '原主对话暂不可用，请重新选择。', storage: '浏览器无法保存此设置。', projectChat: '项目对话',
  resume: '继续上次的工作', desk: '个人桌面', untitled: '未命名对话',
  all: '全部', modes: '工作台类型', discussion: '关联对话',
  title: '个人工作台', back: '回到对话', refresh: '刷新项目', focus: '专注', dock: '自动', layout: '打开方式',
  empty: '还没有可继续的项目', hint: '在对应模式的对话中绑定项目，再回来刷新。',
  failed: '暂时无法读取项目', unavailable: '这个位置已不可用，请刷新项目后重试。', retry: '重试',
  loading: '正在读取项目…', opening: '正在打开…', search: '搜索项目', noMatch: '没有找到匹配的项目',
  noProvider: '安装支持工作台的插件后，就可以在这里继续项目。',
}
export const en: Record<keyof typeof zh, string> = {
  main: 'Main chat', setMain: 'Choose main chat', change: 'Change', unset: 'Unpin', cancel: 'Cancel', save: 'Pin',
  mainHint: 'Pin a conversation to keep it handy across projects.', choose: 'Choose an existing chat', chat: 'Open chat',
  missing: 'Your main chat is unavailable. Choose another.', storage: 'This browser could not save the setting.', projectChat: 'Project chat',
  resume: 'Pick up where you left off', desk: 'Personal desk', untitled: 'Untitled chat',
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
