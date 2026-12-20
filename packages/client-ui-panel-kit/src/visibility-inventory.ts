// Each consumer bundles this file independently. Share only the pending read,
// scoped to the Cordis application and the current connection generation.
const key = Symbol.for('@khorsheed/dsh/visibility-inventory/v1')
type Pending = { generation: unknown; read: Promise<unknown> }
const realm = globalThis as typeof globalThis & { [key]?: WeakMap<object, Pending> }

export function readVisibilityInventory<T>(ctx: object, inventory: { list(): Promise<T> }): Promise<T> {
  // Public Context.root symbol. Older clients without it retain independent probes.
  const root: unknown = Reflect.get(ctx, Symbol.for('cordis.root'))
  if (!root || typeof root !== 'object') return inventory.list()
  const connection = (ctx as { get?(key: 'connection'): { generation?: { getSnapshot(): unknown } } | undefined }).get?.('connection')
  const generation = connection?.generation?.getSnapshot()
  const requests = realm[key] ??= new WeakMap()
  const current = requests.get(root)
  if (current && current.generation === generation) return current.read as Promise<T>
  const read = inventory.list()
  const clear = () => {
    if (requests.get(root)?.read === read) requests.delete(root)
  }
  void read.then(clear, clear)
  requests.set(root, { generation, read })
  return read
}
