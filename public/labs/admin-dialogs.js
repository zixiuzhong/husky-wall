import {createMemberInkDialog} from './member-ink.js';
import {LEGACY_WALL_ASPECT} from '../spray-geometry.js';
import {isWallImage} from '../wall-upload-format.js';

export function postType(post) {
  if (post.kind==='pdf') return isWallImage(post.mediaType ?? post.content?.mediaType) ? 'Image' : 'PDF';
  return post.kind==='draw' ? 'Drawing' : 'Text';
}

export function adminDialogs({api,owner,reviewRemoval,onInkChanged,onInkReturn}) {
  const el=id=>document.getElementById(id);
  const ink=createMemberInkDialog({api,owner,onChanged:onInkChanged,onReturn:onInkReturn});
  const detail=el('post-detail');
  let postVersion=0,selected=null;
  function close() {
    ink.close();postVersion++;selected=null;
    if(detail.open)detail.close();
    for (const id of ['detail-byline','detail-content','detail-status']) el(id).replaceChildren();
  }
  detail.querySelector('[data-close]').onclick=()=>detail.close();
  async function showPost(summary,board) {
    const version=++postVersion,admin=owner(),content=el('detail-content');
    const current=()=>detail.open && owner()===admin && version===postVersion;
    selected=null;content.replaceChildren();el('detail-remove').hidden=true;
    el('detail-title').textContent=postType(summary);
    el('detail-byline').textContent=summary.name+' · '+board;
    el('detail-status').textContent='Loading work…';
    if(!detail.open)detail.showModal();
    try {
      const {post}=await api('owner/post?id='+encodeURIComponent(summary.id));
      if(!current())return;
      selected=summary;el('detail-remove').hidden=false;
      if(post.kind==='text') {
        const full=document.createElement('p');full.className='full-text';full.textContent=post.content.text;content.append(full);
      } else if(post.kind==='draw') {
        const {paint}=await import('../editor.js');
        if(!current())return;
        const canvas=document.createElement('canvas');
        const aspect=post.w*(post.boardAspect ?? LEGACY_WALL_ASPECT)/post.h;
        canvas.width=Math.max(1,Math.round(Math.min(1000,650*aspect)));
        canvas.height=Math.max(1,Math.round(Math.min(650,1000/aspect)));
        canvas.setAttribute('aria-label','Drawing by '+summary.name);
        paint(canvas,post);content.append(canvas);
      } else {
        const url='/api/files/'+encodeURIComponent(post.content.fileId),link=document.createElement('a');
        link.href=url;link.target='_blank';link.rel='noopener';
        const isImage=isWallImage(post.content.mediaType);
        link.textContent='Open '+(isImage?'full image':'full PDF')+(post.content.name?' · '+post.content.name:'');
        if(post.content.hasPreview || isImage) {
          const image=document.createElement('img');
          image.src=post.content.hasPreview ? url+'/preview' : url;
          image.alt=isImage ? post.content.name || 'Uploaded image' : 'First page of '+(post.content.name || 'the PDF');
          content.append(image);
        }
        content.append(link);
      }
      el('detail-status').textContent='';
    } catch(error) {if(current())el('detail-status').textContent=error.message;}
  }
  el('detail-remove').onclick=()=>{
    if(!selected || !owner())return;
    const post=selected;
    detail.close();reviewRemoval(post);
  };
  return {showInk:ink.show,showPost,close};
}
