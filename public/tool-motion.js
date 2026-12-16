// The panel expands from the tool that opened it. Its controls keep their final
// layout throughout the transition, including when a phone uses a bottom sheet.
export function createToolMotion(panel) {
  const workspace=panel.closest('#wall-app[data-studio]');
  let movement=null, outgoing=null;
  function stop() {
    movement?.cancel();
    movement=null;
    outgoing?.remove();
    outgoing=null;
  }
  function enabled(kind,trigger) {
    return workspace && trigger && ['text','draw','pdf'].includes(kind) && panel.animate &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  function collapsed(from,to) {
    return 'translate('+(from.left-to.left)+'px,'+(from.top-to.top)+'px) scale('+
      from.width/to.width+','+from.height/to.height+')';
  }
  return {
    stop,
    open(kind,trigger,from) {
      if (!enabled(kind,trigger) || !from?.width || !from.height) return;
      const to=panel.getBoundingClientRect();
      if (!to.width || !to.height) return;
      movement=panel.animate([
        {transformOrigin:'0 0',transform:collapsed(from,to)},
        {transformOrigin:'0 0',transform:'none'}
      ],{duration:265,easing:'cubic-bezier(.2,.76,.22,1)'});
      for(const child of panel.children)child.animate([{opacity:0},{opacity:1}],{duration:150,delay:55,fill:'backwards'});
    },
    close(kind,trigger) {
      if (!enabled(kind,trigger) || panel.hidden) {stop();return;}
      const rect=panel.getBoundingClientRect(), target=trigger.getBoundingClientRect();
      stop();
      if (!rect.width || !rect.height || !target.width || !target.height) return;
      const bounds=workspace.getBoundingClientRect();
      const shell=document.createElement('div');
      shell.className='wbe-panel wbe-outgoing-tool';
      shell.dataset.kind=kind;
      shell.inert=true;
      shell.setAttribute('aria-hidden','true');
      shell.append(...panel.children);
      Object.assign(shell.style,{
        left:rect.left-bounds.left+'px',top:rect.top-bounds.top+'px',
        width:rect.width+'px',height:rect.height+'px'
      });
      workspace.append(shell);
      outgoing=shell;
      for(const child of shell.children)child.animate([{opacity:1},{opacity:0}],{duration:100,fill:'forwards'});
      movement=shell.animate([
        {transform:'none',opacity:1},
        {transform:collapsed(target,rect),opacity:.1}
      ],{duration:195,easing:'cubic-bezier(.4,0,.45,1)'});
      movement.onfinish=()=>{if(outgoing===shell)stop();};
    }
  };
}
