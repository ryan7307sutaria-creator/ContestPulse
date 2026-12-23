import { createHash, randomInt } from 'node:crypto'

import { createClient } from './api-core.mjs'
export { FeedError, attempts, snapshot } from './api-core.mjs'

// Only the friend-list method ever receives credentials.
export function friendQuery({ key, secret }, time = Math.floor(Date.now()/1000), nonce = String(randomInt(100000, 1000000))) {
  const query = new URLSearchParams({apiKey:key, onlyOnline:'false', time:String(time)})
  const hash = createHash('sha512').update(nonce+'/user.friends?'+query+'#'+secret).digest('hex')
  query.set('apiSig', nonce + hash)
  return query
}

export function createApi(fetcher, spacing) {
  return createClient({fetcher, spacing, sign:friendQuery})
}
