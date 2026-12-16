import {withCurrentAuthor} from './wall-sync.js';
import {openWallPdf, renderWallPdfPage} from './wall-pdf.js';
import {isWallImage,UPLOAD_EXTENSIONS} from './wall-upload-format.js';

function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function appendImage(context,content) {
  const image=node('img','comment-image');
  const original=node('a','comment-image-download','Download image');
  image.src='/api/files/'+encodeURIComponent(content.fileId);
  image.alt=content.name || 'Uploaded image';
  image.decoding='async';
  original.href=image.src;
  original.download=content.name || 'wall-image.'+UPLOAD_EXTENSIONS[content.mediaType];
  context.append(image,original);
}

function appendPdfReader(context,content) {
  const url = '/api/files/'+encodeURIComponent(content.fileId);
  const toggle = node('button','comment-pdf','Open PDF');
  const reader = node('section','comment-reader');
  const frame = node('div','comment-pdf-page');
  const status = node('span','comment-pdf-status');
  const previous = node('button','','Previous'), next = node('button','','Next');
  const original = node('a','','Download PDF');
  const nav = node('div','comment-reader-tools');
  original.href = url;
  original.download = content.name || 'wall-post.pdf';
  for (const button of [toggle,previous,next]) button.type = 'button';
  reader.setAttribute('aria-label',content.name || 'PDF');
  status.setAttribute('role','status');
  nav.append(previous,status,next,original);
  reader.append(frame,nav);
  context.append(toggle,reader);
  let task, doc, page = 1, generation = 0;
  function hide() {
    generation++;
    if (task) void task.destroy().catch(()=>{});
    task = doc = null;
    page = 1;
    frame.replaceChildren();
    reader.hidden = true;
    toggle.textContent = 'Open PDF';
    toggle.setAttribute('aria-expanded','false');
  }
  async function showPage(number,id) {
    previous.disabled = next.disabled = true;
    status.textContent = 'Loading page…';
    try {
      const {canvas} = await renderWallPdfPage(doc,number);
      if (generation !== id) return;
      page = number;
      canvas.setAttribute('role','img');
      canvas.setAttribute('aria-label',(content.name || 'PDF')+', page '+page);
      frame.replaceChildren(canvas);
      status.textContent = page+' / '+doc.numPages;
    } catch {
      if (generation === id) status.textContent = 'Could not display this page.';
    } finally {
      if (generation === id) {
        previous.disabled = page === 1;
        next.disabled = page === doc.numPages;
      }
    }
  }
  toggle.onclick = async () => {
    if (!reader.hidden) { hide(); return; }
    reader.hidden = false;
    toggle.textContent = 'Close PDF';
    toggle.setAttribute('aria-expanded','true');
    previous.hidden = next.hidden = true;
    status.textContent = 'Opening PDF…';
    const id = ++generation;
    try {
      const loading = await openWallPdf(url);
      if (generation !== id) { await loading.destroy(); return; }
      task = loading;
      const opened = await task.promise;
      if (generation !== id) return;
      doc = opened;
      previous.hidden = next.hidden = doc.numPages === 1;
      await showPage(1,id);
    } catch {
      if (generation === id) status.textContent = 'Could not display this PDF.';
    }
  };
  previous.onclick = ()=>showPage(page-1,generation);
  next.onclick = ()=>showPage(page+1,generation);
  hide();
  return hide;
}

export function createCommentUI({dialog, api, getUser, signIn, onRemoved = () => {}, onSeen = () => {}, onPostAuthor = () => {}}) {
  dialog.innerHTML = '<header><h2 id="comment-title">Comments</h2><button type="button" class="comment-close" aria-label="Close">×</button></header>'+
    '<div class="comment-context"></div><div class="comment-scroll"><button type="button" class="comment-earlier" hidden>Earlier comments</button><ol class="comment-list"></ol>'+
    '<p class="comment-read-state" role="status"></p><button type="button" class="comment-more" hidden>Load more</button></div>'+
    '<form class="comment-form"><label for="comment-entry">Your comment</label><textarea id="comment-entry" rows="2"></textarea>'+
    '<div><span class="comment-send-state" role="status"></span><button class="comment-send" type="submit">Post comment</button></div></form>'+
    '<button type="button" class="comment-signin">Sign in to comment</button>'+
    '<section class="comment-moderation" hidden><button type="button" class="comment-delete">Delete post</button>'+
    '<div class="comment-delete-review" hidden><p></p><div><button type="button" class="comment-keep">Keep post</button>'+
    '<button type="button" class="moderation-danger comment-confirm-delete">Delete post</button></div></div>'+
    '<span class="comment-delete-state" role="status"></span></section>';
  const select = name => dialog.querySelector(name);
  const context = select('.comment-context'), list = select('.comment-list');
  const readState = select('.comment-read-state'), more = select('.comment-more'), earlier = select('.comment-earlier');
  const form = select('.comment-form'), entry = select('textarea');
  const send = select('.comment-send'), sendState = select('.comment-send-state'), login = select('.comment-signin');
  const moderation = select('.comment-moderation'), review = select('.comment-delete-review');
  const remove = select('.comment-delete'), confirm = select('.comment-confirm-delete'), keep = select('.comment-keep');
  const deletionState = select('.comment-delete-state');
  let thread = null, disposePdf;
  const attempts = new Map();

  function add(items) {
    for (const item of items) {
      if (thread.items.has(item.id)) continue;
      const row = node('li');
      row.dataset.sequence = item.sequence;
      if (item.sequence===thread.focusSequence) {
        row.className='comment-target';
        row.tabIndex=-1;
      }
      const author=node('strong','comment-author',withCurrentAuthor(item,getUser()).authorName);
      thread.items.set(item.id,{authorId:item.authorId,label:author});
      const text = node('p','comment-text',item.text);
      row.append(author,text);
      const tail = list.lastElementChild;
      if (!tail || Number(tail.dataset.sequence)<item.sequence) list.append(row);
      else list.insertBefore(row,[...list.children].find(el => Number(el.dataset.sequence)>item.sequence) || null);
    }
  }

  function deletionPrompt(post) {
    const kind=post.kind==='pdf' && isWallImage(post.content.mediaType) ? 'image' : {draw:'drawing',text:'text post',pdf:'PDF'}[post.kind] || 'post';
    select('.comment-delete-review p').textContent='Delete this '+kind+' by '+post.authorName+
      '? The post and its comments will be removed from the wall.';
  }

  function updatePostAuthor(author) {
    if (!thread || !author?.id || !author.name) return;
    const previous=thread.post;
    if (previous.authorId && previous.authorId!==author.id) return;
    const post=withCurrentAuthor({...previous,authorId:author.id,authorName:author.name},getUser());
    if (previous.authorId===post.authorId && previous.authorName===post.authorName) return;
    thread.post=post;
    thread.byline.textContent=thread.kindLabel+' by '+post.authorName;
    if (!review.hidden) deletionPrompt(post);
    onPostAuthor(post);
  }

  function refreshAuthor() {
    const user=getUser();
    if (!thread || !user?.id || !user.name) return;
    if (thread.post.authorId===user.id) updatePostAuthor(user);
    for (const {authorId,label} of thread.items.values()) {
      if (authorId===user.id && label.textContent!==user.name) label.textContent=user.name;
    }
  }

  async function read(current,quiet = false,backward = false) {
    if (current !== thread || current.reading) return;
    current.reading = true;
    more.disabled = earlier.disabled = true;
    if (!quiet) readState.textContent = 'Loading comments…';
    try {
      const initial=current.focusSequence && !current.cursor && !backward;
      const cursor=backward ? 'before='+current.previous : initial ? 'from='+current.focusSequence : 'after='+current.cursor;
      const data = await api(current.path+'?'+cursor+'&limit=40&includePostAuthor=1');
      if (thread !== current) return;
      updatePostAuthor(data.postAuthor);
      const oldFirst=backward ? list.firstElementChild : null;
      const oldTop=oldFirst?.getBoundingClientRect().top;
      add(data.comments);
      if (oldFirst) select('.comment-scroll').scrollTop+=oldFirst.getBoundingClientRect().top-oldTop;
      if (initial || backward) current.previous=data.previousCursor ?? null;
      earlier.hidden=!current.previous;
      if (!backward) {
        current.cursor = data.nextCursor ?? data.comments.at(-1)?.sequence ?? current.cursor;
        current.more = data.nextCursor !== null;
      }
      if (initial) {
        const target=[...list.children].find(row=>Number(row.dataset.sequence)===current.focusSequence);
        target?.focus({preventScroll:true});
        target?.scrollIntoView?.({block:'nearest'});
      }
      if (data.comments.length && current.memberId && current.memberId===getUser()?.id)
        onSeen(current.post.id,data.comments[0].sequence,data.comments.at(-1).sequence,current.memberId);
      more.hidden = !current.more;
      more.textContent = 'Load more';
      readState.textContent = current.items.size ? '' : 'No comments yet.';
    } catch (error) {
      if (thread !== current) return;
      if (error.status === 404) {postRemoved(current.post);return;}
      readState.textContent = error.message;
      if (backward) earlier.textContent='Retry earlier comments';
      else {more.hidden = false;more.textContent = 'Retry';}
    } finally {
      current.reading = false;
      if (thread === current) more.disabled = earlier.disabled = false;
    }
  }

  function refreshAccount() {
    if (!thread) return;
    const memberId = getUser()?.id;
    const focusEntry = !thread.memberId && memberId && document.activeElement === login;
    if (!thread.memberId && memberId) {
      thread.memberId = memberId;
      thread.key = memberId+'/'+thread.post.id;
    }
    const signedIn = !!memberId && memberId === thread.memberId;
    moderation.hidden = !signedIn || getUser()?.isAdmin !== true;
    if (moderation.hidden) {review.hidden = true;remove.hidden = false;}
    const pending = attempts.get(thread.key)?.pending === true;
    form.hidden = !signedIn;
    login.hidden = signedIn;
    entry.readOnly = pending;
    send.disabled = !signedIn || pending || !entry.value.trim();
    if (focusEntry) entry.focus({preventScroll:true});
  }
  function open(post,trigger,focusSequence=null) {
    const user=getUser(),memberId=user?.id;
    post=withCurrentAuthor(post,user);
    const key = memberId ? memberId+'/'+post.id : '';
    thread = {post,trigger,key,memberId,path:'posts/'+encodeURIComponent(post.id)+'/comments',items:new Map(),
      cursor:0,previous:null,focusSequence,more:false,reading:false};
    disposePdf?.();
    disposePdf = null;
    context.replaceChildren();
    const image=post.kind==='pdf' && isWallImage(post.content.mediaType);
    const kind = image ? 'Image' : {draw:'Drawing',text:'Text',pdf:'PDF'}[post.kind];
    thread.kindLabel=kind;
    thread.byline=node('span','comment-byline',kind+' by '+post.authorName);
    context.append(thread.byline);
    if (post.kind === 'text') context.append(node('p','comment-excerpt',post.content.text));
    if (image) appendImage(context,post.content);
    else if (post.kind === 'pdf') disposePdf = appendPdfReader(context,post.content);
    list.replaceChildren();
    const attempt = attempts.get(key);
    entry.value = attempt?.text || '';
    sendState.textContent = attempt?.pending ? 'Posting…' : (attempt?.error || '');
    more.hidden = earlier.hidden = true;earlier.textContent='Earlier comments';
    review.hidden = true;
    remove.hidden = false;
    confirm.disabled = false;
    keep.disabled = false;
    deletionState.textContent = '';
    refreshAccount();
    if (!dialog.open) dialog.showModal();
    select('.comment-scroll').scrollTop = 0;
    void read(thread);
  }
  function close(focus = true) {
    const previous = thread;
    if (!previous) return;
    thread = null;
    disposePdf?.();
    disposePdf = null;
    dialog.close();
    if (focus && previous.trigger?.isConnected) previous.trigger.focus({preventScroll:true});
  }
  function removePost(id) {
    for (const key of attempts.keys()) if (key.endsWith('/'+id)) attempts.delete(key);
    if (thread?.post.id === id) close(false);
  }
  function postRemoved(post) {
    removePost(post.id);
    onRemoved(post.id,post.board);
  }
  function canRemove(current) {
    const user = getUser();
    return current && user?.isAdmin === true && current.memberId === user.id;
  }
  remove.onclick = () => {
    if (!canRemove(thread)) return;
    deletionPrompt(thread.post);
    review.hidden = false;
    remove.hidden = true;
    deletionState.textContent = '';
    keep.focus({preventScroll:true});
  };
  keep.onclick = () => {
    if (keep.disabled) return;
    review.hidden = true;
    remove.hidden = false;
    deletionState.textContent = '';
    remove.focus({preventScroll:true});
  };
  confirm.onclick = async () => {
    const current = thread;
    if (review.hidden || confirm.disabled || !canRemove(current)) return;
    confirm.disabled = keep.disabled = true;
    deletionState.textContent = 'Deleting…';
    try {
      await api('owner/remove-post',{postId:current.post.id,expectedMemberId:current.memberId});
      postRemoved(current.post);
    } catch (error) {
      if (error.status === 404) {postRemoved(current.post);return;}
      if (thread !== current) return;
      deletionState.textContent = error.message;
      confirm.disabled = keep.disabled = false;
    }
  };
  select('.comment-close').onclick = () => close();
  dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
  dialog.addEventListener('click',event=>{
    if (event.target!==dialog) return;
    const rect=dialog.getBoundingClientRect();
    if (event.clientX<rect.left || event.clientX>rect.right || event.clientY<rect.top || event.clientY>rect.bottom) close();
  });
  login.onclick = () => {
    if (!thread) return;
    const {post,trigger} = thread;
    close(false);
    signIn(post,trigger);
  };
  earlier.onclick = () => {if (thread?.previous) void read(thread,false,true);};
  more.onclick = () => {if (thread) void read(thread);};
  entry.addEventListener('input',refreshAccount);
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const current = thread, text = entry.value.trim();
    if (!current?.memberId || current.memberId !== getUser()?.id || !text) return;
    const key = current.key;
    const prev = attempts.get(key);
    if (prev?.pending) return;
    const attempt = prev?.text === text ? prev : {text,requestId:crypto.randomUUID()};
    attempt.pending = true;
    attempt.error = '';
    attempts.set(key,attempt);
    refreshAccount();
    sendState.textContent = 'Posting…';
    try {
      const {comment} = await api(current.path,{text,requestId:attempt.requestId,expectedMemberId:current.memberId});
      if (attempts.get(key) !== attempt) return;
      attempts.delete(key);
      if (thread?.key !== key) return;
      add([comment]);
      entry.value = '';
      readState.textContent = '';
      sendState.textContent = 'Posted.';
      const scroller = select('.comment-scroll');
      scroller.scrollTop = scroller.scrollHeight;
    } catch (error) {
      if (error.status === 404) {postRemoved(current.post);return;}
      attempt.error = error.message;
      if (thread?.key === key && attempts.get(key) === attempt) sendState.textContent = attempt.error;
    } finally {
      attempt.pending = false;
      if (thread?.key === key) refreshAccount();
    }
  });
  return {
    open, close, refreshAccount, refreshAuthor, removePost,
    sync() { if (thread && !thread.more && !thread.reading) void read(thread,true); },
    resetAccount() {
      attempts.clear();
      if (thread) close();
      entry.value = '';
      entry.readOnly = false;
    }
  };
}
