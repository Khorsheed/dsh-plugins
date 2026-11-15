/** Dev-only account replacement; never bundled or installed in production. */
export function apply(ctx, config) {
  if (!['alice', 'bob'].includes(config.account) || config.relay !== 'http://127.0.0.1:4698') throw Error('Invalid loopback account fixture')
  ctx.provide('collaborationParticipantConnector', {
    async connect(invitation) {
      const url = new URL(invitation)
      if (url.origin !== config.relay) throw Error('Fixture only accepts its local Relay')
      return {
        request(path, init) {
          const destination = new URL(path, `http://${config.account}.localhost:4698`)
          if (destination.origin !== `http://${config.account}.localhost:4698`) throw Error('Fixture origin mismatch')
          // The Relay assigns the actor. Browser labels, owner cookies and RPC bodies cannot override it.
          const headers = new Headers(init.headers)
          headers.set('cookie', 'fixture_share=' + url.searchParams.get('shareId'))
          return fetch(destination, { ...init, headers, redirect: 'manual' })
        },
      }
    },
  })
}
