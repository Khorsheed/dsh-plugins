/** Separate from every project preset. Titles and prior browser pins are not identities. */
export const PERSONAL = 'dsh-personal'
export const PERSON_NAME = 'Personal Agent'

export const DELEGATE = 'personal_delegate'
export const assignmentPrefix = 'workbench-assign/'
export const newTaskPrefix = 'new:'

export function taskPreset(id: string) {
  return id !== PERSONAL && /^dsh-[a-z0-9][a-z0-9-]{0,79}$/.test(id)
}

/** Bind an explicit send to one session independently of model output. */
export function assignmentRequest(target: string, nonce: string) {
  return assignmentPrefix + encodeURIComponent(target) + '/' + nonce
}
