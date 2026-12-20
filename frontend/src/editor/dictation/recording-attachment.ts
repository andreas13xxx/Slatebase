/**
 * Shared helpers for saving a finished microphone recording as a vault attachment.
 * Used by the dictation controller and the audio recorder, so both write into the
 * same folder with the same upload path (and so the same side effects: link index,
 * activity, `vault:change`).
 */
import { resolveAttachmentTargetDir } from '../../utils/internalLink'
import { getAppConfigValue } from '../../state/vaultAppConfigStore'
import type { IApiClient } from '../../api'

const AUDIO_EXTENSION_BY_TYPE: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
}

/** Maps a recording content type to a file extension for the attachment. */
export function extensionForContentType(contentType: string): string {
  const base = contentType.split(';')[0]?.trim() ?? ''
  return AUDIO_EXTENSION_BY_TYPE[base] ?? 'webm'
}

/**
 * Uploads a recording to the vault's attachment folder.
 *
 * @returns The file name the server stored it under (it may differ from `name` on a conflict)
 */
export async function uploadRecordingAttachment(
  apiClient: IApiClient,
  vaultId: string,
  blob: Blob,
  contentType: string,
  name: string,
): Promise<string> {
  // No note is involved here, so a path relative to the note resolves against the vault root.
  const attachmentsDir = resolveAttachmentTargetDir(getAppConfigValue('attachmentFolderPath'), '')
  const file = new File([blob], name, { type: contentType })
  const { uploaded } = await apiClient.uploadFiles(vaultId, [file], attachmentsDir)
  return uploaded[0]?.fileName ?? name
}
