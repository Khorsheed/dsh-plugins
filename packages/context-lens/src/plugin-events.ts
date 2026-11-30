export function communityEventType(type: string): string {
  return type.startsWith('plugin:room/') || type.startsWith('plugin:local-agent/') || type.startsWith('plugin:canvas/')
    ? type.slice('plugin:'.length)
    : type
}

export function communityEvent<T extends { type: string; ignorable?: true }>(event: T): T {
  const type = communityEventType(event.type)
  if (type === event.type) return event
  const normalized = { ...event, type }
  delete normalized.ignorable
  return normalized
}
