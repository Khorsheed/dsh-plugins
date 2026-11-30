import { DeepSeekAccount } from '@deepseek-ai/dsh-deepseek-account'
import type { AccountRequestCredential } from '@deepseek-ai/dsh-deepseek-account'
import { ACCOUNT_TOKEN_HEADER, resolveLaunchAccountToken } from './account-env.ts'

/**
 * Official account service scoped to a delegated launch. Model and web providers
 * keep their official authentication protocol; only token storage is replaced
 * by the parent's private launch grant. No child credential store is written.
 */
export default class DelegatedDeepSeekAccount extends DeepSeekAccount {
  private readonly revoked = new AbortController().signal

  override async resolveRequestCredential(url: string): Promise<AccountRequestCredential | undefined> {
    const token = resolveLaunchAccountToken(url)
    if (token === undefined) return undefined
    return {
      headers: { [ACCOUNT_TOKEN_HEADER]: token },
      revoked: this.revoked,
      reject: async () => {},
    }
  }
}
