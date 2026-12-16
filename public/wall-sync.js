// A wall read can be older than the profile that is already on screen.
export function withCurrentAuthor(item,member) {
  return member?.id && member.name && item.authorId===member.id && item.authorName!==member.name
    ? {...item,authorName:member.name} : item;
}

// A publish response and a wall poll can arrive in either order. Once a post
// is removed, older responses must never put it back onto this board.
export function mergeWallChanges(posts, removed, incoming, removedIds, member) {
  let changed = false;
  for (const id of removedIds) {
    removed.add(id);
    if (posts.delete(id)) changed = true;
  }
  for (const item of incoming) {
    if (removed.has(item.id)) continue;
    const post=withCurrentAuthor(item,member),cached=posts.get(post.id);
    if (cached) {
      // Published artwork is immutable. Refresh just its byline.
      if (!post.authorId || !post.authorName || (cached.authorId && post.authorId!==cached.authorId) ||
          (cached.authorId===post.authorId && cached.authorName===post.authorName)) continue;
      posts.set(post.id,{...cached,authorId:post.authorId,authorName:post.authorName});
    } else posts.set(post.id,post);
    changed=true;
  }
  return changed;
}

// Each stream has its own in-flight request and idle cadence. A reset starts
// a new wall immediately, even if the previous wall's request is still slow.
export function createPollingRead(read, maximumDelay, now = Date.now) {
  const activeDelay = 8_000;
  let pending = null;
  let started = -Infinity;
  let delay = activeDelay;

  function reset() {
    pending = null;
    started = -Infinity;
    delay = activeDelay;
  }
  function run(force = false) {
    if (pending) return pending;
    if (!force && now() - started < Math.min(delay, maximumDelay())) return Promise.resolve(false);
    started = now();
    const request = read();
    pending = request;
    function finish(changed) {
      if (pending !== request) return;
      pending = null;
      delay = changed || force ? activeDelay : Math.min(delay * 2, maximumDelay());
    }
    request.then(finish, () => finish(false));
    return request;
  }
  return { reset, run };
}
