export const NS = 'personalWorkbench'
export const zh = {
  all: '全部', modes: '工作台类型', discussion: '关联对话',
  title: '个人工作台', back: '回到对话', refresh: '刷新项目', focus: '专注', dock: '自动', layout: '打开方式',
  empty: '还没有可继续的项目', hint: '在对应模式的对话中绑定项目，再回来刷新。',
  failed: '暂时无法读取项目', unavailable: '这个位置已不可用，请刷新项目后重试。', retry: '重试',
  loading: '正在读取项目…', opening: '正在打开…', search: '搜索项目', noMatch: '没有找到匹配的项目',
  noProvider: '安装支持工作台的插件后，就可以在这里继续项目。',
}
export const en: Record<keyof typeof zh, string> = {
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
