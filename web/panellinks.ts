// The desktop panel and the phone panel use the same chat link and PR patterns.
export const URL_RE = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s)<>"'`\]]+)/g;
export const PR_RE = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/;
export const LOCAL_RE = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/;
