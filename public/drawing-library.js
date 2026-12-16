import {WALLS} from './map.js';
import {LEGACY_WALL_ASPECT} from './spray-geometry.js';

const dayFormat = new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'America/New_York'});

export function reuseDrawing(post,board) {
  const content=structuredClone(post.content);
  // Early drawings used the crop itself as their paint space.
  content.space ??= {w:post.w,h:post.h};
  return {
    kind:'draw',board,requestId:crypto.randomUUID(),x:.5,y:.43,
    w:post.w,h:post.h,rotation:post.rotation,boardAspect:post.boardAspect ?? LEGACY_WALL_ASPECT,
    content
  };
}

function make(tag,className,text) {
  const node=document.createElement(tag);
  if (className) node.className=className;
  if (text) node.textContent=text;
  if (tag==='button') node.type='button';
  return node;
}

function drawingCard(post,paint,choose) {
  const {id,rotation}=post;
  const board=WALLS.find(wall=>wall.id===post.board)?.title || post.board;
  const date=dayFormat.format(new Date(post.createdAt));
  const card=make('button','drawing-library-card');
  card.setAttribute('aria-label','Reuse drawing from '+board+', '+date);
  const preview=make('span','drawing-library-preview');
  const canvas=make('canvas');
  canvas.setAttribute('aria-hidden','true');
  // Fit the complete rotated crop inside the thumbnail using one scale.
  const w=post.w*(post.boardAspect ?? LEGACY_WALL_ASPECT), h=post.h;
  const angle=rotation*Math.PI/180, c=Math.abs(Math.cos(angle)), s=Math.abs(Math.sin(angle));
  const scale=.9/Math.max(w*c+h*s,w*s+h*c);
  canvas.width=Math.max(1,Math.round(280*w*scale));
  canvas.height=Math.max(1,Math.round(280*h*scale));
  canvas.style.width=100*w*scale+'%';
  canvas.style.height=100*h*scale+'%';
  canvas.style.transform='rotate('+rotation+'deg)';
  paint(canvas,post);
  preview.append(canvas);
  card.append(preview,make('strong','',board),make('small','',date));
  card.onclick=()=>choose(id,card);
  return card;
}

export function openDrawingLibrary({memberId,paint,hasDrawing,onUse,notify}) {
  const dialog=make('dialog','drawing-library');
  dialog.setAttribute('aria-label','My drawings');
  const header=make('header'), close=make('button','drawing-library-close','×');
  close.setAttribute('aria-label','Close my drawings');
  header.append(make('h2','','My drawings'),close);
  const list=make('div','drawing-library-list'), status=make('p','drawing-library-status');
  status.setAttribute('role','status');
  const controls=make('div','drawing-library-actions');
  dialog.append(header,list,status,controls);
  document.body.append(dialog);

  const cursors=[null];
  let next=null, pending=null, loadController=null;
  function dismiss() {
    loadController?.abort();
    list.replaceChildren();controls.replaceChildren();pending=null;
    if (dialog.open) dialog.close();
    dialog.remove();
  }
  close.onclick=dismiss;
  dialog.addEventListener('close',dismiss,{once:true});
  dialog.addEventListener('click',event=>{
    if (event.target!==dialog) return;
    const box=dialog.getBoundingClientRect();
    if (event.clientX<box.left || event.clientX>box.right || event.clientY<box.top || event.clientY>box.bottom) dismiss();
  });

  function action(text,run,primary=false) {
    const b=make('button',primary?'drawing-library-primary':'',text);
    b.onclick=run;
    controls.append(b);
    return b;
  }
  function pageControls() {
    controls.replaceChildren();
    if (cursors.length>1) action('Newer',()=>{cursors.pop();void loadPage();});
    if (next!=null) action('Older',()=>{cursors.push(next);void loadPage();});
  }
  async function read(path,controller) {
    const res=await fetch('/api/me/drawings'+path,{
      credentials:'same-origin',cache:'no-store',signal:controller.signal
    });
    if (!dialog.open || controller.signal.aborted) return null;
    if (res.status===401) {dismiss();notify('Sign in to view your drawings.');return null;}
    if (!res.ok) throw Object.assign(new Error('Could not load your drawings.'),{status:res.status});
    const data=await res.json();
    if (!dialog.open || controller.signal.aborted) return null;
    if (data.memberId!==memberId) {dismiss();notify('Your wall account changed. Reopen My drawings.');return null;}
    return data;
  }
  function startRead() {
    loadController?.abort();
    loadController=new AbortController();
    return loadController;
  }
  async function loadPage() {
    const controller=startRead(), before=cursors.at(-1);
    pending=null;next=null;
    list.replaceChildren();controls.replaceChildren();
    status.textContent='Loading drawings…';list.setAttribute('aria-busy','true');
    try {
      const page=await read(before===null?'':'?before='+encodeURIComponent(before),controller);
      if (!page) return;
      const cards=document.createDocumentFragment();
      for (const post of page.drawings) {
        // Yield between pieces so an intricate tag cannot block closing the collection.
        await new Promise(done=>requestAnimationFrame(done));
        if (controller.signal.aborted || !dialog.open) return;
        cards.append(drawingCard(post,paint,choose));
      }
      list.replaceChildren(cards);next=page.next;pageControls();
      status.textContent=page.drawings.length ? '' : before===null ? 'Post a drawing to reuse it here.' : 'No older drawings.';
    } catch {
      if (controller.signal.aborted || !dialog.open) return;
      status.textContent='Could not load your drawings.';
      pageControls();action('Try again',loadPage);
    } finally {
      if (!controller.signal.aborted) list.removeAttribute('aria-busy');
    }
  }
  async function insertDrawing(id,card) {
    const controller=startRead();
    controls.replaceChildren();list.inert=true;status.textContent='Opening drawing…';
    try {
      const result=await read('/'+encodeURIComponent(id),controller);
      if (!result) return;
      dismiss();
      onUse(result.drawing);
    } catch(error) {
      if (controller.signal.aborted || !dialog.open) return;
      if (error.status===404) card.remove();
      status.textContent=error.status===404 ? 'This drawing is no longer available.' : 'Could not open this drawing. Try again.';
      pending=null;pageControls();(card.isConnected?card:close).focus({preventScroll:true});
    } finally {list.inert=false;}
  }
  function choose(id,card) {
    if (!hasDrawing()) {void insertDrawing(id,card);return;}
    pending=card;
    list.inert=true;status.textContent='Replace the current draft with this drawing?';
    controls.replaceChildren();
    const keep=action('Keep draft',()=>{
      pending=null;list.inert=false;pageControls();status.textContent='';card.focus({preventScroll:true});
    });
    action('Replace draft',()=>{if(pending===card)void insertDrawing(id,card);},true);
    keep.focus({preventScroll:true});
  }
  dialog.showModal();
  void loadPage();
  return dismiss;
}
