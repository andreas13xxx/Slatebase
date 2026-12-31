// ─── Link Index Module ───────────────────────────────────────────────────────
// Barrel export for the link-index module.

// Graph data models, wikilink parsing types, and the ILinkIndex interface
export type {
  ILinkIndex,
  GraphNode,
  GraphEdge,
  GraphData,
  GraphNodeType,
  GraphEdgeType,
  GraphQueryOptions,
  GraphMeta,
  BacklinksResponse,
  ParsedWikilink,
  PropertyFilter,
  PropertyFilterOperator,
  BaseQueryOperator,
  BaseQueryCondition,
  BaseQueryAnd,
  BaseQueryOr,
  BaseQueryNode,
  BaseQuerySort,
  BaseQuerySpec,
  BaseQueryRow,
  BaseQueryResult,
} from './types.js'

// Link migration types
export type {
  ILinkMigrationService,
  LinkMigrationResult,
  LinkMigrationFileResult,
  LinkMigrationFailure,
} from './link-migration-service.js'

// Wikilink parser utility
export { extractWikilinks } from './wikilink-parser.js'

// Tag extraction utility
export { extractTags, scanTagOccurrences } from './tag-extractor.js'
export type { TagOccurrence } from './tag-extractor.js'

// Tag renaming
export { renameTagInContent, isValidTagName } from './tag-rename.js'
export { TagRenameService } from './tag-rename-service.js'
export type { ITagRenameService, TagRenameResult, TagRenameFileResult, TagRenameFailure, TagRenameDependencies } from './tag-rename-service.js'

// Property extraction utility
export { extractProperties } from './property-extractor.js'

// Canvas file-reference extraction utility
export { extractCanvasFileRefs } from './canvas-parser.js'

// Link index service implementation
export { LinkIndexService, normalizeLinkPath, extractFrontmatterTags } from './link-index-service.js'

// Lazy-loading, LRU-bounded cache of per-vault LinkIndexService instances
export { LinkIndexCache, DEFAULT_LINK_INDEX_MAX_LOADED } from './link-index-cache.js'
export type { LinkIndexCacheDependencies } from './link-index-cache.js'

// Link match resolution (used by link migration to resolve bare-name wikilinks)
export { resolveWikilinkTargetOnTree } from './link-match-resolver.js'

// Link migration service implementation
export { SEARCH_NOTICE_PATH, mergeMigrationFailures, LinkMigrationService, computeAffectedFilePairs, rewriteWikilinksInContent } from './link-migration-service.js'
