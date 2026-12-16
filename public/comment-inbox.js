function el(tag,cls,text) {
  const node=document.createElement(tag);
  if (cls) node.className=cls;
  if (text!==undefined) node.textContent=text;
  return node;
}

export function createCommentInbox({dialog,trigger,badge,announcement,api,getUser,boardTitle,openThread,onCount,onAccountChange=()=>{}}) {
  const list=dialog.querySelector('.notification-list'),status=dialog.querySelector('.notification-state');
  const more=dialog.querySelector('.notification-more');
  let owner=null,view=null;
  const pendingReads=new Map();
  const date=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric'});
  function close() {
    view=null;trigger.setAttribute('aria-expanded','false');
    if (dialog.open) dialog.close();
    list.replaceChildren();status.textContent='';
  }
  function update(user) {
    const id=user?.id ?? null;
    if (owner!==id) {owner=id;close();pendingReads.clear();announcement.textContent='';}
    const count=user?.unreadComments || 0;
    const label=count+' unread comment'+(count===1?'':'s');
    trigger.hidden=!id;badge.hidden=!count;
    if (view && view.count!==count) view.dirty=true;
    if (id && count && badge.textContent!==String(Math.min(count,99))+(count>99?'+':'')) announcement.textContent=label;
    if (!count) announcement.textContent='';
    badge.textContent=count>99?'99+':String(count);
    trigger.setAttribute('aria-label','Comment inbox'+(count?', '+label:''));
  }
  function current(v) {return v===view && v.id===getUser()?.id && dialog.open;}
  function changedAccount() {
    update(null);onAccountChange();
  }
  async function choose(v,item,button) {
    if (!current(v) || v.opening) return;
    v.opening=true;button.disabled=true;status.textContent='Opening comments…';
    try {
      const result=await api('me/notifications/'+item.sequence+'/post');
      if (!current(v)) return;
      if (result.memberId!==v.id) {changedAccount();return;}
      // Keep the inbox and its place if another post is currently publishing.
      if (!openThread(result.post,item.sequence,trigger)) throw new Error('Finish posting, then open these comments.');
      close();
    } catch(error) {
      if (!current(v)) return;
      if (error.status===401) {changedAccount();return;}
      if (error.status===404) {
        v.rows.delete(item.sequence);button.parentElement.remove();v.dirty=true;
        (list.firstElementChild?.firstElementChild || dialog.querySelector('.notification-close')).focus();
      }
      status.textContent=error.message || 'Could not open these comments.';
    } finally {v.opening=false;button.disabled=false;}
  }
  function row(v,item) {
    const li=el('li'),button=el('button','notification-item'),name=el('strong','',item.authorName+' commented');
    const board=boardTitle(item.board),time=el('time','',date.format(new Date(item.createdAt)));
    time.dateTime=item.createdAt;
    button.type='button';button.dataset.unread=String(item.unread);
    button.setAttribute('aria-label',(item.unread?'Unread. ':'')+item.authorName+' commented on your post on '+board+'. '+item.excerpt);
    button.append(name,time,el('small','',board),el('p','',item.excerpt));
    button.onclick=()=>choose(v,item,button);li.append(button);
    return li;
  }
  async function load(v,older=false) {
    if (!current(v) || v.loading) return;
    v.loading=true;v.nextRefresh=Date.now()+16000;more.disabled=true;
    if (!v.rows.size) status.textContent='Loading comments…';
    const cursor=older?v.cursor:null;
    try {
      const data=await api('me/notifications'+(cursor?'?before='+cursor:''));
      if (!current(v)) return;
      if (data.memberId!==v.id) {changedAccount();return;}
      const focused=document.activeElement,scroller=list.parentElement,top=scroller.scrollTop;
      if (older || !v.rows.size || !data.items.some(item=>v.rows.has(item.sequence))) v.cursor=data.nextCursor;
      // Apply removals from the fresh page. If a busy wall gained more than a
      // whole page, continue from the new boundary so the gap remains reachable.
      if (!older) {
        const incoming=new Set(data.items.map(item=>item.sequence));
        const oldest=data.items.at(-1)?.sequence ?? 0;
        for (const [sequence,entry] of v.rows) {
          if (!incoming.has(sequence) && (data.nextCursor===null || sequence>=oldest)) {
            entry.node.remove();v.rows.delete(sequence);
          }
        }
        if (data.nextCursor===null) v.cursor=null;
      }
      let restore=null;
      for (const item of data.items) {
        const existing=v.rows.get(item.sequence);
        if (existing && existing.item.unread===item.unread && existing.item.authorName===item.authorName) continue;
        const node=row(v,item);
        if (existing) {
          if (existing.node.contains(focused)) restore=node.firstElementChild;
          existing.node.replaceWith(node);
        } else {
          const newer=[...list.children].find(child=>Number(child.dataset.sequence)<item.sequence);
          list.insertBefore(node,newer || null);
        }
        node.dataset.sequence=String(item.sequence);v.rows.set(item.sequence,{item,node});
      }
      if (restore) restore.focus({preventScroll:true});
      if (top) scroller.scrollTop=top;
      more.hidden=v.cursor===null;more.textContent='Load more';
      status.textContent=v.rows.size?'':'No comments on your posts yet.';
      v.count=getUser()?.unreadComments || 0;
    } catch(error) {
      if (current(v) && error.status===401) {changedAccount();return;}
      if (current(v)) {status.textContent=error.message || 'Could not load your notifications.';more.hidden=false;more.textContent='Retry';}
    } finally {v.loading=false;if (current(v)) more.disabled=false;}
  }
  function open() {
    if (!getUser()?.id) return;
    if (view) close();
    const v=view={id:getUser().id,rows:new Map(),cursor:null,loading:false,count:getUser().unreadComments || 0,dirty:false};
    status.textContent='';more.hidden=true;dialog.showModal();trigger.setAttribute('aria-expanded','true');void load(v);
  }
  async function flushRead(key,range) {
    if (range.busy || range.id!==getUser()?.id) return;
    range.busy=true;
    try {
      const result=await api('me/notifications/read',{expectedMemberId:range.id,postId:range.postId,from:range.from,through:range.through});
      if (range!==pendingReads.get(key)) return;
      pendingReads.delete(key);
      if (range.id===getUser()?.id && result.memberId===range.id) {
        if (view) view.dirty=true;
        onCount(range.id,result.unreadComments);
      }
    } catch(error) {
      if (range===pendingReads.get(key) && (error.status===401 || error.status===409)) {
        pendingReads.delete(key);changedAccount();
      }
    } finally {range.busy=false;}
  }
  function seen(postId,from,through,id) {
    // A thread can poll a new comment before the profile poll updates the bell.
    // The server applies the receipt only to this member’s incoming comments.
    if (!id || id!==owner) return;
    const key=[postId,from,through].join('/');
    if (!pendingReads.has(key)) pendingReads.set(key,{postId,from,through,id});
    void flushRead(key,pendingReads.get(key));
  }
  function sync() {
    for (const [key,range] of pendingReads) void flushRead(key,range);
    if (view && !view.loading && !view.opening && (view.dirty || Date.now()>=view.nextRefresh)) {
      view.dirty=false;void load(view);
    }
  }
  dialog.querySelector('.notification-close').onclick=()=>{close();trigger.focus();};
  dialog.addEventListener('cancel',event=>{event.preventDefault();close();trigger.focus();});
  more.onclick=()=>{if (view) void load(view,Boolean(view.cursor));};
  trigger.onclick=open;
  return {update,open,seen,sync};
}
