import {uploadThumbnailFor} from './wall-upload-preview.js';
// Keep an upload receipt and its subsequent post bound to the account that confirmed the draft.
export function createWallPublisher(api, discardDrafts) {
  let account = {id:null};
  const uploads = new WeakMap();
  function setMember(id = null) {
    if (id === account.id) return;
    const previous = account;
    account = {id};
    // Keep an anonymous handoff for first sign-in. Every authenticated
    // transition relinquishes the former member's drafts and pending previews.
    if (previous.id) discardDrafts();
  }
  async function publish(draft, file) {
    const identity = account;
    if (!identity.id) throw new Error('Sign in to post to the wall.');
    let content = draft.content;
    if (file) {
      let receipt = uploads.get(file);
      if (receipt?.identity !== identity) {
        const {id,bytes,mediaType=content.mediaType || 'application/pdf'} = await api('files',file,content.mediaType || 'application/pdf',identity.id);
        if (account !== identity) throw new Error('Your wall account changed before the file was posted.');
        receipt = {id,bytes,mediaType,identity};
        uploads.set(file,receipt);
      }
      const thumbnail=uploadThumbnailFor(file);
      if (thumbnail && !receipt.previewReady) {
        await api('files/'+receipt.id+'/preview',thumbnail,thumbnail.type,identity.id);
        if (account !== identity) throw new Error('Your wall account changed before the file was posted.');
        receipt.previewReady=true;
      }
      content = {...content,fileId:receipt.id,bytes:receipt.bytes,mediaType:receipt.mediaType};
    }
    return api('posts',{...draft,content,expectedMemberId:identity.id});
  }
  return {publish,setMember,get identity() {return account;}};
}
