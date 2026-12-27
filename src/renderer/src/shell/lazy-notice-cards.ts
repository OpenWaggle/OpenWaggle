/**
 * The floating notices' cards in one chunk, loaded once a notice shows. A healthy window shows none,
 * and they share `FloatingNoticeCard`, which three imports of their own would split into a fourth
 * chunk.
 */
export { DesktopNativeAdmissionNotice } from './DesktopNativeAdmissionNotice'
export { FloatingNoticeCard } from './FloatingNoticeCard'
export { StaleSessionHostCard } from './StaleSessionHostCard'
