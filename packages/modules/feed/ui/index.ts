/** `@rede-social/module-feed/ui` — the only surface `apps/web` may import from this module. */
export {
  type AttachmentDescriptor,
  AttachmentRow,
  type AttachmentRowProps,
} from './AttachmentRow';
export {
  CommentInput,
  type CommentInputProps,
  type ReplyTarget,
} from './CommentInput';
export {
  type CommentAuthorView,
  CommentItem,
  type CommentItemLabels,
  type CommentItemProps,
  type CommentView,
  removalOf,
} from './CommentItem';
export { CommentPanel, type CommentPanelProps } from './CommentPanel';
export { CommentSheet, type CommentSheetProps } from './CommentSheet';
export {
  type CommentAccessRefusal,
  type CommentCreateOutcome,
  type CommentDeleteOutcome,
  type CommentLikeOutcome,
  type CommentModerationLabels,
  type CommentPageOutcome,
  CommentsList,
  type CommentsListLabels,
  type CommentsListProps,
  CommentsListSkeleton,
  type CommentViewer,
  type PinnedThread,
} from './CommentsList';
export { ComposeFab, type ComposeFabProps } from './ComposeFab';
export {
  FeedCardSkeleton,
  type FeedCommentsProps,
  FeedList,
  type FeedListProps,
  FeedListSkeleton,
  type FeedPageOutcome,
  type FeedPostMenuProps,
  type PostCardOverride,
} from './FeedList';
export {
  LikeButton,
  type LikeButtonProps,
  type LikeState,
  type LikeToggle,
  useOptimisticLike,
} from './LikeButton';
export {
  LinkPreviewCard,
  type LinkPreviewCardProps,
  type LinkPreviewView,
} from './LinkPreviewCard';
export { linkify } from './linkify';
export { buildPostMeta, type CountTemplates, formatCountLabel, type PostMetaInput } from './meta';
export { PostActions, type PostActionsProps, type PostActionsShow } from './PostActions';
export { PostCaption, type PostCaptionProps } from './PostCaption';
export {
  type LikeOutcome,
  PostCard,
  type PostCardActions,
  type PostCardLabels,
  type PostCardMediaView,
  type PostCardProps,
  type PostCardView,
  type PostShareTarget,
} from './PostCard';
export { PostHeader, type PostHeaderProps } from './PostHeader';
export {
  PostMedia,
  type PostMediaImage,
  type PostMediaLabels,
  type PostMediaProps,
  type PostVideoGestures,
  usePostVideoGestures,
} from './PostMedia';
export {
  type PostDeleteVariant,
  PostMenu,
  type PostMenuLabels,
  type PostMenuProps,
  type PostMenuTarget,
} from './PostMenu';
export { ProfilePostGrid, type ProfilePostGridProps } from './ProfilePostGrid';
export {
  ProfilePostTile,
  type ProfilePostTileKind,
  type ProfilePostTileLabels,
  type ProfilePostTileProps,
  type ProfilePostTileView,
} from './ProfilePostTile';
export {
  type SharePostPayload,
  type SharePostResult,
  type SharePostSurfaces,
  sharePost,
} from './sharePost';
