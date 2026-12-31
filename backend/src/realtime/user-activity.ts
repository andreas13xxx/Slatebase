import type { IUserRepository } from '../user/index.js'

/**
 * Builds the `isUserActive` check of the ConnectionManager.
 * `findById` answers null for a missing file AND for one it could not read (EPERM, EBUSY, broken
 * JSON), so a null alone never proves the account is gone. Only a suspended record, or a null
 * together with a file that provably does not exist, ends the stream.
 *
 * @param userRepository - Source of the user records.
 * @param fileMissing - True only when the user's file is provably absent (ENOENT).
 */
export function createUserActivityCheck(
  userRepository: Pick<IUserRepository, 'findById'>,
  fileMissing: (userId: string) => Promise<boolean>,
): (userId: string) => Promise<boolean> {
  return async (userId: string): Promise<boolean> => {
    const user = await userRepository.findById(userId)
    if (user !== null) {
      return !user.suspended
    }
    return !(await fileMissing(userId))
  }
}
