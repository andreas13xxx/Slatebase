/**
 * RealtimeProvider component — routes incoming SSE events to appropriate
 * state handlers (Chat, App, Presence, Toast) and manages polling toggle
 * based on connection status.
 */

import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { translateNow } from '../i18n'
import React from 'react'
import { RealtimeProvider as RealtimeStateProvider, useRealtimeContext } from '../state/realtimeContext'
import { useEventSource, type SseEventData } from '../state/useEventSource'
import { dispatchPresenceChange, getOnlineUserIds } from '../state/realtimePresenceBridge'
import { dispatchCallSignal, type IncomingCallSignal } from '../state/callBridge'
import { dispatchWhatsAppUpdate } from '../state/whatsappBridge'
import { showToast } from './ToastNotification'
import type { ConnectionStatus } from '../state/realtimeState'
import { warnOnce } from '../plugins/compat/log'
import { CLIENT_ID } from '../api'
import { AuthContext } from '../state/authContext'

/** Callback props for communicating with other providers. */
export interface RealtimeEventHandlers {
  /** Called when a chat:message event is received for the active conversation. */
  onChatMessage?: (data: Record<string, unknown>) => void
  /** Called when a chat:unread event is received with the new total. */
  onChatUnread?: (totalUnread: number) => void
  /** Called when a vault:change event is received. */
  onVaultChange?: (vaultId: string, data?: Record<string, unknown>) => void
  /** Called when a vault:renamed event is received. */
  onVaultRenamed?: (vaultId: string, name: string) => void
  /** Called when a plugin-settings:change event is received. */
  onPluginSettingsChange?: (vaultId: string, pluginId: string) => void
  /**
   * Called when this user changed a preference on another device.
   * `scope` names the bucket ('uiSettings', 'vaultSettings',
   * 'favorites', 'recentFiles'); `vaultId` is set for 'vaultSettings' only.
   * Events originating from this tab are filtered out before this fires.
   */
  onPreferencesChange?: (scope: string, vaultId?: string) => void
  /** Called when a presence:update event is received. */
  onPresenceUpdate?: (userId: string, username: string, status: string) => void
  /** Called when a presence:init event is received with the initial online users list. */
  onPresenceInit?: (onlineUsers: Array<{ userId: string; username: string }>) => void
  /** Called when transitioning from disconnected to connected (full refresh needed). */
  onReconnect?: () => void
}

/** Props for the RealtimeProvider component. */
export interface RealtimeProviderProps {
  children: React.ReactNode
  /** Whether the SSE connection should be active (the user is authenticated). */
  enabled: boolean
  /** Event handler callbacks for integration with other providers. */
  handlers?: RealtimeEventHandlers
  /** Set of message IDs already in chat state (for deduplication). */
  knownMessageIds?: Set<string>
  /** Current conversation ID (for routing chat:message events). */
  currentConversationId?: string | null
  /** Fetches a short-lived SSE ticket. See {@link UseEventSourceOptions.getTicket}. */
  getTicket: () => Promise<{ ticket: string }>
}

/** Call signals older than this are dropped (replayed after a reconnect). */
const CALL_SIGNAL_MAX_AGE_MS = 30_000

/**
 * Inner component that uses the realtime context and manages the EventSource connection.
 * Separated so it can access useRealtimeContext() inside the provider.
 */
function RealtimeInner({
  enabled,
  handlers,
  knownMessageIds,
  currentConversationId,
  getTicket,
}: Omit<RealtimeProviderProps, 'children'>) {
  const { state, dispatch } = useRealtimeContext()
  const previousStatusRef = useRef<ConnectionStatus>(state.connectionStatus)
  const handlersRef = useRef(handlers)
  const knownMessageIdsRef = useRef(knownMessageIds)
  const currentConversationIdRef = useRef(currentConversationId)
  // Optional context: tests render this component without an AuthProvider.
  const currentUserIdRef = useRef<string | undefined>(useContext(AuthContext)?.authState.user?.userId)

  // Keep refs up to date without causing re-renders
  useEffect(() => {
    handlersRef.current = handlers
  }, [handlers])

  useEffect(() => {
    knownMessageIdsRef.current = knownMessageIds
  }, [knownMessageIds])

  useEffect(() => {
    currentConversationIdRef.current = currentConversationId
  }, [currentConversationId])

  const authUserId = useContext(AuthContext)?.authState.user?.userId
  useEffect(() => {
    currentUserIdRef.current = authUserId
  }, [authUserId])

  // Local presence map state
  const [, setPresenceMap] = useState<Map<string, { username: string; status: string }>>(new Map())

  /** Route incoming SSE events to the appropriate handler. */
  const handleEvent = useCallback((eventType: string, data: SseEventData) => {
    const payload = data.payload

    switch (eventType) {
      case 'chat:message': {
        const messageId = payload.messageId as string | undefined
        // Deduplication: skip if messageId already in state
        if (messageId && knownMessageIdsRef.current?.has(messageId)) {
          return
        }
        handlersRef.current?.onChatMessage?.(payload)
        break
      }

      case 'call:signal': {
        // After a reconnect the server replays missed events with their ORIGINAL
        // timestamp. A call signal that old belongs to a call long over -- showing it
        // would ring for someone who has already hung up.
        const age = Date.now() - Date.parse(data.timestamp)
        if (Number.isFinite(age) && age > CALL_SIGNAL_MAX_AGE_MS) break
        const signal = payload as unknown as Partial<IncomingCallSignal>
        if (
          typeof signal.conversationId === 'string' && typeof signal.callId === 'string' &&
          typeof signal.kind === 'string' && typeof signal.from === 'string'
        ) {
          dispatchCallSignal(signal as IncomingCallSignal)
        }
        break
      }

      case 'chat:unread': {
        const totalUnread = payload.totalUnread as number | undefined
        if (totalUnread !== undefined) {
          handlersRef.current?.onChatUnread?.(totalUnread)
        }
        break
      }

      case 'presence:update': {
        const userId = payload.userId as string | undefined
        const username = payload.username as string | undefined
        const status = payload.status as string | undefined
        if (userId && username && status) {
          setPresenceMap((prev) => {
            const next = new Map(prev)
            if (status === 'offline') {
              next.delete(userId)
            } else {
              next.set(userId, { username, status })
            }
            return next
          })
          // Dispatch updated online user IDs via bridge
          const currentIds = getOnlineUserIds()
          if (status === 'offline') {
            const updated = new Set(currentIds)
            updated.delete(userId)
            dispatchPresenceChange(updated)
          } else {
            const updated = new Set(currentIds)
            updated.add(userId)
            dispatchPresenceChange(updated)
          }
          handlersRef.current?.onPresenceUpdate?.(userId, username, status)
        }
        break
      }

      case 'presence:init': {
        const onlineUsers = payload.onlineUsers as Array<{ userId: string; username: string }> | undefined
        if (Array.isArray(onlineUsers)) {
          setPresenceMap(() => {
            const next = new Map<string, { username: string; status: string }>()
            for (const user of onlineUsers) {
              next.set(user.userId, { username: user.username, status: 'online' })
            }
            return next
          })
          dispatchPresenceChange(new Set(onlineUsers.map(u => u.userId)))
          handlersRef.current?.onPresenceInit?.(onlineUsers)
        }
        break
      }

      case 'vault:change': {
        // The window that made the write already holds the result (and patched its own tree);
        // every other window, also one of the same user, reacts.
        if (payload.originId === CLIENT_ID) break
        const vaultId = payload.vaultId as string | undefined
        if (vaultId) {
          handlersRef.current?.onVaultChange?.(vaultId, payload)
        }
        // Show toast notification for vault changes by other users (not for the user's own other window:
        // every autosave there would raise one)
        const vaultUsername = payload.username as string | undefined
        const vaultPath = payload.path as string | undefined
        if (vaultUsername && vaultPath && payload.userId !== currentUserIdRef.current) {
          const fileName = vaultPath.length > 50
            ? vaultPath.slice(0, 50) + '\u2026'
            : vaultPath
          showToast('info', translateNow('commonUi.c_fileChangedBy', { user: vaultUsername, file: fileName }))
        }
        break
      }

      case 'vault:renamed': {
        const vaultId = payload.vaultId as string | undefined
        const name = payload.name as string | undefined
        if (vaultId && name) {
          handlersRef.current?.onVaultRenamed?.(vaultId, name)
        }
        break
      }

      case 'plugin-settings:change': {
        const vaultId = payload.vaultId as string | undefined
        const pluginId = payload.pluginId as string | undefined
        if (vaultId && pluginId) {
          handlersRef.current?.onPluginSettingsChange?.(vaultId, pluginId)
        }
        break
      }

      case 'whatsapp:update': {
        const kind = payload.kind
        if (kind === 'message' || kind === 'status' || kind === 'avatar') {
          const chatId = payload.chatId
          dispatchWhatsAppUpdate(typeof chatId === 'string' ? { kind, chatId } : { kind })
        }
        break
      }

      case 'preferences:change': {
        // This user changed a preference somewhere. The tab that made the
        // change is named in `originId` and already holds the new value, so it
        // skips its own echo rather than re-fetching what it just sent.
        const originId = payload.originId as string | null | undefined
        if (originId === CLIENT_ID) break

        const scope = payload.scope as string | undefined
        if (scope === undefined) break

        handlersRef.current?.onPreferencesChange?.(
          scope,
          payload.vaultId as string | undefined,
        )
        break
      }

      case 'notification:toast': {
        const variant = payload.variant as 'info' | 'success' | 'warning' | 'error' | undefined
        const message = payload.message as string | undefined
        if (variant && message) {
          showToast(variant, message)
        }
        break
      }

      case 'server:shutdown': {
        showToast('warning', translateNow('commonUi.c_serverShutdown'))
        break
      }

      default:
        // Unknown event type — log and skip
        warnOnce(`RealtimeProvider.unknownEvent::${eventType}`, '[RealtimeProvider] Unknown event type:', eventType)
        break
    }
  }, [])

  // Connect the EventSource hook
  useEventSource({
    enabled,
    dispatch,
    onEvent: handleEvent,
    getTicket,
  })

  // Track connection status transitions for reconnect refresh
  useEffect(() => {
    const prevStatus = previousStatusRef.current
    const currentStatus = state.connectionStatus
    previousStatusRef.current = currentStatus

    if (prevStatus === currentStatus) return

    // On reconnect from disconnected → connected: trigger full refresh
    if (currentStatus === 'connected' && prevStatus === 'disconnected') {
      handlersRef.current?.onReconnect?.()
    }
  }, [state.connectionStatus])

  return null
}

/**
 * RealtimeProvider wraps children with SSE connection management
 * and event routing. Place inside AuthProvider.
 *
 * Event routing:
 * - chat:message → onChatMessage callback
 * - chat:unread → onChatUnread callback
 * - presence:update / presence:init → local presence map + callbacks
 * - vault:change → onVaultChange callback + toast
 * - plugin-settings:change → onPluginSettingsChange callback
 * - sync:conflict → toast notification
 * - notification:toast → toast notification
 * - server:shutdown → warning toast
 */
export function RealtimeProviderComponent({
  children,
  enabled,
  handlers,
  knownMessageIds,
  currentConversationId,
  getTicket,
}: RealtimeProviderProps) {
  return React.createElement(
    RealtimeStateProvider,
    null,
    React.createElement(RealtimeInner, {
      enabled,
      handlers,
      knownMessageIds,
      currentConversationId,
      getTicket,
    }),
    children,
  )
}

export { RealtimeProviderComponent as RealtimeProvider }
